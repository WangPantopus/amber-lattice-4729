//
//  SendInChat.swift
//  Pantopus
//
//  "Send in a chat", from a thing's own screen: pick a person or a group, hear
//  who couldn't open it, send, and land in the chat. Every screen opens it the
//  same way: a `ChatItemRef` in a `@State`, `.sendsInChat($ref)`, and a row in
//  its share menu (`SendInChatRow`) or a share button with both (`ThingShareMenu`).
//

import SwiftUI

extension View {
    /// Opens the picker for what `ref` holds.
    func sendsInChat(_ ref: Binding<ChatItemRef?>) -> some View {
        sheet(item: ref) { SendInChatSheet(ref: $0) }
    }
}

/// The row in a menu or dialog that opens it.
struct SendInChatRow: View {
    let ref: ChatItemRef
    @Binding var sending: ChatItemRef?

    var body: some View {
        Button("Send in a chat", systemImage: "paperplane") { sending = ref }
            .accessibilityIdentifier("sendInChat")
    }
}

/// A share button with both ways out: a chat here, or the thing's public link in another app when it has one.
struct ThingShareMenu<Label: View>: View {
    let ref: ChatItemRef
    /// Nil: it has no public link.
    let url: URL?
    var message = ""
    @ViewBuilder let label: () -> Label
    @State private var sending: ChatItemRef?

    var body: some View {
        Menu {
            SendInChatRow(ref: ref, sending: $sending)
            if let url {
                ShareLink(item: url, message: Text(message)) { SwiftUI.Label("Share link", systemImage: "square.and.arrow.up") }
            }
        } label: { label() }
            .sendsInChat($sending)
    }
}

struct SendInChatSheet: View {
    @State private var route: SendInChatRoute
    @State private var picker: NewMessageViewModel
    @Environment(\.dismiss) private var dismiss

    init(ref: ChatItemRef) {
        let route = SendInChatRoute(ref: ref)
        _route = State(initialValue: route)
        _picker = State(initialValue: NewMessageViewModel(includesGroups: true, onSelect: route.pick, onCancel: route.close))
    }

    var body: some View {
        Group {
            if let chat = route.chat {
                ChatConversationView(viewModel: chat, mode: .dm) { dismiss() }
                    .environment(\.closesChatSheet) { dismiss() }
            } else {
                NewMessageView(viewModel: picker, title: "Send in a chat") { InviteLinks.shareItems }
                    .safeAreaInset(edge: .bottom, spacing: Spacing.s0) { whatIsSent }
                    .disabled(route.isBusy)
            }
        }
        .readableColumn()
        .presentationSizingPageOnIPad()
        .alert(route.question?.title ?? "", isPresented: $route.asks, presenting: route.question) { question in
            if question.canSend {
                Button("Cancel", role: .cancel) {}
                Button(question.sendLabel) { Task { await route.send(to: question.to) } }
            } else {
                Button("OK", role: .cancel) {}
            }
        } message: { Text($0.message) }
        .task { await route.readCard() }
        .onChange(of: route.isClosing) { dismiss() }
        .accessibilityIdentifier("sendInChatSheet")
    }

    /// What is being sent stays in view while someone is picked.
    @ViewBuilder private var whatIsSent: some View {
        if let card = route.card {
            HStack(spacing: Spacing.s3) {
                ChatItemThumb(card: card)
                VStack(alignment: .leading, spacing: 2) {
                    Text(card.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.Color.appText)
                    Text(card.detail ?? card.label).font(.system(size: 12)).foregroundStyle(Theme.Color.appTextSecondary)
                }
                .lineLimit(1)
                Spacer(minLength: Spacing.s0)
                if route.isBusy { ProgressView().controlSize(.small) }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
            .accessibilityElement(children: .combine)
        }
    }
}

@Observable
@MainActor
final class SendInChatRoute {
    /// Asked before anything goes, or why it can't.
    struct Question {
        let to: NewMessageDestination
        let title: String
        let message: String
        var canSend = true
        var sendLabel = "Send"
    }

    let ref: ChatItemRef
    private(set) var card: ChatItemCardDTO?
    private(set) var question: Question?
    var asks = false
    private(set) var isBusy = false
    /// The chat it went to, in the picker's place.
    private(set) var chat: ChatConversationViewModel?
    private(set) var isClosing = false
    private let api = APIClient.shared

    init(ref: ChatItemRef) {
        self.ref = ref
    }

    func close() {
        isClosing = true
    }

    func readCard() async {
        guard card == nil else { return }
        card = try? await check(room: nil, people: []).card
    }

    private func check(room: String?, people: [String]) async throws -> ChatItemCheckResponse {
        try await api.request(ChatItemEndpoints.check(ref, roomId: room, userIds: people))
    }

    func pick(_ to: NewMessageDestination) {
        guard !isBusy else { return }
        isBusy = true
        Task {
            defer { isBusy = false }
            do {
                let answer = try await check(room: to.roomId, people: to.roomId == nil ? [to.userId] : [])
                card = answer.card
                ask(about(to, shut: answer.cannotSee.map(\.name)))
            } catch {
                refuse(to, error)
            }
        }
    }

    private func about(_ to: NewMessageDestination, shut: [String]) -> Question {
        let title = card?.title ?? "This"
        guard let first = shut.first else {
            return Question(to: to, title: "Send to \(to.displayName)?", message: title)
        }
        guard to.roomId != nil else {
            return Question(
                to: to,
                title: "\(first) can\u{2019}t open this",
                message: "It isn\u{2019}t shown to them, so it can\u{2019}t be sent.",
                canSend: false
            )
        }
        let who = shut.count == 1 ? first : "\(first) and \(shut.count - 1) more"
        return Question(
            to: to,
            title: "\(who) can\u{2019}t open this",
            message: "Everyone else in \(to.displayName) can. They\u{2019}ll only see that something was sent.",
            sendLabel: "Send anyway"
        )
    }

    private func refuse(_ to: NewMessageDestination, _ error: any Error) {
        let why = (error as? APIError)?.errorDescription ?? "Check your connection and try again."
        ask(Question(to: to, title: "It wasn\u{2019}t sent", message: why, canSend: false))
    }

    private func ask(_ question: Question) {
        self.question = question
        asks = true
    }

    func send(to picked: NewMessageDestination) async {
        guard !isBusy, let card, case let .signedIn(user) = AuthManager.shared.state else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            let room = if let roomId = picked.roomId { roomId } else {
                try await (api.request(ChatEndpoints.createDirectChat(otherUserId: picked.userId)) as CreateDirectChatResponse).roomId
            }
            let _: SendChatMessageResponse = try await api.request(ChatEndpoints.sendMessage(body: SendChatMessageBody(
                roomId: room,
                messageText: card.label,
                clientMessageId: ChatConversationViewModel.newClientMessageId(),
                metadata: ChatConversationViewModel.itemMetadata(card.ref)
            )))
        } catch {
            refuse(picked, error)
            return
        }
        let destination = InboxConversationDestination(
            mode: picked.roomId.map { .room(id: $0) } ?? .person(otherUserId: picked.userId),
            displayName: picked.displayName,
            initials: picked.initials,
            avatarURL: picked.avatarURL?.absoluteString,
            identityKind: picked.identity == .business ? "business" : nil,
            verified: picked.verified
        )
        chat = ChatConversationViewModel(
            mode: destination.threadMode,
            counterparty: destination.counterparty,
            counterpartyAvatarURL: picked.avatarURL,
            currentUserId: user.id
        )
    }
}
