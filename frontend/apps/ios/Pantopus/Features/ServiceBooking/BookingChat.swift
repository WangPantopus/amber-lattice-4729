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
    /// Put in an empty message box, unsent: what the chat was opened about ("About order P-105: ").
    var firstWords = ""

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
                counterparty: counterparty,
                currentUserId: viewerId,
                initialComposerText: chat.firstWords,
                asBusinessUserId: chat.asBusinessId
            ),
            mode: .dm
        ) { dismiss() }
            .toolbar(.hidden, for: .navigationBar)
            // Pushed or a full-screen cover, never beside a list itself: it keeps its Back when the order it is opened from
            // is open beside My orders and has none.
            .environment(\.isOpenedBesideList, false)
    }

    /// A business goes by its whole name, as from the list of chats; a person by their first.
    private var counterparty: ChatCounterparty {
        if chat.roomId != nil, chat.asBusinessId == nil { return .group(name: chat.name, memberCount: nil) }
        return .person(
            name: chat.name,
            initials: ConfirmFormat.initials(from: chat.name),
            locality: nil,
            verified: false,
            online: false
        )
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
