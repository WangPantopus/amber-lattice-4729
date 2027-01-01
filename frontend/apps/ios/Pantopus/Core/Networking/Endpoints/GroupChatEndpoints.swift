//
//  GroupChatEndpoints.swift
//  Pantopus
//
//  Group chats people start themselves (`backend/routes/chats.js`).
//

import Foundation

public enum GroupChatEndpoints {
    /// `GET /api/chat/group/people`: who this person may add, and with `roomId` who is in that group already.
    /// Route `backend/routes/chats.js:1769`.
    public static func people(roomId: String? = nil) -> Endpoint {
        Endpoint(
            method: .get,
            path: "/api/chat/group/people",
            query: roomId.map { ["roomId": $0] } ?? [:],
            cachePolicy: .reloadIgnoringLocalCacheData
        )
    }

    /// `POST /api/chat/group`. `id` is made once per new group: sent again after a lost answer, it finds the group already
    /// made. Route `backend/routes/chats.js:1781`.
    public static func create(id: String, name: String, memberIds: [String]) -> Endpoint {
        struct Body: Encodable, Sendable {
            let id: String
            let roomName: String
            let participantIds: [String]
        }
        return Endpoint(method: .post, path: "/api/chat/group", body: Body(id: id, roomName: name, participantIds: memberIds))
    }

    /// `PUT /api/chat/rooms/:roomId`: a new name. Route `backend/routes/chats.js:1824`.
    public static func rename(roomId: String, name: String) -> Endpoint {
        Endpoint(method: .put, path: "/api/chat/rooms/\(roomId)", body: ["roomName": name])
    }

    /// `POST /api/chat/rooms/:roomId/participants`. Route `backend/routes/chats.js:3104`.
    public static func add(roomId: String, memberIds: [String]) -> Endpoint {
        Endpoint(method: .post, path: "/api/chat/rooms/\(roomId)/participants", body: ["userIds": memberIds])
    }

    /// `DELETE /api/chat/rooms/:roomId/participants/:userId`: removes someone, or leaves (one's own id).
    /// Route `backend/routes/chats.js:3129`.
    public static func remove(roomId: String, userId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/chat/rooms/\(roomId)/participants/\(userId)")
    }

    /// `DELETE /api/chat/rooms/:roomId`: closes it for everyone. Route `backend/routes/chats.js:1836`.
    public static func close(roomId: String) -> Endpoint {
        Endpoint(method: .delete, path: "/api/chat/rooms/\(roomId)")
    }
}
