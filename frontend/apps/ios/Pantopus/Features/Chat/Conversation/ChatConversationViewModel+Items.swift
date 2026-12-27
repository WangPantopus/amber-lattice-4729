//
//  ChatConversationViewModel+Items.swift
//  Pantopus
//
//  Sending something from Pantopus, and asking for something, in this
//  conversation. Both are ordinary messages that name what they are about; the
//  server checks them and writes their words (`backend/services/chatItems`).
//

import Foundation

extension ChatConversationViewModel {
    /// The other person's first name, in a one-to-one conversation.
    var itemOtherName: String? {
        guard case .person = headerCounterparty else { return nil }
        return headerCounterparty.displayName.split(separator: " ").first.map(String.init)
    }

    /// What can be sent and asked for here; nil when it can't be read now. Reading it gives a new conversation its room.
    func itemMenu() async -> ChatItemMenuDTO? {
        guard let roomId = try? await ensureRoomId() else { return nil }
        itemRoomId = roomId
        return try? await api.request(ChatItemEndpoints.menu(roomId: roomId, asBusinessUserId: actingBusinessId))
    }

    func sendItem(_ card: ChatItemCardDTO) async {
        ChatItemStore.shared.remember(card)
        // Tasks and listings are filed under their own topic in a person's conversation, as they always were.
        let topics = ["task": "task", "listing": "listing"]
        await sendRichMessage(
            messageText: card.label,
            messageType: "text",
            metadata: Self.itemMetadata(card.ref),
            topicForPerson: topics[card.kind].map { ($0, card.id, card.title) }
        )
    }

    static func itemMetadata(_ ref: ChatItemRef) -> [String: JSONValue] {
        ["item": .object(["kind": .string(ref.kind), "id": .string(ref.id)])]
    }

    func sendAsk(_ ask: ChatAskKindDTO, fields: [String: JSONValue]) async {
        await sendRichMessage(
            messageText: ask.label,
            messageType: "text",
            metadata: ["ask": .object(fields.merging(["type": .string(ask.type)]) { $1 })]
        )
    }
}
