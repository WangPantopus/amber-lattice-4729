//
//  ChatItemEndpoints.swift
//  Pantopus
//
//  Endpoint builders for `backend/routes/chatItems.js`, mounted at
//  `/api/chat/items`. Sending a thing is an ordinary chat message with
//  `metadata.item` or `metadata.ask`.
//

import Foundation

public enum ChatItemEndpoints {
    private static func acting(_ query: [String: String?], as businessId: String?) -> [String: String] {
        query.merging(["as_business_user_id": businessId]) { $1 }.compactMapValues(\.self)
    }

    /// `GET /api/chat/items/menu` — what this person can send and ask for here.
    public static func menu(roomId: String, asBusinessUserId: String? = nil) -> Endpoint {
        Endpoint(method: .get, path: "/api/chat/items/menu", query: acting(["room_id": roomId], as: asBusinessUserId))
    }

    /// `GET /api/chat/items/mine` — their own things, newest first, or the ones `search` finds; `toInvite`: to invite the
    /// other person to.
    public static func mine(
        roomId: String?,
        kind: String? = nil,
        search: String? = nil,
        toInvite: Bool = false,
        asBusinessUserId: String? = nil
    ) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/chat/items/mine",
            query: acting(["room_id": roomId, "kind": kind, "q": search, "for": toInvite ? "invite" : nil], as: asBusinessUserId)
        )
    }

    /// `GET /api/chat/items/homes` — their homes, to pick one to share.
    public static func homes() -> Endpoint {
        Endpoint(method: .get, path: "/api/chat/items/homes")
    }

    /// `POST /api/chat/items/check` — one thing before it is sent, and who couldn't open it.
    public static func check(_ ref: ChatItemRef, roomId: String?, userIds: [String]) -> Endpoint {
        struct Body: Encodable {
            let kind: String
            let id: String
            let room_id: String?
            let user_ids: [String]
        }
        return Endpoint(
            method: .post,
            path: "/api/chat/items/check",
            body: Body(kind: ref.kind, id: ref.id, room_id: roomId, user_ids: userIds)
        )
    }

    /// `POST /api/chat/items/cards` — these messages' cards for this reader, read now.
    public static func cards(messageIds: [String]) -> Endpoint {
        struct Body: Encodable {
            let message_ids: [String]
        }
        return Endpoint(method: .post, path: "/api/chat/items/cards", body: Body(message_ids: messageIds))
    }

    /// `POST /api/chat/items/act` — an answer pressed on a card.
    public static func act(messageId: String, action: String, input: [String: JSONValue]) -> Endpoint {
        struct Body: Encodable {
            let message_id: String
            let action: String
            let input: [String: JSONValue]
        }
        return Endpoint(method: .post, path: "/api/chat/items/act", body: Body(message_id: messageId, action: action, input: input))
    }
}
