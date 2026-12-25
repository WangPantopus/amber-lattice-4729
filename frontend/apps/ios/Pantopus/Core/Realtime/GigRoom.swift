//
//  GigRoom.swift
//  Pantopus
//
//  A task's room on the socket, which its own page and Compare bids both listen in. The server knows one membership for
//  each connection, so the last page that listens leaves, whichever that is: going back, the page under Compare bids
//  appears, and joins, before the one over it is gone.
//

import Foundation

@MainActor
enum GigRoom {
    /// Pages that listen, by their task.
    private static var held: [String: Int] = [:]

    static func hold(_ gigId: String) {
        held[gigId, default: 0] += 1
        joinAgain(gigId)
    }

    static func letGo(_ gigId: String) {
        let left = (held[gigId] ?? 1) - 1
        held[gigId] = left > 0 ? left : nil
        if left <= 0 { SocketClient.shared.emit("gig:leave", payload: ["gigId": gigId]) }
    }

    /// The server forgets the membership with each connection; the pages that listen are still the same.
    static func joinAgain(_ gigId: String) {
        SocketClient.shared.emit("gig:join", payload: ["gigId": gigId])
    }
}

/// The task page's place in its room. It counts once, however often it joins again after a new connection.
@MainActor
final class GigRoomPlace {
    private var isIn = false

    func say(_ event: String, _ gigId: String) {
        if event == "gig:leave" {
            guard isIn else { return }
            isIn = false
            GigRoom.letGo(gigId)
        } else if isIn {
            GigRoom.joinAgain(gigId)
        } else {
            isIn = true
            GigRoom.hold(gigId)
        }
    }
}
