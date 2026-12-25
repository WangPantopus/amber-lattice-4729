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
    /// How many chats Messages' stack had with it on top.
    case open(depth: Int)
}

extension RootTabModel {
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
    /// opens nothing leaves nothing to come back from.
    func openLink(_ path: String) {
        let router = DeepLinkRouter.shared
        if router.canResolve(path: path) { comesBackHere() }
        if selected != .messages, let url = URL(string: DeepLinkRouter.normalizeIncoming(path)) {
            switch router.resolve(url: url) {
            case .conversation, .assistant: linkedChat = .coming
            default: break
            }
        }
        router.handle(path: path)
    }

    /// The chats on Messages' stack went from `old` to `new`. A chat a link on another tab opened closes back to that tab, not
    /// to the list of messages, which the person never saw. Another chat picked beside the list is Messages' own.
    func messagesChatsChanged(from old: [InboxConversationDestination.Mode], to new: [InboxConversationDestination.Mode]) {
        guard old != new else { return }
        switch linkedChat {
        case .coming where new.count >= old.count: linkedChat = .open(depth: new.count)
        // It was on top already, so nothing opened: Back takes it off.
        case .coming: leftLinkedChat()
        case let .open(depth) where new.count < depth: leftLinkedChat()
        case let .open(depth) where new.count == depth && old.count == depth: linkedChat = nil
        default: break
        }
    }

    /// The chat a link asked for was open already, and nothing went on the stack: Back takes it off.
    func linkedChatIsOpen(depth: Int) {
        if linkedChat == .coming { linkedChat = .open(depth: depth) }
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
