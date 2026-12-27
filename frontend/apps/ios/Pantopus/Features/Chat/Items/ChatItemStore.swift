//
//  ChatItemStore.swift
//  Pantopus
//
//  The cards of the messages on screen. A message brings its card with it; one
//  that came in live, or is still being sent, doesn't. Those are asked for here,
//  a page at a time, and every card on screen is read again once a minute and
//  when the person comes back, so a plan that filled up or a price that changed
//  shows.
//

import Foundation

@Observable
@MainActor
final class ChatItemStore {
    static let shared = ChatItemStore()

    private struct Entry {
        /// The card the message carried when this one was read: a message read again since brings a newer one.
        let base: ChatItemCardDTO?
        let card: ChatItemCardDTO?
    }

    private var entries: [String: Entry] = [:]
    /// What was picked to send, for the bubble that is still on its way.
    private var picked: [ChatItemRef: ChatItemCardDTO] = [:]
    @ObservationIgnored private var bases: [String: ChatItemCardDTO] = [:]
    @ObservationIgnored private var shown: [String: Int] = [:]
    @ObservationIgnored private var wanted: Set<String> = []
    @ObservationIgnored private var asking: Task<Void, Never>?
    @ObservationIgnored private var refreshing: Task<Void, Never>?
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// The card to draw for a message: the newest of what it carried and what was read here.
    func card(for item: ChatItemBubble) -> ChatItemCardDTO? {
        if let entry = entries[item.messageId], item.card == nil || entry.base == item.card { return entry.card }
        return item.card ?? item.ref.flatMap { picked[$0] }
    }

    /// Read here, and it has none to show: the message's own words stand in.
    func hasNone(_ item: ChatItemBubble) -> Bool {
        item.card == nil && entries[item.messageId].map { $0.card == nil } == true
    }

    func remember(_ card: ChatItemCardDTO) {
        picked[card.ref] = card
    }

    /// Runs while a card is on screen.
    func watch(_ item: ChatItemBubble) async {
        let id = item.messageId
        guard !id.hasPrefix("client_") else { return }
        shown[id, default: 0] += 1
        bases[id] = item.card
        if item.card == nil, entries[id]?.card == nil { ask(id) }
        startRefreshing()
        defer {
            shown[id, default: 1] -= 1
            if shown[id] == 0 { shown[id] = nil }
            if shown.isEmpty {
                refreshing?.cancel()
                refreshing = nil
            }
        }
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(3600))
        }
    }

    /// The message changed (a request was answered): its card, which the live copy doesn't bring, is read now.
    func messageChanged(_ message: ChatMessageDTO) {
        bases[message.id] = message.item
        ask(message.id)
    }

    /// The person came back to the app: what is on screen may have changed.
    func refreshShown() {
        guard !shown.isEmpty else { return }
        let ids = Array(shown.keys)
        Task { await read(ids) }
    }

    func act(_ action: ChatItemActionDTO, on item: ChatItemBubble, input: [String: JSONValue] = [:]) async throws {
        let response: ChatItemActResponse = try await api.request(
            ChatItemEndpoints.act(messageId: item.messageId, action: action.id, input: input)
        )
        entries[item.messageId] = Entry(base: item.card, card: response.card)
    }

    /// An answer didn't go through, or got lost: the request may have closed, or been answered on another device. False when
    /// it can't be read.
    func readAgain(_ item: ChatItemBubble) async -> Bool {
        bases[item.messageId] = item.card
        return await read([item.messageId])
    }

    /// Sign-out: the cards go with the account's chats.
    func clear() {
        entries.removeAll()
        picked.removeAll()
        bases.removeAll()
        wanted.removeAll()
        refreshing?.cancel()
        refreshing = nil
    }

    private func ask(_ id: String) {
        wanted.insert(id)
        guard asking == nil else { return }
        asking = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(60))
            guard let self else { return }
            let ids = Array(wanted)
            wanted.removeAll()
            asking = nil
            await read(ids)
        }
    }

    private func startRefreshing() {
        guard refreshing == nil else { return }
        refreshing = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                guard !Task.isCancelled, let self else { return }
                await read(Array(shown.keys))
            }
        }
    }

    @discardableResult
    private func read(_ ids: [String]) async -> Bool {
        var isRead = true
        for start in stride(from: 0, to: ids.count, by: 100) {
            let page = Array(ids[start..<min(start + 100, ids.count)])
            // Offline or busy: what is on screen stays, and the next look asks again.
            guard let response: ChatItemCardsResponse = try? await api.request(ChatItemEndpoints.cards(messageIds: page)) else {
                isRead = false
                continue
            }
            for id in page {
                entries[id] = Entry(base: bases[id], card: response.cards[id])
            }
        }
        return isRead
    }
}
