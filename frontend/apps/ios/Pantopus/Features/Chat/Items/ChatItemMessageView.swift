//
//  ChatItemMessageView.swift
//  Pantopus
//
//  A card in a conversation, with its answers.
//

import SwiftUI

/// What a card needs from the conversation it is in.
struct ChatItemHandlers {
    /// Opens a web path in the app.
    var open: @MainActor (String) -> Void = { DeepLinkRouter.shared.handle(path: $0) }
    /// Where the person is, with a readable place name; nil when it couldn't be read.
    var place: @MainActor () async -> [String: JSONValue]? = { nil }
    /// A business's own quote form, for the customer in this chat.
    var sendQuote: (@MainActor () -> Void)?
    var roomId: String?
}

extension EnvironmentValues {
    @Entry var chatItems = ChatItemHandlers()
    /// Set by a sheet a chat is open in: a card's own screen opens in a tab, so the sheet goes first.
    @Entry var closesChatSheet: (@MainActor () -> Void)?
}

struct ChatItemMessageView: View {
    let item: ChatItemBubble
    let side: ChatMessageSide

    @State private var asking: ChatItemActionDTO?
    @State private var busy: String?
    @State private var problem: String?
    /// The button whose answer got lost: once the card has it no more, it went through, and nothing red stays.
    @State private var lost: String?
    /// Asked first, with the server's words.
    @State private var confirming: ChatItemActionDTO?
    @State private var confirmingSince = Date.distantPast
    /// Another button may stand where the last one was: a second tap meant for that one does nothing.
    @State private var changedAt = Date.distantPast
    @Environment(\.chatItems) private var handlers

    private var store: ChatItemStore {
        .shared
    }

    var body: some View {
        let card = store.card(for: item)
        Group {
            if let card {
                ChatItemCardView(
                    card: card,
                    isOutgoing: side == .outgoing,
                    busy: busy,
                    problem: asking == nil ? problem : nil,
                    onOpen: handlers.open,
                    onAction: item.messageId.hasPrefix("client_") ? nil : press
                )
            } else {
                // Being read; or it can't be now, and the message's own words say what it is.
                Text(store.hasNone(item) ? item.words : item.words.components(separatedBy: ": http").first ?? item.words)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(Spacing.s3)
                    .frame(maxWidth: ChatItemCardView.width, alignment: .leading)
                    .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            }
        }
        .task(id: item.messageId) { await store.watch(item) }
        .onChange(of: card?.actions.map(\.id)) { _, now in
            guard let lost, now?.contains(lost) != true else { return }
            self.lost = nil
            problem = nil
        }
        .alert(
            confirming?.confirm?.title ?? "",
            isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
            presenting: confirming
        ) { action in
            Button(action.confirm?.yes ?? action.label) {
                // The second of two quick taps on the card's button says nothing in the person's name.
                if !TableMoves.isTooSoon(after: confirmingSince) { send(action) }
            }
            Button(action.confirm?.no ?? "Not now", role: .cancel) {}
        } message: { action in
            if let line = action.confirm?.body { Text(line) }
        }
        .sheet(item: $asking) { action in
            ChatItemAnswerSheet(
                action: action,
                roomId: handlers.roomId,
                startsAt: card?.startsAt.flatMap(ChatItemTime.date),
                isSending: busy != nil,
                problem: problem
            ) { input in
                Task { await answer(action, input: input) }
            }
        }
    }

    private func press(_ action: ChatItemActionDTO) {
        guard Date().timeIntervalSince(changedAt) > 0.5 else { return }
        if action.confirm == nil {
            send(action)
        } else {
            confirmingSince = Date()
            confirming = action
        }
    }

    private func send(_ action: ChatItemActionDTO) {
        problem = nil
        lost = nil
        switch action.needs {
        case "location":
            busy = action.id
            Task {
                if let place = await handlers.place() {
                    await answer(action, input: place)
                } else {
                    busy = nil
                    problem = "Allow your location for Pantopus in Settings, then try again."
                }
            }
        case "quote":
            if let sendQuote = handlers.sendQuote { sendQuote() }
        case .some:
            asking = action
        case nil:
            Task { await answer(action) }
        }
    }

    private func answer(_ action: ChatItemActionDTO, input: [String: JSONValue] = [:]) async {
        busy = action.id
        problem = nil
        lost = nil
        defer {
            busy = nil
            changedAt = Date()
        }
        do {
            try await store.act(action, on: item, input: input)
            asking = nil
        } catch {
            // What the card says now decides: "This request has closed.", in place of buttons that can't work, or that the
            // answer is in and only its receipt got lost.
            let isRead = await store.readAgain(item)
            let isNo = (error as? APIError)?.isPlainNo == true
            if !isNo, isRead, store.card(for: item)?.actions.contains(where: { $0.id == action.id }) != true {
                asking = nil
                return
            }
            lost = isNo ? nil : action.id
            problem = !isNo && isRead
                ? TableWords.didNotSend
                : (error as? APIError)?.errorDescription ?? "That didn\u{2019}t work. Please try again."
        }
    }
}

/// The one thing an answer needs: which home, which business, or another time.
struct ChatItemAnswerSheet: View {
    let action: ChatItemActionDTO
    let roomId: String?
    let startsAt: Date?
    let isSending: Bool
    let problem: String?
    let onAnswer: @MainActor ([String: JSONValue]) -> Void

    @State private var time = ChatItemTime.firstGuess
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: Spacing.s0) {
                switch action.needs {
                case "home":
                    ChatItemHomeList { onAnswer(["id": .string($0.id)]) }
                case "business":
                    ChatItemSearchList(
                        roomId: roomId,
                        kind: "business",
                        pickLabel: "Recommend",
                        prompt: "Search businesses",
                        emptyText: "Type a business\u{2019}s name."
                    ) { onAnswer(["id": .string($0.id)]) }
                default:
                    ChatItemTimeForm(time: $time, label: "When works for you?", submitLabel: "Suggest this time", isSending: isSending) {
                        onAnswer(["starts_at": .string(ChatItemTime.string(time)), "time_zone": .string(TimeZone.current.identifier)])
                    }
                }
                if let problem {
                    Text(problem)
                        .font(.footnote)
                        .foregroundStyle(Theme.Color.error)
                        .padding(Spacing.s4)
                }
            }
            .readableColumn()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
            .closesOnEscape("Cancel") { dismiss() }
            .disabled(isSending)
        }
        .onAppear { if let startsAt { time = startsAt } }
        .presentationSizingPageOnIPad()
    }

    private var title: String {
        switch action.needs {
        case "home": "Which address?"
        case "business": "Recommend a business"
        default: "Change the time"
        }
    }
}
