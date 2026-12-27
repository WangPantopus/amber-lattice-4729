//
//  CallCenter+Person.swift
//  Pantopus
//
//  What the person does: call, answer, decline or hang up, mute; in the app or
//  on the phone's own call screen.
//

import AVFAudio
import Foundation
import UIKit

extension CallCenter {
    private static let refusedByPhone = "The phone couldn't start the call. End any other call and try again."

    func startCall(to person: CallPersonDTO) {
        // On a call already: back to it.
        guard showing == nil || showing?.phase == .over else { return isSmall = false }
        let mine = nextTurn()
        endpointId = UUID().uuidString.lowercased()
        systemId = UUID(uuidString: endpointId) ?? UUID()
        isSystemOutgoing = true
        isSmall = false
        showing = Showing(phase: .calling, person: person, isBusy: true)
        Task {
            guard await mayUseMicrophone(mine) else { return }
            if let system {
                let isStarted = await withCheckedContinuation { done in
                    system.start(systemId, name: person.name) { done.resume(returning: $0) }
                }
                guard mine == turn else { return }
                guard isStarted else { return finish(note: Self.refusedByPhone, stays: true) }
            } else {
                audio.prepare()
            }
            await place(person, mine)
        }
    }

    func place(_ person: CallPersonDTO, _ mine: Int) async {
        SocketClient.shared.setHeldForCall(true)
        let endpoint = endpointId
        do {
            let started: CallStartResponse = try await APIClient.shared.request(CallsEndpoints.start(
                userId: person.id,
                endpointId: endpoint
            ))
            guard mine == turn else {
                // Cancelled before the server had answered.
                if started.result == "ringing" { tellEnded(started.call.id, endpoint, failed: false) }
                return
            }
            call = started.call
            if started.result == "busy" { return finish(note: endNote(started.call), .unanswered) }
            if started.result == "theirs" {
                await attach()
                _ = await take(mine)
                return
            }
            relay = started.relay
            // Held to the ear to hear it ring.
            audio.watchesEar(true)
            showing?.isBusy = false
            showing?.person = started.call.other
            // The server ends it when nobody answers; this is for when that word doesn't arrive.
            wait(.seconds(started.call.ringSecondsLeft + 10)) { [weak self] in self?.hangUp() }
            await attach()
        } catch {
            if mine == turn { finish(note: error.localizedDescription, stays: true, .failed) }
        }
    }

    /// Answer, on the app's own ringing screen.
    func answer() {
        guard showing?.phase == .incoming, showing?.isBusy == false else { return }
        let mine = turn
        audio.prepare()
        Task {
            guard await mayUseMicrophone(mine) else { return }
            _ = await take(mine)
        }
    }

    /// Answer, on the phone's.
    func systemAnswered(_ id: UUID) async -> Bool {
        guard id == systemId, showing != nil else { return false }
        let mine = turn
        if AVAudioApplication.shared.recordPermission == .undetermined, UIApplication.shared.applicationState != .active {
            return await takeBeforeAsking(mine)
        }
        guard await mayUseMicrophone(mine) else { return false }
        return await take(mine)
    }

    func take(_ mine: Int) async -> Bool {
        // A push rings before the server has been asked about the call: its id is CallKit's.
        guard let id = call?.id ?? (isSystemOutgoing ? nil : systemId.uuidString.lowercased()) else { return false }
        let endpoint = endpointId
        showing?.isBusy = true
        do {
            if signedInUserId == nil { await AuthManager.shared.restoreSession() }
            let answered = try await takeOnServer(id, endpoint, mine)
            guard mine == turn else {
                tellEnded(id, endpoint, failed: false)
                return false
            }
            call = answered.call
            relay = answered.relay
            connect()
            await attach()
            return true
        } catch {
            if mine == turn { finish(note: error.localizedDescription, stays: true, .failed) }
            // Without a refusal the server may have given this device the call: then nobody is on it.
            if !Self.isRefusal(error) { tellEnded(id, endpoint, failed: true) }
            return false
        }
    }

    /// The same device asking again gets the same answer, so a reply lost on the way is asked for again.
    private func takeOnServer(_ id: String, _ endpoint: String, _ mine: Int) async throws -> CallAnswerResponse {
        do {
            return try await APIClient.shared.request(CallsEndpoints.answer(id: id, endpointId: endpoint))
        } catch where !Self.isRefusal(error) && mine == turn {
            try await Task.sleep(for: .seconds(1))
            return try await APIClient.shared.request(CallsEndpoints.answer(id: id, endpointId: endpoint))
        }
    }

    private static func isRefusal(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .clientError, .forbidden, .notFound, .unauthorized: true
        default: false
        }
    }

    /// Decline, cancel or hang up.
    func hangUp() {
        guard showing != nil, showing?.phase != .over else { return }
        let (ending, endpoint) = (call, endpointId)
        let wasTalking = [.connecting, .connected, .reconnecting].contains(showing?.phase)
        // Taken, but never with a microphone: not a call that was answered and talked on.
        let neverStarted = waitsForMicrophone
        finish(note: wasTalking ? "Call ended" : nil, .remoteEnded)
        if let ending { tellEnded(ending.id, endpoint, failed: neverStarted) }
    }

    func systemEnded(_ id: UUID?) {
        guard id == nil || id == systemId else { return }
        hangUp()
    }

    func toggleMute() {
        guard let showing else { return }
        systemMuted(!showing.isMuted)
        system?.mute(systemId, !showing.isMuted)
    }

    func systemMuted(_ isMuted: Bool) {
        guard connection != nil else { return }
        connection?.isMuted = isMuted
        showing?.isMuted = isMuted
    }

    /// Asked for on the first call; refused, the call says where to allow it.
    func mayUseMicrophone(_ mine: Int) async -> Bool {
        var isAllowed = await AVAudioApplication.requestRecordPermission()
        if !isAllowed, AVAudioApplication.shared.recordPermission == .undetermined, await isOnScreen(mine) {
            // Nobody saw the question: the phone was locked. Now it can be asked.
            isAllowed = await AVAudioApplication.requestRecordPermission()
        }
        guard mine == turn else { return false }
        guard !isAllowed else { return true }
        // Another device of this person may still answer, so the call isn't declined.
        finish(note: "Allow the microphone for Pantopus in Settings to make calls.", stays: true, .failed)
        showing?.needsMicrophone = true
        return false
    }
}
