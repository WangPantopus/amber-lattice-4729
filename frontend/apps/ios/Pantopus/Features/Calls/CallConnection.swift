//
//  CallConnection.swift
//  Pantopus
//
//  The sound between two devices (WebRTC). The same steps as on the web
//  (`callConnection.ts`) and Android (`CallConnection.kt`):
//   - the one who called makes every offer, numbered (`round`), and says it
//     again until it is answered;
//   - the one called only answers; when it notices the sound stop first, it
//     asks for a new offer (`restart`);
//   - network addresses follow as they are found, marked with their round.
//  All of it goes out through `send`; nothing is kept or logged.
//

import Foundation
@preconcurrency import WebRTC

@MainActor
final class CallConnection: NSObject {
    enum State { case connected, lost }

    struct Failure: Error {}

    private static let sayAgain: Duration = .milliseconds(2500)
    /// A short gap often heals by itself; after this the two connect again.
    private static let restartAfter: Duration = .seconds(2)
    private static let restartAgain: Duration = .seconds(6)

    private static let factory: RTCPeerConnectionFactory = {
        // Its own log would write down the descriptions and addresses.
        RTCSetMinDebugLogLevel(.none)
        RTCInitializeSSL()
        return RTCPeerConnectionFactory()
    }()

    private let isCaller: Bool
    private let send: ([String: Any]) -> Void
    private let onState: (State) -> Void
    private let peer: RTCPeerConnection
    private let microphone: RTCAudioTrack

    private var round = 0
    private var hasAnswered = false
    private var early: [(round: Int, candidates: [CallSignal.Candidate])] = []
    private var outgoing: [[String: Any]] = []
    private var flush: Task<Void, Never>?
    private var repeating: Task<Void, Never>?
    private var restarting: Task<Void, Never>?
    private var work: Task<Void, Never>?
    private var isClosed = false

    init?(relay: CallRelayDTO, isCaller: Bool, send: @escaping ([String: Any]) -> Void, onState: @escaping (State) -> Void) {
        let configuration = RTCConfiguration()
        configuration.iceServers = relay.iceServers.map {
            RTCIceServer(urlStrings: $0.urls, username: $0.username, credential: $0.credential)
        }
        configuration.iceTransportPolicy = relay.iceTransportPolicy == "all" ? .all : .relay
        configuration.bundlePolicy = .maxBundle
        configuration.sdpSemantics = .unifiedPlan
        // Wi-Fi to cellular: new addresses are looked for by itself.
        configuration.continualGatheringPolicy = .gatherContinually
        let none = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let peer = Self.factory.peerConnection(with: configuration, constraints: none, delegate: nil) else { return nil }
        self.peer = peer
        self.isCaller = isCaller
        self.send = send
        self.onState = onState
        microphone = Self.factory.audioTrack(with: Self.factory.audioSource(with: none), trackId: "voice")
        super.init()
        peer.add(microphone, streamIds: ["call"])
        peer.delegate = self
        if isCaller { offer(iceRestart: false) }
    }

    var isMuted: Bool {
        get { !microphone.isEnabled }
        set { microphone.isEnabled = !newValue }
    }

    func hear(_ signal: CallSignal) {
        // One at a time and in order: a description must be in place before the addresses that belong to it.
        enqueue { [weak self] in
            guard let self else { return }
            switch signal.kind {
            case "offer" where !isCaller: try await takeOffer(round: signal.round ?? 0, sdp: signal.sdp ?? "")
            case "answer" where isCaller: try await takeAnswer(round: signal.round ?? 0, sdp: signal.sdp ?? "")
            case "ice": await take(signal.candidates ?? [], round: signal.round ?? 0)
            case "restart" where isCaller && repeating == nil: offer(iceRestart: true)
            default: break
            }
        }
    }

    /// The network changed under us: connect again now rather than when the old way is given up.
    func networkChanged() {
        if !isClosed, peer.iceConnectionState != .new { again() }
    }

    func close() {
        isClosed = true
        [flush, repeating, restarting].forEach { $0?.cancel() }
        peer.delegate = nil
        peer.close()
    }

    #if DEBUG
    /// Bytes and level each way, for checking that sound flows. No addresses.
    func soundNumbers() async -> String {
        let report: RTCStatisticsReport = await withCheckedContinuation { done in peer.statistics { done.resume(returning: $0) } }
        let all = report.statistics.values
        let heard = all.first { $0.type == "inbound-rtp" }?.values
        let sent = all.first { $0.type == "outbound-rtp" }?.values
        func number(_ value: NSObject?) -> String {
            (value as? NSNumber)?.stringValue ?? "0"
        }
        return "in=\(number(heard?["bytesReceived"])) energy=\(number(heard?["totalAudioEnergy"])) out=\(number(sent?["bytesSent"]))"
    }
    #endif

    // MARK: - Descriptions

    private func enqueue(_ step: @escaping @MainActor () async throws -> Void) {
        let before = work
        work = Task { [weak self] in
            await before?.value
            guard let self, !isClosed else { return }
            try? await step() // the next round mends what failed
        }
    }

    private func offer(iceRestart: Bool) {
        enqueue { [weak self] in
            guard let self else { return }
            round += 1
            outgoing = []
            try await setLocal(.offer, sdp: describe(iceRestart: iceRestart))
            sayOffer()
            repeating?.cancel()
            repeating = Task { [weak self] in
                while await (try? Task.sleep(for: Self.sayAgain)) != nil, !Task.isCancelled {
                    self?.sayOffer()
                }
            }
        }
    }

    private func sayOffer() {
        // As it stands now: said again, it carries the addresses found since.
        guard let sdp = peer.localDescription?.sdp else { return }
        send(["kind": "offer", "round": round, "sdp": sdp])
    }

    private func takeOffer(round heard: Int, sdp: String) async throws {
        guard heard >= round else { return }
        if heard == round {
            // Our answer was lost on the way.
            if hasAnswered, let sdp = peer.localDescription?.sdp { send(["kind": "answer", "round": round, "sdp": sdp]) }
            return
        }
        round = heard
        hasAnswered = false
        outgoing = []
        try await setRemote(.offer, sdp: sdp)
        let answer = try await describe(iceRestart: false)
        try await setLocal(.answer, sdp: answer)
        hasAnswered = true
        send(["kind": "answer", "round": round, "sdp": answer])
        await takeEarly()
    }

    private func takeAnswer(round heard: Int, sdp: String) async throws {
        guard heard == round, peer.signalingState == .haveLocalOffer else { return }
        repeating?.cancel()
        repeating = nil
        try await setRemote(.answer, sdp: sdp)
        await takeEarly()
    }

    // MARK: - Addresses

    private func take(_ candidates: [CallSignal.Candidate], round heard: Int) async {
        guard heard >= round else { return }
        guard heard == round, peer.remoteDescription != nil, peer.signalingState == .stable else {
            early.append((heard, candidates))
            return
        }
        for item in candidates {
            let candidate = RTCIceCandidate(sdp: item.candidate, sdpMLineIndex: item.sdpMLineIndex ?? 0, sdpMid: item.sdpMid)
            await withCheckedContinuation { done in peer.add(candidate) { _ in done.resume() } }
        }
    }

    private func takeEarly() async {
        let waiting = early
        early = []
        for item in waiting {
            await take(item.candidates, round: item.round)
        }
    }

    private func found(sdp: String, mid: String?, line: Int32) {
        guard !isClosed else { return }
        outgoing.append(["candidate": sdp, "sdpMid": mid ?? "0", "sdpMLineIndex": Int(line)])
        guard flush == nil else { return }
        flush = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(80))
            guard let self, !Task.isCancelled else { return }
            flush = nil
            let batch = Array(outgoing.prefix(40))
            outgoing.removeFirst(batch.count)
            if !batch.isEmpty { send(["kind": "ice", "round": round, "candidates": batch]) }
        }
    }

    // MARK: - Losing it and getting it back

    private func moved(to state: RTCIceConnectionState) {
        guard !isClosed else { return }
        switch state {
        case .connected, .completed:
            restarting?.cancel()
            restarting = nil
            onState(.connected)
        case .disconnected, .failed:
            onState(.lost)
            guard restarting == nil else { return }
            restarting = Task { [weak self] in
                if state == .disconnected { try? await Task.sleep(for: Self.restartAfter) }
                if !Task.isCancelled { self?.again() }
            }
        default: break
        }
    }

    private func again() {
        guard !isClosed else { return }
        if isCaller { offer(iceRestart: true) } else { send(["kind": "restart", "round": round]) }
        restarting?.cancel()
        restarting = Task { [weak self] in
            try? await Task.sleep(for: Self.restartAgain)
            guard let self, !Task.isCancelled else { return }
            restarting = nil
            if ![.connected, .completed].contains(peer.iceConnectionState) { again() }
        }
    }

    // MARK: - WebRTC's own steps, one text in and out

    /// This device's next description: an offer from the one who called, an answer from the other.
    private func describe(iceRestart: Bool) async throws -> String {
        let constraints = RTCMediaConstraints(
            mandatoryConstraints: iceRestart ? [kRTCMediaConstraintsIceRestart: kRTCMediaConstraintsValueTrue] : nil,
            optionalConstraints: nil
        )
        return try await withCheckedThrowingContinuation { done in
            let took: @Sendable (RTCSessionDescription?, (any Error)?) -> Void = { description, _ in
                if let sdp = description?.sdp { done.resume(returning: sdp) } else { done.resume(throwing: Failure()) }
            }
            if isCaller { peer.offer(for: constraints, completionHandler: took) } else { peer.answer(
                for: constraints,
                completionHandler: took
            ) }
        }
    }

    private func setLocal(_ type: RTCSdpType, sdp: String) async throws {
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
            peer.setLocalDescription(RTCSessionDescription(type: type, sdp: sdp)) { error in
                if let error { done.resume(throwing: error) } else { done.resume() }
            }
        }
    }

    private func setRemote(_ type: RTCSdpType, sdp: String) async throws {
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
            peer.setRemoteDescription(RTCSessionDescription(type: type, sdp: sdp)) { error in
                if let error { done.resume(throwing: error) } else { done.resume() }
            }
        }
    }
}

/// Called on WebRTC's own thread; the main queue keeps their order.
extension CallConnection: RTCPeerConnectionDelegate {
    nonisolated func peerConnection(_: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        let (sdp, mid, line) = (candidate.sdp, candidate.sdpMid, candidate.sdpMLineIndex)
        DispatchQueue.main.async { MainActor.assumeIsolated { self.found(sdp: sdp, mid: mid, line: line) } }
    }

    nonisolated func peerConnection(_: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
        DispatchQueue.main.async { MainActor.assumeIsolated { self.moved(to: newState) } }
    }

    nonisolated func peerConnection(_: RTCPeerConnection, didChange _: RTCSignalingState) {}
    nonisolated func peerConnection(_: RTCPeerConnection, didAdd _: RTCMediaStream) {}
    nonisolated func peerConnection(_: RTCPeerConnection, didRemove _: RTCMediaStream) {}
    nonisolated func peerConnectionShouldNegotiate(_: RTCPeerConnection) {}
    nonisolated func peerConnection(_: RTCPeerConnection, didChange _: RTCIceGatheringState) {}
    nonisolated func peerConnection(_: RTCPeerConnection, didRemove _: [RTCIceCandidate]) {}
    nonisolated func peerConnection(_: RTCPeerConnection, didOpen _: RTCDataChannel) {}
}
