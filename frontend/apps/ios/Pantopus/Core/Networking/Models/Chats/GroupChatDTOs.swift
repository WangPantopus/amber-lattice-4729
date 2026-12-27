//
//  GroupChatDTOs.swift
//  Pantopus
//
//  Group chats people start themselves (`backend/services/groupChats.js`; the rules are in docs/product/group-chats.md).
//

import Foundation

/// Someone this person may put in a group chat: a connection, or someone in their home.
public struct GroupPersonDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let username: String?
    public let avatarURL: String?
    /// In the group asked about already.
    public let inGroup: Bool?

    private enum CodingKeys: String, CodingKey {
        case id, name, username
        case avatarURL = "avatar_url"
        case inGroup = "in_group"
    }
}

/// `GET /api/chat/group/people`.
public struct GroupPeopleResponse: Decodable, Sendable, Hashable {
    /// The most people a group can have, its owner included.
    public let limit: Int
    public let people: [GroupPersonDTO]
}

/// The group a change answers with.
public struct GroupChatRoomResponse: Decodable, Sendable, Hashable {
    public struct Room: Decodable, Sendable, Hashable {
        public let id: String
        public let name: String?
    }

    public let room: Room
}

/// `room.group` on `GET /api/chat/rooms/:roomId`: what the reader may do in a group people started.
public struct GroupChatRights: Decodable, Sendable, Hashable {
    public let limit: Int
    public let memberCount: Int
    /// `owner`, `admin` or `member`; nil once they left or were removed.
    public let role: String?
    public let canRename: Bool
    public let canAdd: Bool
    public let canRemove: Bool
    public let canClose: Bool
    public let canLeave: Bool

    private enum CodingKeys: String, CodingKey {
        case limit, role
        case memberCount = "member_count"
        case canRename = "can_rename"
        case canAdd = "can_add"
        case canRemove = "can_remove"
        case canClose = "can_close"
        case canLeave = "can_leave"
    }
}
