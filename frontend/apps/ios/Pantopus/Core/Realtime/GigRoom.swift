//
//  GigRoom.swift
//  Pantopus
//
//  A task's room on the socket, which its own page and Compare bids both listen in. The server knows one membership for
//  each connection, so the page that is covered can't leave while the one over it still listens.
//

import Foundation

@MainActor
enum GigRoom {
    /// Pages that hold a room open, by its task.
    private static var held: [String: Int] = [:]

    static func hold(_ gigId: String) {
        held[gigId, default: 0] += 1
        SocketClient.shared.emit("gig:join", payload: ["gigId": gigId])
    }

    static func letGo(_ gigId: String) {
        let left = (held[gigId] ?? 1) - 1
        held[gigId] = left > 0 ? left : nil
        if left <= 0 { SocketClient.shared.emit("gig:leave", payload: ["gigId": gigId]) }
    }

    /// The task page's own join and leave.
    static func emit(_ event: String, _ gigId: String) {
        if event == "gig:leave", held[gigId] != nil { return }
        SocketClient.shared.emit(event, payload: ["gigId": gigId])
    }
}
