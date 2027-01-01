//
//  CallCenter+Connection.swift
//  Pantopus
//
//  The call's connection: made once it is answered, watched while it goes on,
//  given up when it is lost.
//

import Foundation

extension CallCenter {
    /// Never connected in this long: give up. Lost for this long: it is over.
    private static let connectWithin: Duration = .seconds(25)
    private static let lostFor: Duration = .seconds(30)
    private static let sayLostAfter: Duration = .seconds(1)
    private static let askEvery: Duration = .seconds(4)

    func connect() {
        guard connection == nil, let call, let relay else { return }
        let (id, endpoint, mine) = (call.id, endpointId, turn)
        audio.stopTone()
        showing?.phase = .connecting
        showing?.isBusy = false
        // The caller sees "Connecting…" too. What their device says meanwhile is kept (`unheard`).
        guard !waitsForMicrophone else { return }
        connection = CallConnection(relay: relay, isCaller: !call.isIncoming) { data in
            SocketClient.shared.emit("call:signal", payload: ["callId": id, "endpointId": endpoint, "data": data])
        } onState: { [weak self] state in
            guard let self, mine == turn else { return }
            if state == .connected { soundCameThrough() } else { soundStopped() }
        }
        guard let connection else { return giveUp(neverConnected: true) }
        if system == nil { audio.startByItself() }
        if isSystemOutgoing { system?.connecting(systemId) }
        wait(Self.connectWithin) { [weak self] in self?.giveUp(neverConnected: true) }
        unheard.forEach(connection.hear)
        unheard = []
        asking = Task { [weak self] in
            // Without the socket the server is asked instead whether the call still goes on.
            while await (try? Task.sleep(for: Self.askEvery)) != nil, !Task.isCancelled {
                #if DEBUG
                if let numbers = await self?.connection?.soundNumbers() { NSLog("call sound %@", numbers) }
                #endif
                guard SocketClient.shared.connectionState != .connected else { continue }
                if let answer = try? await APIClient.shared.request(CallsEndpoints.call(id: id), as: CallResponse.self) {
                    self?.heardState(answer.call)
                }
            }
        }
    }

    func soundCameThrough() {
        deadline?.cancel()
        if showing?.since == nil {
            showing?.since = Date()
            if isSystemOutgoing { system?.connected(systemId) }
        }
        showing?.phase = .connected
        audio.watchesEar(true)
    }

    func soundStopped() {
        guard showing?.since != nil, showing?.phase != .reconnecting else { return }
        // A moment without sound isn't said: it heals, or the other side hung up and the server's word is on its way.
        wait(Self.sayLostAfter) { [weak self] in
            self?.showing?.phase = .reconnecting
            self?.wait(Self.lostFor) { self?.giveUp(neverConnected: false) }
        }
    }

    func giveUp(neverConnected: Bool) {
        let (ending, endpoint) = (call, endpointId)
        finish(note: neverConnected ? "The call couldn't connect." : "The connection was lost.", .failed)
        if let ending { tellEnded(ending.id, endpoint, failed: neverConnected) }
    }
}
