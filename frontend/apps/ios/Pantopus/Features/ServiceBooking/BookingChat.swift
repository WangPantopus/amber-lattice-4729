//
//  BookingChat.swift
//  Pantopus
//
//  Message on a booking, over the booking: the business's own chat with whoever
//  booked, the customer's chat with the business, or one person's with another.
//

import SwiftUI

struct BookingChat: Identifiable, Hashable {
    let personId: String
    let name: String
    /// The room, where a business is in it.
    var roomId: String?
    /// The business its team member writes as.
    var asBusinessId: String?

    var id: String {
        personId
    }
}

struct BookingChatScreen: View {
    let chat: BookingChat

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ChatConversationView(
            viewModel: ChatConversationViewModel(
                mode: threadMode,
                counterparty: .person(
                    name: chat.name,
                    initials: ConfirmFormat.initials(from: chat.name),
                    locality: nil,
                    verified: false,
                    online: false
                ),
                currentUserId: viewerId,
                asBusinessUserId: chat.asBusinessId
            ),
            mode: .dm
        ) { dismiss() }
            .toolbar(.hidden, for: .navigationBar)
    }

    private var threadMode: ChatThreadMode {
        if let room = chat.roomId { return .room(id: room) }
        return .person(otherUserId: chat.personId)
    }

    private var viewerId: String {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return ""
    }
}
