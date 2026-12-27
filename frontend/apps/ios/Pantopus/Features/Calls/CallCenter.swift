//
//  CallCenter.swift
//  Pantopus
//
//  The call this iPhone is on, or that rings on it: one for the app, whatever
//  screens are open. The same steps as the web's `callStore.ts` and Android's
//  `CallManager.kt`; the rules are the server's (`backend/services/calls`).
//  CallKit rings and `CallWindow` draws the call.
//

import AVFAudio
import CallKit
import Foundation
import Observation

@MainActor
@Observable
final class CallCenter {
    static let shared = CallCenter()

    enum Phase { case incoming, calling, connecting, connected, reconnecting, over }

    /// What the call's screen shows.
    struct Showing: Equatable {
        var phase: Phase
        var person: CallPersonDTO
        /// The other person's device is ringing, not only asked to.
        var isRinging = false
        var isMuted = false
        /// When the sound first came through.
        var since: Date?
        /// Why it ended or didn't start, in words.
        var note: String?
        /// The note says what to do, so it stays until the person closes it.
        var stays = false
        /// The microphone was refused: the way out is the Settings app.
        var needsMicrophone = false
        /// Answering: waiting for the server.
        var isBusy = false
    }

    var showing: Showing? {
        didSet { CallWindow.shared.update(showing: showing) }
    }

    /// The person is using the rest of the app: the call is a bar at the top.
    var isSmall = false

    let audio = CallAudio()

    private static let noteStays: Duration = .milliseconds(2500)

    @ObservationIgnored lazy var system: CallKitBridge? = CallKitBridge.isAvailable ? CallKitBridge() : nil
    @ObservationIgnored private let pushes = CallPushRegistry()
    @ObservationIgnored private var listeners: [Task<Void, Never>] = []

    /// The call behind the screen.
    @ObservationIgnored var call: VoiceCallDTO?
    /// This device's id for this call.
    @ObservationIgnored var endpointId = ""
    /// CallKit's id for it: the call's own when it came in, the endpoint's when it was made here.
    @ObservationIgnored var systemId = UUID()
    /// CallKit holds it as a call made from here (also when both called at once, and this one answered the other's).
    @ObservationIgnored var isSystemOutgoing = false
    @ObservationIgnored var relay: CallRelayDTO?
    @ObservationIgnored var connection: CallConnection?
    /// Answered, and taken from the caller, but the phone hasn't been able to ask for the microphone yet (`CallCenter+Locked`).
    @ObservationIgnored var waitsForMicrophone = false
    /// The network changed while the socket was away.
    @ObservationIgnored private var waitsForSocket = false
    /// What the other device said before this one was ready to hear it.
    @ObservationIgnored var unheard: [CallSignal] = []
    @ObservationIgnored var deadline: Task<Void, Never>?
    @ObservationIgnored var asking: Task<Void, Never>?
    /// Goes up with each call, so an answer that arrives late belongs to nobody.
    @ObservationIgnored var turn = 0

    var signedInUserId: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    // MARK: - With the app

    /// From `didFinishLaunching`, so a push that started the app finds somebody to take it.
    func start() {
        guard listeners.isEmpty else { return }
        if CallKitBridge.isAvailable {
            _ = system
            pushes.start()
        }
        let socket = SocketClient.shared
        listeners = [
            Task { [weak self] in
                for await frame in socket.events(named: "call:incoming", as: CallFrame.self, keyDecodingStrategy: .useDefaultKeys) {
                    self?.heardIncoming(frame.call)
                }
            },
            Task { [weak self] in
                for await frame in socket.events(named: "call:state", as: CallFrame.self, keyDecodingStrategy: .useDefaultKeys) {
                    self?.heardState(frame.call)
                }
            },
            Task { [weak self] in
                for await frame in socket.events(named: "call:signal", as: CallSignalFrame.self, keyDecodingStrategy: .useDefaultKeys) {
                    self?.heardSignal(frame)
                }
            },
            Task { [weak self] in
                for await state in socket.connectionStates() where state == .connected {
                    await self?.catchUp()
                }
            }
        ]
    }

    /// Who is signed in changed (`AuthManager.publishPushAccount`).
    func accountChanged(to userId: String?) {
        if userId == nil, showing != nil { hangUp() }
        pushes.signedIn(as: userId)
    }

    /// The network came back or changed: the sound looks for its new way now, not once the old one is given up. The other
    /// side hears of that over the socket, which changes networks too, so it waits for the socket (`catchUp`).
    func networkChanged() {
        guard let connection else { return }
        waitsForSocket = SocketClient.shared.connectionState != .connected
        if !waitsForSocket { connection.networkChanged() }
    }

    /// The socket is connected again: say this device is still on the call, or ask whether one rings.
    private func catchUp() async {
        guard call == nil else {
            await attach()
            if waitsForSocket { networkChanged() }
            return
        }
        let reply = await SocketClient.shared.emitWithAck("call:live", payload: [:], as: CallSocketReply.self)
        if let live = reply?.call { heardIncoming(live) }
    }

    // MARK: - The end

    func nextTurn() -> Int {
        turn += 1
        return turn
    }

    func wait(_ time: Duration, _ then: @escaping @MainActor () -> Void) {
        deadline?.cancel()
        deadline = Task {
            try? await Task.sleep(for: time)
            if !Task.isCancelled { then() }
        }
    }

    /// Puts everything of the call away. `note` stays for a moment, or until it is closed; without one the screen goes at once.
    func finish(note: String?, stays: Bool = false, _ reason: CXCallEndedReason = .remoteEnded, tellsSystem: Bool = true) {
        turn += 1
        deadline?.cancel()
        asking?.cancel()
        connection?.close()
        connection = nil
        waitsForSocket = false
        waitsForMicrophone = false
        relay = nil
        unheard = []
        call = nil
        audio.stop(byItself: system == nil)
        if tellsSystem { system?.ended(systemId, reason) }
        SocketClient.shared.setHeldForCall(false)
        guard let note, showing != nil else {
            showing = nil
            return
        }
        showing?.phase = .over
        showing?.note = note
        showing?.isBusy = false
        showing?.stays = stays
        if stays {
            isSmall = false
            return
        }
        let mine = turn
        Task { [weak self] in
            try? await Task.sleep(for: Self.noteStays)
            guard let self, mine == turn else { return }
            showing = nil
        }
    }

    /// Closes the last word of a call that ended or didn't start.
    func dismiss() {
        if showing?.phase == .over { showing = nil }
    }

    func tellEnded(_ id: String, _ endpoint: String, failed: Bool) {
        Task {
            for attempt in 1...3 {
                do {
                    try await APIClient.shared.request(CallsEndpoints.end(id: id, endpointId: endpoint, failed: failed))
                    return
                } catch {
                    try? await Task.sleep(for: .seconds(attempt))
                }
            }
        }
    }

    /// What the end of a call says to this person.
    func endNote(_ ended: VoiceCallDTO) -> String? {
        switch ended.outcome {
        case "failed": "The call couldn't connect."
        case "answered": "Call ended"
        case "busy" where !ended.isIncoming: "\(ended.other.name) is on another call."
        case "declined" where !ended.isIncoming: "Call declined"
        case "missed" where !ended.isIncoming: "No answer"
        default: nil
        }
    }
}
