//
//  ShareInChatFlow.swift
//  Pantopus
//
//  "Send in a chat": something handed to a chat from outside it. Today's sky
//  (`SkySharePantopus`) and a photo, video, link or words shared from another
//  app (`ShareInCoordinator`) both open the New Message picker, with recent
//  group chats too; the chat picked opens with the pictures in its composer
//  and the words in its text box. A chat already named (a person or group the
//  share sheet suggested) skips the picker.
//
//  On an iPad and the open iPhone Duo, where both fit, the picker stays on the
//  left and the picked chat opens beside it; until one is picked, what is being
//  sent stands there (`ShareInSending`). Where only the picker fits, it is on
//  one line under it.
//

import SwiftUI

struct ShareInChatFlow: View {
    let onClose: @MainActor () -> Void

    @State private var route: ShareInChatRoute
    @State private var picker: NewMessageViewModel

    /// `firstFrames`: shared videos' first frames, by attachment; `roomId`: the chat to open at once, without the picker.
    init(
        attachments: [ChatQueuedAttachment],
        firstFrames: [String: UIImage] = [:],
        text: String = "",
        roomId: String? = nil,
        onClose: @escaping @MainActor () -> Void
    ) {
        self.onClose = onClose
        let route = ShareInChatRoute(attachments: attachments, firstFrames: firstFrames, text: text, roomId: roomId)
        _route = State(initialValue: route)
        // Not left as a draft in the chat open beside the picker.
        let cancel: @MainActor () -> Void = {
            route.closeBeside()
            onClose()
        }
        _picker = State(initialValue: NewMessageViewModel(includesGroups: true, onSelect: route.open, onCancel: cancel))
    }

    var body: some View {
        Group {
            if let chat = route.chat {
                ChatConversationView(viewModel: chat, mode: .dm, onBack: onClose)
            } else if route.opensNamedChat {
                // The suggested chat's name is being read; it opens in a moment.
                Theme.Color.appBg.ignoresSafeArea()
            } else if WideLayout.mayBeBigScreen {
                ShareInPickerBesideChat(route: route, note: listsPeople ? "Pick who to send it to." : nil) { people }
            } else {
                people
            }
        }
        .task { await route.openNamedChat() }
        // Esc is the picker's Cancel, until a chat is open.
        .closesOnEscape("Cancel", enabled: route.picksChat, perform: onClose)
    }

    private var people: some View {
        NewMessageView(viewModel: picker, title: "Send in a chat", cancelTitle: route.isDone ? "Done" : "Cancel") {
            // Shared from its own button on an iPad.
            InviteLinks.shareItems
        }
    }

    private var listsPeople: Bool {
        switch picker.state {
        case .loading, .loaded: true
        case .empty, .searchFailed, .error: false
        }
    }
}

/// A picker with the chat picked in it beside it, what was shared waiting in the chat's composer; what is being sent
/// until one is picked. Where only one of them fits, the picker, and what is being sent on one line under it.
struct ShareInPickerBesideChat<Picker: View>: View {
    @Bindable var route: ShareInChatRoute
    /// Under what is being sent, until something is picked; nil while there is nothing to pick.
    let note: String?
    @ViewBuilder let picker: () -> Picker
    /// A name is being typed: the line under the picker leaves the room over the keyboard to who is found.
    @State private var keyboardIsUp = false

    var body: some View {
        ListBesideDetail(opened: $route.besideId) { beside in
            picker()
                // The person or group whose chat is open beside them.
                .environment(\.selectedConversationRowId, route.besideRow)
                .safeAreaInset(edge: .bottom, spacing: Spacing.s0) {
                    if !beside, WideLayout.isBigScreen, !keyboardIsUp {
                        ShareInSendingRow(attachments: route.attachments, text: route.text, firstFrames: route.firstFrames)
                    }
                }
                .onChange(of: beside, initial: true) { route.opensBeside = beside }
                .background { ShareInWaitingWatch(route: route) }
        } detail: { _ in
            if let chat = route.besideChat {
                // Somebody blocked there: the picker is still here for another.
                ChatConversationView(viewModel: chat, mode: .dm) { route.besideId = nil }
                    .environment(\.chatConversationShowsBack, false)
                    .readableColumn()
            }
        } placeholder: {
            ShareInSending(attachments: route.attachments, text: route.text, firstFrames: route.firstFrames, note: note)
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            keyboardIsUp = true
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            keyboardIsUp = false
        }
    }
}

/// Sees what was shared leave the composer beside the picker. A view of its own, so a word typed there doesn't lay the
/// picker out again.
private struct ShareInWaitingWatch: View {
    let route: ShareInChatRoute

    var body: some View {
        Color.clear
            .onChange(of: route.waiting) { before, now in route.waitingChanged(from: before, to: now) }
    }
}

/// The chat "Send in a chat" opened, made once when it's picked.
@Observable
@MainActor
final class ShareInChatRoute {
    /// The chat that took the picker's place.
    private(set) var chat: ChatConversationViewModel?
    /// The chat open beside the picker on a big screen, and whose it is.
    private(set) var besideChat: ChatConversationViewModel?
    private var besideWho: InboxConversationDestination.Mode?
    /// Whether a chat fits beside the picker now: the next one picked opens there.
    var opensBeside = false
    /// A chat was named and is being opened; false again if it can't be, and the picker shows.
    private(set) var opensNamedChat: Bool
    let attachments: [ChatQueuedAttachment]
    /// Shared videos' first frames, by attachment.
    let firstFrames: [String: UIImage]
    let text: String
    private let roomId: String?
    /// What was shared has gone from the chat beside the picker, sent or taken out there: the way out says Done.
    private(set) var isDone = false

    init(attachments: [ChatQueuedAttachment], firstFrames: [String: UIImage], text: String, roomId: String?) {
        self.attachments = attachments
        self.firstFrames = firstFrames
        self.text = text
        self.roomId = roomId
        opensNamedChat = roomId != nil
    }

    /// The picker shows and nothing is picked yet.
    var picksChat: Bool {
        chat == nil && besideChat == nil && !opensNamedChat
    }

    /// The chat beside the picker, and whether anything still waits in its composer.
    struct Waiting: Equatable {
        let who: InboxConversationDestination.Mode?
        let holds: Bool
    }

    var waiting: Waiting {
        let holds = besideChat.map { !$0.queuedAttachments.isEmpty || !$0.composerText.isEmpty } ?? false
        return Waiting(who: besideWho, holds: holds)
    }

    func waitingChanged(from before: Waiting, to now: Waiting) {
        if before.holds, !now.holds, before.who == now.who { isDone = true }
    }

    /// The picker's row of that chat.
    var besideRow: String? {
        switch besideWho {
        case let .person(userId): userId
        case let .room(id): id
        case .ai, nil: nil
        }
    }

    /// Whose chat is open beside the picker; nil closes it.
    var besideId: InboxConversationDestination.Mode? {
        get { besideWho }
        set { if newValue == nil { closeBeside() } }
    }

    /// The person or group chat picked, with what was shared waiting in its composer.
    func open(_ picked: NewMessageDestination) {
        open(InboxConversationDestination(
            mode: picked.roomId.map { .room(id: $0) } ?? .person(otherUserId: picked.userId),
            displayName: picked.displayName,
            initials: picked.initials,
            avatarURL: picked.avatarURL?.absoluteString,
            identityKind: picked.identity == .business ? "business" : nil,
            verified: picked.verified
        ), beside: opensBeside)
    }

    /// The chat the share sheet's suggestion stood for, opened as a link to it opens.
    func openNamedChat() async {
        guard opensNamedChat, chat == nil, let roomId, case .signedIn = AuthManager.shared.state else { return }
        await open(roomId: roomId, beside: false)
        opensNamedChat = false
    }

    /// A room's chat, beside the picker or in its place.
    func open(roomId: String, beside: Bool) async {
        guard case let .signedIn(user) = AuthManager.shared.state else { return }
        await open(InboxTabRoot.linkedConversation(roomId: roomId, viewerId: user.id), beside: beside)
    }

    private func open(_ destination: InboxConversationDestination, beside: Bool) {
        guard chat == nil, besideWho != destination.mode, case let .signedIn(user) = AuthManager.shared.state else { return }
        let picked = ChatConversationViewModel(
            mode: destination.threadMode,
            counterparty: destination.counterparty,
            counterpartyAvatarURL: destination.avatarURL.flatMap(URL.init(string:)),
            currentUserId: user.id,
            initialComposerText: text,
            sharedAttachments: attachments
        )
        if beside {
            closeBeside()
            besideChat = picked
            besideWho = destination.mode
        } else {
            chat = picked
        }
    }

    /// The chat beside the picker gives way to the next one picked, to the picker, or to where the share came from. What
    /// was shared goes along, so it isn't left as a draft in every chat looked at; words changed or added there stay in
    /// that chat.
    func closeBeside() {
        if let besideChat {
            attachments.forEach { besideChat.removeQueuedAttachment(id: $0.id) }
            if !text.isEmpty, besideChat.composerText == text { besideChat.composerText = "" }
        }
        besideChat = nil
        besideWho = nil
    }
}
