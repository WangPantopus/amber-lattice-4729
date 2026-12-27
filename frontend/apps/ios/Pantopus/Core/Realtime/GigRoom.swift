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

    /// Calls `onChange` whenever something about the task's bids or discussions changed, and after a connection came back, for as
    /// long as the page that asks is shown.
    static func listen(_ gigId: String, onChange: @escaping @MainActor () async -> Void) async {
        let socket = SocketClient.shared
        hold(gigId)
        defer { letGo(gigId) }
        await withTaskGroup(of: Void.self) { group in
            for name in ["gig:bid-update", "gig:status-change"] {
                let events = socket.events(named: name, as: GigRoomEvent.self)
                group.addTask {
                    for await event in events where event.gigId == nil || event.gigId == gigId {
                        await onChange()
                    }
                }
            }
            group.addTask { await hearReservations(onChange: onChange) }
            let states = socket.connectionStates()
            group.addTask {
                var was: Bool?
                for await state in states {
                    let now = state == .connected
                    if now, was == false {
                        await joinAgain(gigId)
                        await onChange()
                    }
                    was = now
                }
            }
        }
    }

    /// Pantopus reserved somebody, that is over, or they were booked: a page outside the task's room has only the notice about it.
    static func hearReservations(onChange: @escaping @MainActor () async -> Void) async {
        let notices = SocketClient.shared.events(named: "notification:new", as: NotificationSignal.self)
        for await notice in notices where ["bid_reserved", "bid_accepted"].contains(notice.type) {
            await onChange()
        }
    }

    /// Something changed on this task: the server tells its poster on every open page, also outside the task's room. A permission to book,
    /// the bank being asked, the booking itself.
    static func hearStatus(of gigId: String?, onChange: @escaping @MainActor () async -> Void) async {
        guard let gigId else { return }
        let events = SocketClient.shared.events(named: "gig:status-change", as: GigRoomEvent.self)
        for await event in events where event.gigId == gigId {
            await onChange()
        }
    }

    /// Something about an offer on an item: a yes, a hold that was placed or let go. It has no room, only the notice.
    static func hearItemOffers(onChange: @escaping @MainActor () async -> Void) async {
        let notices = SocketClient.shared.events(named: "notification:new", as: NotificationSignal.self)
        for await notice in notices where notice.type?.hasPrefix("listing_offer") == true {
            await onChange()
        }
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
