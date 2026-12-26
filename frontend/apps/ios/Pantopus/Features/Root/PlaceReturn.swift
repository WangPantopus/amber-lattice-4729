//
//  PlaceReturn.swift
//  Pantopus
//
//  Back goes where the person came from (Navigation & UX Simplification, 2026-12-21). The side menu's screens, "Order,
//  book & shop", Pay & Wallet and what a "Needs you" row opens all live in the Place stack. Opened from Today, Mail,
//  Pulse, Plans or Profile, Back from one returns to that tab instead of leaving the person on Place. Links and
//  notifications open as they did, and a tab picked on the bar is where Back stays.
//

import Foundation

/// The tab a screen in the Place stack was opened from.
struct PlaceReturn: Equatable {
    let tab: RootTab
    /// While `tab` is Messages, the tab Messages itself had been opened from.
    let messagesReturnTab: RootTab
    /// While `tab` is Messages, that the chat there was opened by a tap on another tab.
    var linkedChat: LinkedChat?
    /// How many screens the Place stack had under the one that opened; nil until it opens.
    var depth: Int?
}

/// A chat opened by a tap on another tab: "See the question" on Today.
enum LinkedChat: Equatable {
    /// Its link was tapped; the chat hasn't opened yet.
    case coming
    /// It is open: whose it is, and how many of that person's or room's are on Messages' stack with it.
    case open(InboxConversationDestination.Mode, copies: Int)
}

private extension [InboxRoute] {
    func copies(of chat: InboxConversationDestination.Mode) -> Int {
        count { $0.chat == chat }
    }
}

extension RootTabModel {
    /// A tab came on screen. A page's own Back that returned the person to another tab took this tab off the screen before
    /// UIKit had told its NavigationStack that the page is gone; it hears that now, in the tab's first layout, and writes its
    /// path one shorter. A page opened in that same moment was the one taken off: Pay & Wallet, or a card in a chat, opened
    /// only every second time (seen on 27.0). A thirtieth of a second later the stack is at rest.
    func comeToRest() {
        isComingToRest = true
        comingToRest?.cancel()
        comingToRest = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(30))
            guard !Task.isCancelled else { return }
            self?.isComingToRest = false
        }
    }

    /// The screen about to open in the Place stack is opened from the tab on screen: Back from it returns here.
    func comesBackHere() {
        guard selected != .place else { return }
        placeReturn = PlaceReturn(tab: selected, messagesReturnTab: messagesReturnTab, linkedChat: linkedChat)
    }

    /// The person picked a tab on the bar, or Place itself is what opens: that is where they are now.
    func forgetPlaceReturn() {
        placeReturn = nil
        chatReturn = nil
    }

    /// The return kept for a screen that hasn't opened yet.
    var comingPlaceReturn: PlaceReturn? {
        placeReturn?.depth == nil ? placeReturn : nil
    }

    /// A link tapped on this tab (a "Needs you" row): a screen it opens in the Place stack comes back here. One that
    /// opens nothing leaves nothing to come back from. `chatsToo`: Back from a chat it opens comes back here as well, not to
    /// the list of messages.
    func openLink(_ path: String, chatsToo: Bool = false) {
        let router = DeepLinkRouter.shared
        if router.canResolve(path: path) { comesBackHere() }
        if chatsToo, selected != .messages, let url = URL(string: DeepLinkRouter.normalizeIncoming(path)) {
            switch router.resolve(url: url) {
            case .conversation, .assistant: linkedChat = .coming
            default: break
            }
        }
        router.handle(path: path)
    }

    /// The chat a link asked for is open now, on this stack. Any other chat that opens is Messages' own.
    func linkedChatOpened(_ chat: InboxConversationDestination.Mode, on stack: [InboxRoute]) {
        if linkedChat == .coming { linkedChat = .open(chat, copies: stack.copies(of: chat)) }
    }

    /// Messages' stack went from `old` to `new`. A chat a link on another tab opened closes back to that tab, not to the list of
    /// messages, which the person never saw. Swapped for another chat or a new message, beside the list, it is over.
    func messagesStackChanged(from old: [InboxRoute], to new: [InboxRoute]) {
        guard case let .open(chat, copies) = linkedChat, new.copies(of: chat) < copies else { return }
        if new.count < old.count, old.starts(with: new) { leftLinkedChat() } else { linkedChat = nil }
    }

    private func leftLinkedChat() {
        linkedChat = nil
        if selected == .messages { closeMessages() }
    }

    /// The Place stack went from `old` to `new`. The first change after `comesBackHere()` is the screen opening; the
    /// one that takes that screen off again is Back, and the person is on the tab they came from. A flow that takes
    /// several screens down itself (a Home was added) stays in Place, where it meant to end.
    func placeStackChanged(from old: [HubRoute], to new: [HubRoute]) {
        chatCardStackChanged(in: .place, from: old, to: new)
        guard let back = placeReturn else { return }
        let kept = zip(old, new).prefix { $0 == $1 }.count
        if back.depth == nil, new.count > kept {
            placeReturn?.depth = kept
            return
        }
        // Without a depth, the screen asked for was already on top.
        let depth = back.depth ?? old.count - 1
        guard new.count <= depth else { return }
        placeReturn = nil
        guard selected == .place, new.count == depth, old.count == depth + 1 else { return }
        selected = back.tab
        if back.tab == .messages { restoreMessagesReturnTab(back.messagesReturnTab) }
        linkedChat = back.linkedChat
    }
}
