//
//  BookingChat.swift
//  Pantopus
//
//  Message on a booking: the conversation with whoever booked, over the
//  booking. A business's booking opens the business's own chat with them.
//

import SwiftUI

struct BookingChat: Identifiable, Hashable {
    /// The business's chat, written in as the business.
    struct AsBusiness: Hashable {
        let roomId: String
        let businessId: String
    }

    let guestId: String
    let name: String
    var asBusiness: AsBusiness?

    var id: String {
        guestId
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
                asBusinessUserId: chat.asBusiness?.businessId
            ),
            mode: .dm
        ) { dismiss() }
            .toolbar(.hidden, for: .navigationBar)
    }

    private var threadMode: ChatThreadMode {
        if let room = chat.asBusiness?.roomId { return .room(id: room) }
        return .person(otherUserId: chat.guestId)
    }

    private var viewerId: String {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return ""
    }
}
