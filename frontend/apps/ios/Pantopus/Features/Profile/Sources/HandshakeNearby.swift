//
//  HandshakeNearby.swift
//  Pantopus
//
//  Two iPhones held together (board 18). Core NFC only reads, so one iPhone can't answer another over it; the ultra
//  wideband chip (Nearby Interaction) measures how far apart they are instead. The phones find each other over the local
//  connection, which reaches across a room, so it carries only what the chip needs to measure. The handshake's code
//  goes over it only once the phone showing it has itself measured the other within touching distance, sealed for that
//  one connection, and the phone that gets it uses it only if it measured the same. No location is read, and nothing sent
//  names the person or the phone.
//

import CryptoKit
import Foundation
import NearbyInteraction
import Network

/// What two iPhones say to each other, each part once: what the chip and the seal need, then the sealed code.
struct HandshakeNearbyMessage: Codable {
    var token: Data?
    var key: Data?
    var code: Data?
}

@MainActor
final class HandshakeNearby {
    /// Held together. The chip is accurate to about 10 cm, so touching phones read up to about this.
    nonisolated static let touching: Float = 0.2
    /// This many readings in a row, so one stray reading from across the room never counts.
    nonisolated static let readingsNeeded = 3
    /// Within a step or two: the phone someone is about to hold to this one. A phone the chip is measuring that hasn't
    /// been this close for `patience` seconds gives its place to another.
    nonisolated static let close: Float = 0.5
    nonisolated static let patience: TimeInterval = 3
    /// Each phone takes the chip's time, so only this many are measured at once.
    private static let most = 4

    /// The phone has the chip (iPhone 11 and later, but not every model).
    static var isPossible: Bool {
        NISession.deviceCapabilities.supportsPreciseDistanceMeasurement
    }

    /// The code this phone shows; each new one as it turns over.
    var code: String? {
        didSet { peers.values.forEach { $0.code = code } }
    }

    private let onCode: @MainActor (String) -> Void
    private let onSent: @MainActor () -> Void
    /// The person said no to looking for the phone beside theirs, or to measuring how near it is.
    private let onBlocked: @MainActor (Bool) -> Void

    private static let service = "_pantopus-meet._tcp"
    /// Policy denied: Local Network is off for Pantopus (`kDNSServiceErr_PolicyDenied`).
    private static let localNetworkOff: Int32 = -65570

    /// Made up for this one sheet. The lower of two names shows its code and the other reads it, so nobody chooses.
    private var name = ""
    private var listener: NWListener?
    private var browser: NWBrowser?
    private var found: [String: NWEndpoint] = [:]
    private var peers: [ObjectIdentifier: HandshakeNearbyPeer] = [:]
    /// When this phone last called each one in sight, so every phone in a full room gets its turn.
    private var called: [String: Date] = [:]
    private var lookingAgain = false
    private var running = false

    init(
        onCode: @escaping @MainActor (String) -> Void,
        onSent: @escaping @MainActor () -> Void,
        onBlocked: @escaping @MainActor (Bool) -> Void
    ) {
        self.onCode = onCode
        self.onSent = onSent
        self.onBlocked = onBlocked
    }

    func start() {
        guard !running, Self.isPossible else { return }
        running = true
        name = (0..<8).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
        listen()
        browse()
    }

    func stop() {
        guard running else { return }
        running = false
        listener?.cancel()
        browser?.cancel()
        listener = nil
        browser = nil
        found = [:]
        let all = peers.values
        peers = [:]
        all.forEach { $0.end() }
        called = [:]
        lookingAgain = false
    }

    private var parameters: NWParameters {
        let parameters = NWParameters.tcp
        parameters.includePeerToPeer = true
        return parameters
    }

    private func listen() {
        guard running, let listener = try? NWListener(using: parameters) else { return }
        listener.service = NWListener.Service(name: name, type: Self.service)
        listener.newConnectionHandler = { [weak self] connection in
            MainActor.assumeIsolated { self?.add(connection, to: nil) }
        }
        listener.stateUpdateHandler = { [weak self, weak listener] state in
            MainActor.assumeIsolated {
                // Refused while the question about the local network was still on screen: it listens again.
                guard case .failed = state, let self, self.listener === listener else { return }
                self.listener = nil
                self.again { self.listen() }
            }
        }
        self.listener = listener
        listener.start(queue: .main)
    }

    private func browse() {
        guard running else { return }
        let browser = NWBrowser(for: .bonjour(type: Self.service, domain: nil), using: parameters)
        browser.browseResultsChangedHandler = { [weak self] results, _ in
            let found = results.reduce(into: [String: NWEndpoint]()) { all, result in
                if case let .service(name, _, _, _) = result.endpoint { all[name] = result.endpoint }
            }
            MainActor.assumeIsolated { self?.saw(found) }
        }
        browser.stateUpdateHandler = { [weak self, weak browser] state in
            MainActor.assumeIsolated {
                guard let self, self.browser === browser else { return }
                switch state {
                case .ready:
                    self.onBlocked(false)
                case let .waiting(error):
                    if case let .dns(code) = error, code == Self.localNetworkOff { self.onBlocked(true) }
                case .failed:
                    self.browser = nil
                    self.again { self.browse() }
                default:
                    break
                }
            }
        }
        self.browser = browser
        browser.start(queue: .main)
    }

    private func again(_ start: @escaping @MainActor () -> Void) {
        // Only for the sheet that asked: `name` is made up at each start, so one closed and opened again within the
        // second doesn't get the old one's second try on top of its own.
        let asked = name
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            if let self, running, name == asked { start() }
        }
    }

    private func saw(_ now: [String: NWEndpoint]) {
        guard running else { return }
        found = now
        let waiting = now.filter { other, _ in name < other && !peers.values.contains { $0.name == other } }
            .sorted { called[$0.key, default: .distantPast] < called[$1.key, default: .distantPast] }
        // No place left: the rest wait, with no connection made only to be dropped.
        for (other, endpoint) in waiting where makeRoom() {
            add(NWConnection(to: endpoint, using: parameters), to: other)
        }
        // No place for some of them yet: one comes free within a few seconds.
        if waiting.contains(where: { other, _ in !peers.values.contains { $0.name == other } }) { lookAgain() }
    }

    /// Looks at the phones in sight again in a second, once, however many asked.
    private func lookAgain() {
        guard !lookingAgain else { return }
        lookingAgain = true
        again {
            self.lookingAgain = false
            self.saw(self.found)
        }
    }

    /// A place for one more phone. In a room full of people shaking hands, a phone that hasn't been close for a few
    /// seconds gives its up, so the one held to this phone is never kept out by phones across the room. One still
    /// being put in touch keeps its place: it has `longestCall` for that, and the chip hasn't measured it yet.
    private func makeRoom() -> Bool {
        if peers.count < Self.most { return true }
        guard let far = peers.values.filter(\.isFar).min(by: { $0.lastClose < $1.lastClose }) else { return false }
        far.end()
        return peers.count < Self.most
    }

    /// `other`: the phone this one called, which makes this the one that shows; nil when the other one called.
    private func add(_ connection: NWConnection, to other: String?) {
        guard running, makeRoom() else {
            connection.cancel()
            return
        }
        if let other { called[other] = .now }
        let peer = HandshakeNearbyPeer(connection: connection, name: other)
        peer.code = code
        peer.onCode = onCode
        peer.onSent = onSent
        peer.onBlocked = { [weak self] in self?.onBlocked(true) }
        let id = ObjectIdentifier(peer)
        peer.onEnd = { [weak self] in
            guard let self else { return }
            peers[id] = nil
            // Still in sight: it is called again (the connection dropped, the chip gave up on it, or it gave its place up).
            lookAgain()
        }
        peers[id] = peer
        peer.start()
    }
}

/// One phone nearby: the connection to it and how far it is.
@MainActor
final class HandshakeNearbyPeer: NSObject, NISessionDelegate {
    /// The name it goes by, when this phone called it: this phone then shows the code.
    let name: String?
    var code: String? {
        didSet { if oldValue != code { handOver() } }
    }

    var onCode: (@MainActor (String) -> Void)?
    var onSent: (@MainActor () -> Void)?
    var onBlocked: (@MainActor () -> Void)?
    var onEnd: (@MainActor () -> Void)?

    private let connection: NWConnection
    private let session = NISession()
    private let key = Curve25519.KeyAgreement.PrivateKey()
    private var seal: SymmetricKey?
    private var configuration: NINearbyPeerConfiguration?
    private var distance = HandshakeTouchingDistance()
    /// When it last measured within a step or two of this phone; from when the chip began, so it has time to be
    /// measured at all.
    private(set) var lastClose = Date.now
    private var sent: String?
    private var received: String?
    private var ended = false

    private static let longestMessage = 16384
    private static let longestCall = Duration.seconds(6)

    init(connection: NWConnection, name: String?) {
        self.connection = connection
        self.name = name
        super.init()
        session.delegate = self
        session.delegateQueue = .main
    }

    func start() {
        connection.stateUpdateHandler = { [weak self] state in
            MainActor.assumeIsolated {
                switch state {
                case .ready: self?.introduce()
                case .failed, .waiting: self?.end()
                default: break
                }
            }
        }
        connection.start(queue: .main)
        // A call that never gets through is dropped, so the next one is made.
        Task { [weak self] in
            try? await Task.sleep(for: Self.longestCall)
            if let self, seal == nil { end() }
        }
    }

    func end() {
        guard !ended else { return }
        ended = true
        session.invalidate()
        connection.cancel()
        onEnd?()
    }

    private func introduce() {
        guard let token = session.discoveryToken,
              let data = try? NSKeyedArchiver.archivedData(withRootObject: token, requiringSecureCoding: true) else { return end() }
        send(HandshakeNearbyMessage(token: data, key: key.publicKey.rawRepresentation))
        receive()
    }

    private func send(_ message: HandshakeNearbyMessage) {
        guard let body = try? JSONEncoder().encode(message) else { return }
        let length = withUnsafeBytes(of: UInt32(body.count).bigEndian) { Data($0) }
        connection.send(content: length + body, completion: .contentProcessed { _ in })
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 4, maximumLength: 4) { [weak self] header, _, _, _ in
            MainActor.assumeIsolated {
                guard let self, !self.ended else { return }
                guard let header, header.count == 4 else { return self.end() }
                let length = header.reduce(0) { $0 << 8 | Int($1) }
                guard length > 0, length <= Self.longestMessage else { return self.end() }
                self.receive(length: length)
            }
        }
    }

    private func receive(length: Int) {
        connection.receive(minimumIncompleteLength: length, maximumLength: length) { [weak self] body, _, _, _ in
            MainActor.assumeIsolated {
                guard let self, !self.ended else { return }
                guard let body, let message = try? JSONDecoder().decode(HandshakeNearbyMessage.self, from: body) else { return self.end() }
                self.took(message)
                self.receive()
            }
        }
    }

    private func took(_ message: HandshakeNearbyMessage) {
        if seal == nil, let token = message.token, let theirs = message.key {
            guard let token = try? NSKeyedUnarchiver.unarchivedObject(ofClass: NIDiscoveryToken.self, from: token),
                  let theirKey = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: theirs),
                  let shared = try? key.sharedSecretFromKeyAgreement(with: theirKey) else { return end() }
            seal = shared.hkdfDerivedSymmetricKey(
                using: SHA256.self, salt: Data(), sharedInfo: Data("pantopus-handshake-1".utf8), outputByteCount: 32
            )
            let configuration = NINearbyPeerConfiguration(peerToken: token)
            self.configuration = configuration
            lastClose = .now
            session.run(configuration)
        }
        // Only the phone that called shows; one that shows takes no code from the other.
        if name == nil, let seal, let sealed = message.code,
           let box = try? ChaChaPoly.SealedBox(combined: sealed), let text = try? ChaChaPoly.open(box, using: seal) {
            received = String(data: text, encoding: .utf8)
            handOver()
        }
    }

    /// Sends this phone's code, or uses theirs, once the two are held together by this phone's own measure.
    private func handOver() {
        guard distance.isTouching else { return }
        if name != nil {
            guard let code, code != sent, let seal, let box = try? ChaChaPoly.seal(Data(code.utf8), using: seal) else { return }
            sent = code
            send(HandshakeNearbyMessage(code: box.combined))
            onSent?()
        } else if let received {
            self.received = nil
            onCode?(received)
        }
    }

    /// Not beside this phone: the chip is measuring it, and nothing close for a few seconds or no reading at all.
    /// Never while the two are still being put in touch, which can take longer than that in a full room.
    var isFar: Bool {
        seal != nil && Date.now.timeIntervalSince(lastClose) > HandshakeNearby.patience
    }

    private func measured(_ reading: Float?) {
        if let reading, reading <= HandshakeNearby.close { lastClose = .now }
        distance.add(reading)
        handOver()
    }

    // MARK: - NISessionDelegate (on the main queue)

    nonisolated func session(_: NISession, didUpdate nearbyObjects: [NINearbyObject]) {
        let reading = nearbyObjects.first?.distance
        MainActor.assumeIsolated { measured(reading) }
    }

    nonisolated func session(_: NISession, didRemove _: [NINearbyObject], reason: NINearbyObject.RemovalReason) {
        let timedOut = reason == .timeout
        MainActor.assumeIsolated {
            measured(nil)
            if timedOut, let configuration { session.run(configuration) } else { end() }
        }
    }

    nonisolated func sessionWasSuspended(_: NISession) {
        MainActor.assumeIsolated { measured(nil) }
    }

    nonisolated func sessionSuspensionEnded(_: NISession) {
        MainActor.assumeIsolated { if let configuration { session.run(configuration) } }
    }

    nonisolated func session(_: NISession, didInvalidateWith error: any Error) {
        let refused = (error as? NIError)?.code == .userDidNotAllow
        MainActor.assumeIsolated {
            if refused { onBlocked?() }
            end()
        }
    }
}

/// Held together or not, from the chip's readings: near enough several times in a row, and lately.
struct HandshakeTouchingDistance {
    private var inARow = 0
    private var last = Date.distantPast

    /// nil: the chip couldn't tell.
    mutating func add(_ reading: Float?, at now: Date = .now) {
        if let reading, reading <= HandshakeNearby.touching {
            inARow = isLate(now) ? 1 : inARow + 1
            last = now
        } else {
            inARow = 0
        }
    }

    var isTouching: Bool {
        inARow >= HandshakeNearby.readingsNeeded && !isLate(.now)
    }

    private func isLate(_ now: Date) -> Bool {
        now.timeIntervalSince(last) > 1
    }
}
