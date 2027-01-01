//
//  CallCenter+Heard.swift
//  Pantopus
//
//  What the server and the other device say: a call rings, was answered or is
//  over, by push or over the socket.
//

import CallKit
import Foundation

extension CallCenter {
    /// A push woke the app, or came while it was open. It is reported to CallKit whatever it turns out to be.
    func heardPush(_ push: CallPush, done: @escaping @MainActor @Sendable () -> Void) {
        guard let system else { return done() }
        let stranger = push.recipientId != nil && signedInUserId != nil && push.recipientId != signedInUserId
        guard let id = push.callId, !stranger else { return system.ringForNothing(done: done) }
        if let call, call.id == id.uuidString.lowercased(), id == systemId {
            // The open app heard of it first: the same call. (Both called at once, it is already on, as the one made here.)
            return system.ring(id, name: push.callerName) { _ in done() }
        }
        guard showing == nil || showing?.phase == .over else { return system.ringForNothing(done: done) }
        let mine = nextTurn()
        systemId = id
        isSystemOutgoing = false
        isSmall = false
        endpointId = UUID().uuidString.lowercased()
        let person = CallPersonDTO(id: push.callerId, name: push.callerName, photoURL: push.callerPhotoURL)
        showing = Showing(phase: .incoming, person: person, isRinging: true)
        system.ring(id, name: push.callerName) { [weak self] isRinging in
            done()
            // A Focus keeps it silent: it rings out for the caller, and is a missed call here.
            if !isRinging, let self, mine == turn { finish(note: nil, tellsSystem: false) }
        }
        SocketClient.shared.setHeldForCall(true)
        wait(.seconds(50)) { [weak self] in self?.finish(note: nil, .unanswered) }
        Task { await confirm(id.uuidString.lowercased(), mine) }
    }

    /// The push may be old, and the call answered elsewhere or given up: ask, and keep asking while it rings.
    func confirm(_ id: String, _ mine: Int) async {
        if signedInUserId == nil { await AuthManager.shared.restoreSession() }
        if let token = AuthManager.shared.accessToken { SocketClient.shared.connect(token: token) }
        while mine == turn, showing?.phase == .incoming {
            do {
                let answer: CallResponse = try await APIClient.shared.request(CallsEndpoints.call(id: id))
                guard mine == turn else { return }
                if call == nil {
                    call = answer.call
                    showing?.person = answer.call.other
                    await attach()
                }
                heardState(answer.call)
            } catch APIError.notFound, APIError.unauthorized {
                if mine == turn { finish(note: nil, .failed) }
                return
            } catch {
                // No answer yet: the phone goes on ringing and this asks again.
            }
            try? await Task.sleep(for: .seconds(3))
        }
    }

    func heardIncoming(_ next: VoiceCallDTO) {
        guard next.isIncoming, next.state == .ringing, next.ringSecondsLeft > 0, let id = UUID(uuidString: next.id),
              showing == nil || showing?.phase == .over else { return }
        let mine = nextTurn()
        call = next
        systemId = id
        isSystemOutgoing = false
        endpointId = UUID().uuidString.lowercased()
        isSmall = false
        showing = Showing(phase: .incoming, person: next.other, isRinging: true)
        SocketClient.shared.setHeldForCall(true)
        if let system {
            system.ring(id, name: next.other.name) { [weak self] isRinging in
                // A Focus keeps it silent: it rings out for the caller, and is a missed call here.
                if !isRinging, let self, mine == turn { finish(note: nil, tellsSystem: false) }
            }
        } else {
            audio.play(.ring)
        }
        wait(.seconds(next.ringSecondsLeft + 5)) { [weak self] in self?.finish(note: nil, .unanswered) }
        Task { await attach() }
    }

    func heardState(_ next: VoiceCallDTO) {
        guard let before = call, next.id == before.id, next.state.rank >= before.state.rank else { return }
        call = next
        switch next.state {
        case .ringing: break
        case .ended:
            if waitsForMicrophone { return endUnasked() }
            let reason: CXCallEndedReason = switch next.outcome {
            case "missed", "cancelled": .unanswered
            case "declined" where next.isIncoming: .declinedElsewhere
            case "failed": .failed
            default: .remoteEnded
            }
            finish(note: before.state == .ringing && next.isIncoming ? nil : endNote(next), reason)
        case .active:
            // Another device of this person took it.
            if next.myEndpointId != endpointId { return finish(note: nil, .answeredElsewhere) }
            connect()
        }
    }

    func heardSignal(_ frame: CallSignalFrame) {
        guard frame.callId == call?.id else { return }
        if frame.data.kind == "ringing" {
            guard showing?.phase == .calling, showing?.isRinging == false else { return }
            showing?.isRinging = true
            audio.play(.ringback)
        } else if let connection {
            connection.hear(frame.data)
        } else {
            unheard.append(frame.data)
        }
    }

    func attach() async {
        guard let id = call?.id else { return }
        let reply = await SocketClient.shared.emitWithAck(
            "call:attach", payload: ["callId": id, "endpointId": endpointId], as: CallSocketReply.self
        )
        if let now = reply?.call { heardState(now) }
    }
}
