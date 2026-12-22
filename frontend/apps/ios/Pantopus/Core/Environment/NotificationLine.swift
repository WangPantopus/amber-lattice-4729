//
//  NotificationLine.swift
//  Pantopus
//
//  iOS's notification service, asked off the main thread. Taking a waiting notification back looks like a call that
//  returns at once, but it waits where it is made until the service answers, and every other change waits behind it. A
//  phone that has just restarted or is short of memory can take minutes: asked on the main thread at the start, that
//  left the app standing at its opening screen. Here each change is made once the one before it is done, in the order
//  asked for, so a reminder set and one taken away never change places, and a sign-out takes nothing the next account
//  sets.
//

import Foundation
import UserNotifications

@MainActor
enum NotificationLine {
    /// Its own thread waits, never the main one and never one of the few that run the app's other work.
    private static let queue = DispatchQueue(label: "app.pantopus.notifications", qos: .utility)

    /// Makes a change after every one asked for before; the caller goes on at once. The app stays awake until it is made:
    /// a reminder taken back as the person leaves the app must not come up later.
    static func ask(_ change: @escaping @Sendable (UNUserNotificationCenter) -> Void) {
        queue.async {
            let isMade = DispatchSemaphore(value: 0)
            ProcessInfo.processInfo.performExpiringActivity(withReason: "Notifications") { timeIsUp in
                if timeIsUp { isMade.signal() } else { isMade.wait() }
            }
            change(UNUserNotificationCenter.current())
            isMade.signal()
        }
    }

    /// The same, for a caller that goes on only once it is made.
    static func done(_ change: @escaping @Sendable (UNUserNotificationCenter) -> Void) async {
        await withCheckedContinuation { (made: CheckedContinuation<Void, Never>) in
            ask {
                change($0)
                made.resume()
            }
        }
    }

    /// Everything shown or waiting goes: a sign-out.
    static func removeAll() {
        ask {
            $0.removeAllPendingNotificationRequests()
            $0.removeAllDeliveredNotifications()
        }
    }

    /// Sets a notification: what is asked for next, and the caller, wait until iOS has it.
    static func add(_ request: UNNotificationRequest) async {
        nonisolated(unsafe) let request = request
        await done { center in
            let isSet = DispatchSemaphore(value: 0)
            center.add(request) { _ in isSet.signal() }
            isSet.wait()
        }
    }
}
