//
//  SocketClient.swift
//  Pantopus
//
//  Wraps Socket.IO-Client-Swift. Handles connect/disconnect, auth, and
//  exposes typed event streams via AsyncStream.
//

import Foundation
import Logging
import SocketIO
import UIKit

@Observable
@MainActor
final class SocketClient {
    enum ConnectionState {
        case disconnected
        case connecting
        case connected
    }

    static let shared = SocketClient()

    private(set) var connectionState: ConnectionState = .disconnected
    /// Tests only; production never sets it: false makes `connectionStates()` report nothing.
    var reportsConnectionStates = true

    private var manager: SocketManager?
    private var socket: SocketIOClient?
    /// Token of the current connection (readable so tests can assert the
    /// auth-error path reconnected with the rotated token).
    private(set) var authToken: String?
    private var connectionContinuations: [UUID: AsyncStream<ConnectionState>.Continuation] = [:]
    /// Live `events(named:)` subscriptions. `connect(token:)` replaces the
    /// socket on every token refresh, so each subscription is re-attached to
    /// the new socket; before, an open chat kept listening to the dead one.
    private var eventSubscriptions: [UUID: (event: String, callback: ([Any]) -> Void)] = [:]
    /// Each subscription's handler id on the current socket.
    private var attachedHandlers: [UUID: UUID] = [:]
    private let logger = Logger(label: "app.pantopus.ios.SocketClient")
    private let environment: AppEnvironment

    /// Hook the auth-error path uses to renew the token: single-flight
    /// `AuthManager.refreshIfPossible()` in the app; injectable in tests.
    /// Returns the new access token, or nil when the refresh did not rotate.
    var tokenRefresher: @MainActor () async -> String? = {
        guard await AuthManager.shared.refreshIfPossible() == .rotated else { return nil }
        return AuthManager.shared.accessToken
    }

    /// Hook run after a revocation signal: asks `AuthManager` to confirm
    /// over HTTP (a DPoP refresh) and end the session with the server's
    /// reason if it is really gone. Injectable in tests.
    var revocationConfirmer: @MainActor () async -> Void = {
        await AuthManager.shared.confirmSessionAfterRevocationSignal()
    }

    /// In-flight auth-error recovery, so a burst of `error` frames from one
    /// stale token triggers one refresh + reconnect, not a storm.
    private var authRecoveryTask: Task<Void, Never>?
    /// One refresh until the socket authenticates successfully. A rejected
    /// replacement token must not start an unbounded refresh/reconnect loop:
    /// `/api/users/refresh` allows 30 calls per 15 minutes per IP, shared by
    /// everyone behind it. Every rotation reconnects us through
    /// `connect(token:)` (`AuthManager.applyRefreshResponse`), so that path
    /// must leave this set; a transient failure leaves it set too, and the
    /// next HTTP refresh, sign-in or return to the app brings a new token.
    private var attemptedAuthRecovery = false
    private var connectionGeneration = 0
    private var lifecycleGeneration = 0
    /// True while the app is backgrounded: tears down Socket.IO so it doesn't
    /// hammer the backend in the background, and suppresses reconnects until
    /// `completeForegroundResume(generation:token:)` runs on `.active`.
    private(set) var isSuspendedForBackground = false
    /// A voice call rings or goes on (`setHeldForCall`).
    private var isHeldForCall = false
    /// True while Socket.IO retries (its backoff): after an unexpected drop, or a first attempt that failed (opened offline).
    private var isRetrying = false
    /// Set by any retry and cleared by the connection that ends it (or sign-out).
    private var retriedSinceConnected = false
    /// The current connection came only after failed attempts, so realtime
    /// signals may have been missed before it: `ScreenStoreLive` re-checks
    /// the screens, as it does after a drop.
    private(set) var connectedAfterRetry = false
    /// Set once the server said the device / session is revoked: reconnecting
    /// with any token from this session is pointless, so we stop until the
    /// HTTP path confirms (401 `SESSION_REVOKED`) and a fresh sign-in
    /// connects again. Push / socket frames are never the authority — the
    /// session is only ended by `AuthManager` after a rejected refresh.
    private(set) var stoppedForRevocation = false
    /// Token that triggered `stoppedForRevocation`, so a foreground resume
    /// with the same revoked token cannot bypass the stop.
    private var revokedToken: String?

    /// Server-side auth failures that mean "renew the token and try again"
    /// (`backend/socket/chatSocketio.js` `io.use` middleware:
    /// `Authentication required` / `Invalid token` / `Authentication failed`,
    /// plus the contract's 401 codes once the socket layer emits them).
    static let refreshableAuthErrorMarkers = [
        "authentication required", "invalid token", "authentication failed",
        "unauthorized", "jwt expired", "token expired", "token_reuse", "dpop_"
    ]
    /// Terminal codes: stop reconnecting (design §7.7 / task item 6).
    /// "session revoked" is the handshake's own refusal (`io.use`:
    /// `Session revoked`), for a session revoked while this socket was away.
    /// It went unread, so a revoked phone that came back to a screen making
    /// no request kept showing the signed-in app until its next one.
    static let terminalAuthErrorMarkers = ["device_revoked", "session_revoked", "session revoked"]

    init(environment: AppEnvironment = .current) {
        self.environment = environment
    }

    // MARK: - Lifecycle

    func connect(token: String) {
        // The server declared this session revoked; only a *new* token may
        // reconnect, even after the transport was torn down (background).
        if stoppedForRevocation, token == revokedToken { return }
        if authToken == token, socket != nil {
            if stoppedForRevocation { return }
            if connectionState == .disconnected {
                socket?.connect(withPayload: ["token": token])
                setConnectionState(.connecting)
            }
            return
        }
        if isSuspendedForBackground {
            authToken = token
            stoppedForRevocation = false
            revokedToken = nil
            return
        }
        if socket != nil {
            disconnectTransport()
        }
        authToken = token
        // A fresh token (post-login / post-refresh) lifts a revocation stop.
        stoppedForRevocation = false
        revokedToken = nil
        setConnectionState(.connecting)

        let manager = SocketManager(
            socketURL: environment.socketURL,
            config: [
                .log(false),
                .compress,
                .reconnects(true),
                .reconnectAttempts(-1),
                .reconnectWait(2),
                // The library's default 30 s cap left a chat without live
                // messages for up to 30 s after a server or network outage
                // ended (measured 27 s after a 65 s outage).
                .reconnectWaitMax(5)
            ]
        )
        self.manager = manager
        let socket = manager.defaultSocket
        self.socket = socket
        attachedHandlers = eventSubscriptions.mapValues { subscription in
            socket.on(subscription.event) { data, _ in subscription.callback(data) }
        }
        let generation = connectionGeneration
        attachLifecycleHandlers(to: socket, generation: generation)

        // Socket.IO namespace auth is read as handshake.auth on the server.
        // Engine.IO query parameters and HTTP headers do not populate it.
        socket.connect(withPayload: ["token": token])
    }

    private func attachLifecycleHandlers(to socket: SocketIOClient, generation: Int) {
        socket.on(clientEvent: .connect) { [weak self] _, _ in
            Task { @MainActor in
                guard let self, self.connectionGeneration == generation else { return }
                self.handleSocketConnected()
            }
        }
        socket.on(clientEvent: .disconnect) { [weak self] _, _ in
            Task { @MainActor in
                guard let self, self.connectionGeneration == generation else { return }
                self.setConnectionState(.disconnected)
                self.logger.info("Socket disconnected")
            }
        }
        // An unexpected drop: Socket.IO reconnects on its own and reports it
        // as `reconnect`, never `disconnect`, so the state reads "connecting"
        // until `connect` comes back. Then the screens catch up on what they
        // missed meanwhile (`ScreenStoreLive`), and an open chat polls until then.
        socket.on(clientEvent: .reconnect) { [weak self] _, _ in
            Task { @MainActor in
                guard let self, self.connectionGeneration == generation else { return }
                self.noteRetry()
                self.setConnectionState(.connecting)
                self.logger.info("Socket reconnecting")
            }
        }
        // A first connection that fails is retried without `reconnect`, which
        // Socket.IO reports only for a socket that was connected.
        socket.on(clientEvent: .reconnectAttempt) { [weak self] _, _ in
            Task { @MainActor in
                guard let self, self.connectionGeneration == generation else { return }
                self.noteRetry()
            }
        }
        socket.on(clientEvent: .error) { [weak self] data, _ in
            Task { @MainActor in
                guard let self, self.connectionGeneration == generation else { return }
                self.logger.error("Socket error: \(data)")
                self.handleSocketError(Self.errorMessage(from: data))
            }
        }
        // Server-initiated revocation of *this* session (`auth:session_revoked`,
        // emitted by `services/authSessionService.js` → socket layer): stop
        // reconnecting; the next HTTP call confirms with 401 SESSION_REVOKED
        // and `AuthManager` ends the session with the right reason.
        socket.on("auth:session_revoked") { [weak self] _, _ in
            Task { @MainActor in
                guard let self, self.connectionGeneration == generation else { return }
                self.stopForRevocation(reason: "auth:session_revoked")
            }
        }
    }

    func disconnect() {
        authRecoveryTask?.cancel()
        authRecoveryTask = nil
        attemptedAuthRecovery = false
        retriedSinceConnected = false
        disconnectTransport()
    }

    /// Tear down the live transport on `.background` so Socket.IO's reconnect
    /// loop doesn't hammer the backend while suspended. Coming back starts a
    /// new connection, which gets its own single auth recovery.
    func enterBackground() {
        guard !isHeldForCall else { return }
        lifecycleGeneration += 1
        isSuspendedForBackground = true
        authRecoveryTask?.cancel()
        authRecoveryTask = nil
        attemptedAuthRecovery = false
        if socket != nil {
            disconnectTransport()
        }
    }

    /// A voice call needs the socket with the app in the background too, also in an app its push has just started: held, it
    /// isn't torn down there and may connect. Let go, it is as if the app went to the background now.
    func setHeldForCall(_ isHeld: Bool) {
        guard isHeld != isHeldForCall else { return }
        isHeldForCall = isHeld
        if isHeld {
            isSuspendedForBackground = false
        } else if UIApplication.shared.applicationState == .background {
            enterBackground()
        }
    }

    /// Stamp a foreground transition before awaiting proactive token refresh.
    func beginForegroundResume() -> Int {
        lifecycleGeneration += 1
        return lifecycleGeneration
    }

    /// Reconnect (or wake backoff) once proactive refresh completes, provided
    /// the app hasn't re-entered the background in the meantime.
    func completeForegroundResume(generation: Int, token: String?) {
        guard lifecycleGeneration == generation else { return }
        let wasBackgrounded = isSuspendedForBackground
        isSuspendedForBackground = false
        guard let token else { return }
        if wasBackgrounded || socket == nil || authToken != token {
            connect(token: token)
        } else {
            reconnectNowIfWaiting()
        }
    }

    /// Try at once when the app returns to the foreground or the network
    /// comes back, instead of waiting out the rest of Socket.IO's backoff
    /// (up to `reconnectWaitMax` between attempts).
    func reconnectNowIfWaiting() {
        guard !isSuspendedForBackground, isRetrying, !stoppedForRevocation, let token = authToken else { return }
        disconnectTransport()
        connect(token: token)
    }

    private func retryRefusedConnection() {
        noteRetry()
        let generation = connectionGeneration
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(Double.random(in: 1.5...4)))
            if let self, connectionGeneration == generation, connectionState != .connected { reconnectNowIfWaiting() }
        }
    }

    /// The network changed under an open connection, which Socket.IO would notice up to 20 seconds later.
    func reconnectOnNewNetwork() {
        guard !isSuspendedForBackground, !stoppedForRevocation, socket != nil, let token = authToken else { return }
        disconnectTransport()
        retriedSinceConnected = true // What was missed in between is caught up, as after any drop.
        connect(token: token)
    }

    private func noteRetry() {
        isRetrying = true
        retriedSinceConnected = true
    }

    private func disconnectTransport() {
        connectionGeneration += 1
        isRetrying = false
        socket?.removeAllHandlers()
        attachedHandlers.removeAll()
        socket?.disconnect()
        socket = nil
        manager = nil
        authToken = nil
        setConnectionState(.disconnected)
    }

    // MARK: - Auth-error recovery

    func handleSocketConnected() {
        connectedAfterRetry = retriedSinceConnected
        retriedSinceConnected = false
        isRetrying = false
        attemptedAuthRecovery = false
        setConnectionState(.connected)
        logger.info("Socket connected")
    }

    /// Best-effort human message from a Socket.IO error payload
    /// (`[String]`, `[[String: Any]]` with `message`, or an `Error`).
    static func errorMessage(from data: [Any]) -> String {
        guard let first = data.first else { return "" }
        if let string = first as? String { return string }
        if let dict = first as? [String: Any] {
            if let message = dict["message"] as? String { return message }
            if let code = dict["code"] as? String { return code }
        }
        if let error = first as? any Error { return error.localizedDescription }
        return String(describing: first)
    }

    /// Classify a socket error and react (design §7.2: "socket auth error
    /// → refreshIfPossible() then reconnect"; §7.7: stop on revocation).
    /// Non-auth errors are left to Socket.IO's own reconnect loop.
    func handleSocketError(_ message: String) {
        let lower = message.lowercased()
        if Self.terminalAuthErrorMarkers.contains(where: { lower.contains($0) }) {
            stopForRevocation(reason: message)
            return
        }
        guard Self.refreshableAuthErrorMarkers.contains(where: { lower.contains($0) }) else {
            // The server couldn't check the sign-in just now. Socket.IO doesn't try a refused handshake again by itself.
            if lower.contains("unavailable") { retryRefusedConnection() }
            return
        }
        guard authRecoveryTask == nil, !attemptedAuthRecovery, !stoppedForRevocation, socket != nil else { return }
        attemptedAuthRecovery = true
        authRecoveryTask = Task { [weak self] in
            guard let self else { return }
            defer { self.authRecoveryTask = nil }
            let staleToken = authToken
            guard let fresh = await tokenRefresher(), !Task.isCancelled else {
                // Refresh did not rotate: either transient (Socket.IO keeps
                // retrying with the current token, which is fine) or the
                // session is dead — `AuthManager` disconnects us in that case.
                logger.info("Socket auth error — refresh did not rotate; leaving reconnect to Socket.IO")
                return
            }
            guard fresh != staleToken else { return }
            logger.info("Socket auth error — token refreshed, reconnecting")
            connect(token: fresh)
        }
    }

    /// Stop the reconnect loop for a revoked device / session. Only a
    /// `connect(token:)` with a new token (after `AuthManager` re-signs in
    /// or refreshes) starts it again.
    func stopForRevocation(reason: String) {
        guard !stoppedForRevocation else { return }
        stoppedForRevocation = true
        revokedToken = authToken
        logger.warning("Socket stopped — session/device revoked", metadata: ["reason": .string(reason)])
        authRecoveryTask?.cancel()
        authRecoveryTask = nil
        socket?.disconnect()
        setConnectionState(.disconnected)
        // The socket frame is a hint, not the authority: confirm over HTTP
        // so a genuinely revoked session ends now (with the security
        // message) instead of on the user's next tap.
        let confirm = revocationConfirmer
        Task { await confirm() }
    }

    private func setConnectionState(_ state: ConnectionState) {
        connectionState = state
        for continuation in connectionContinuations.values {
            continuation.yield(state)
        }
    }
}

// MARK: - Events

extension SocketClient {
    func connectionStates() -> AsyncStream<ConnectionState> {
        AsyncStream { continuation in
            guard reportsConnectionStates else { return }
            let id = UUID()
            connectionContinuations[id] = continuation
            continuation.yield(connectionState)
            continuation.onTermination = { [weak self] _ in
                Task { @MainActor in
                    self?.connectionContinuations[id] = nil
                }
            }
        }
    }

    /// Listen to an event as an AsyncStream of decoded payloads.
    ///
    /// Usage:
    /// ```
    /// for await message in socketClient.events(named: "message:new", as: Message.self) {
    ///     // ...
    /// }
    /// ```
    func events<T: Decodable & Sendable>(
        named event: String,
        as _: T.Type = T.self,
        keyDecodingStrategy: JSONDecoder.KeyDecodingStrategy = .convertFromSnakeCase
    ) -> AsyncStream<T> {
        AsyncStream { continuation in
            let subscriptionId = UUID()
            let callback: ([Any]) -> Void = { data in
                guard let first = data.first, JSONSerialization.isValidJSONObject(first) else { return }
                do {
                    let jsonData = try JSONSerialization.data(withJSONObject: first, options: [])
                    let decoder = JSONDecoder()
                    decoder.keyDecodingStrategy = keyDecodingStrategy
                    decoder.dateDecodingStrategy = .iso8601
                    let decoded = try decoder.decode(T.self, from: jsonData)
                    continuation.yield(decoded)
                } catch {
                    // Malformed events are dropped.
                }
            }
            // Registered even before a socket exists: `connect(token:)` attaches it.
            eventSubscriptions[subscriptionId] = (event, callback)
            if let socket {
                attachedHandlers[subscriptionId] = socket.on(event) { data, _ in callback(data) }
            }
            continuation.onTermination = { [weak self] _ in
                Task { @MainActor in
                    guard let self else { return }
                    self.eventSubscriptions[subscriptionId] = nil
                    if let handlerId = self.attachedHandlers.removeValue(forKey: subscriptionId) {
                        self.socket?.off(id: handlerId)
                    }
                }
            }
        }
    }

    func emit(_ event: String, payload: [String: Any]) {
        socket?.emit(event, payload)
    }

    func emitWithAck<T: Decodable & Sendable>(
        _ event: String,
        payload: [String: Any],
        as _: T.Type = T.self,
        timeout: Double = 5
    ) async -> T? {
        guard let socket else { return nil }
        return await withCheckedContinuation { continuation in
            socket.emitWithAck(event, payload).timingOut(after: timeout) { data in
                guard let first = data.first,
                      (first as? String) != "NO ACK",
                      JSONSerialization.isValidJSONObject(first) else {
                    continuation.resume(returning: nil)
                    return
                }
                do {
                    let jsonData = try JSONSerialization.data(withJSONObject: first, options: [])
                    let decoder = JSONDecoder()
                    decoder.dateDecodingStrategy = .iso8601
                    let decoded = try decoder.decode(T.self, from: jsonData)
                    continuation.resume(returning: decoded)
                } catch {
                    continuation.resume(returning: nil)
                }
            }
        }
    }
}
