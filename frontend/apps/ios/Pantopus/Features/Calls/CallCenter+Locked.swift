//
//  CallCenter+Locked.swift
//  Pantopus
//
//  The first call ever, answered on a locked phone. iOS shows the question
//  about the microphone only once the phone is unlocked. Waiting for it with
//  the call unanswered would ring on for the caller, and end as declined. So
//  the call is taken at once: the caller sees "Connecting…", the lock screen
//  says to unlock, and the sound starts when the microphone is allowed.
//

import Foundation
import UIKit
import UserNotifications

extension CallCenter {
    /// As long as the caller's device waits for the sound (`connectWithin`).
    private static let unlockWithin: Duration = .seconds(25)

    func takeBeforeAsking(_ mine: Int) async -> Bool {
        waitsForMicrophone = true
        guard await take(mine), mine == turn, let name = showing?.person.name else { return false }
        system?.say(systemId, "Unlock to talk to \(name)")
        wait(Self.unlockWithin) { [weak self] in self?.endUnasked() }
        Task { await askAndConnect(mine, name: name) }
        return true
    }

    private func askAndConnect(_ mine: Int, name: String) async {
        let (taken, endpoint) = (call, endpointId)
        guard await mayUseMicrophone(mine) else {
            // Refused: the call is this phone's, so the caller has to hear that nobody is on it.
            if showing?.needsMicrophone == true, let taken { tellEnded(taken.id, endpoint, failed: true) }
            return
        }
        waitsForMicrophone = false
        system?.say(systemId, name)
        connect()
    }

    /// Nobody unlocked the phone in time, or the caller gave up: says why, in the app and on the lock screen.
    func endUnasked() {
        let (ending, endpoint, person) = (call, endpointId, showing?.person)
        finish(note: "The call ended before Pantopus could use the microphone. Call back and allow it.", stays: true, .failed)
        guard let ending else { return }
        if ending.state != .ended { tellEnded(ending.id, endpoint, failed: true) }
        guard let person, UIApplication.shared.applicationState != .active else { return }
        let content = UNMutableNotificationContent()
        content.title = person.name
        content.body = "Called you, but Pantopus couldn't use the microphone yet. Open the chat to call back."
        content.sound = .default
        content.userInfo = ["link": "/chat/\(ending.roomId)", "recipient_user_id": signedInUserId ?? ""]
        let request = UNNotificationRequest(identifier: "call-\(ending.id)", content: content, trigger: nil)
        Task { await NotificationLine.add(request) }
    }

    /// True once the app is on screen; false when the call is over before that.
    func isOnScreen(_ mine: Int) async -> Bool {
        while UIApplication.shared.applicationState != .active {
            guard mine == turn, showing != nil else { return false }
            try? await Task.sleep(for: .milliseconds(200))
        }
        return mine == turn
    }
}
