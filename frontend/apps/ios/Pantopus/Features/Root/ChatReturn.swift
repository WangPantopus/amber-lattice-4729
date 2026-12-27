//
//  ChatReturn.swift
//  Pantopus
//
//  Back from what a card or a link in a chat opened returns to that chat (founder, 2026-12-24): a plan in Plans, a post
//  in Pulse, an Around you story in Today, and a business, a person, a Support Train, an order, a booking, a home or a
//  task in the Place stack. The chat is kept as it was in its own tab; a chat on that same tab's stack gets the screen on
//  top of it. In Business Mode the business's tabs stay, as they do under a chat. A Moment plays over the chat
//  (`ChatOpenings`). Opened from anywhere else, these go where they went, and a tab picked on the bar is where Back stays.
//

import Foundation

/// The chat a screen was opened from, while that screen shows.
struct ChatReturn: Equatable {
    /// The tab the screen opens in.
    var opensIn: RootTab
    /// The tab the chat is in.
    let tab: RootTab
    /// While `tab` is Messages, the tab Messages itself had been opened from.
    let messagesReturnTab: RootTab
    /// The chat was in a sheet, which closed for the screen: this room opens again.
    let sheetRoomId: String?
    /// The chat itself was opened by a tap on another tab: Back from it still returns there.
    var linkedChat: LinkedChat?
    /// How many screens that tab's stack had under the one that opened; nil until it opens.
    var depth: Int?
    /// The card opened a form over that tab, not a screen in it.
    var opensForm = false

    /// The tab under the chat.
    var underneath: RootTab {
        tab == .messages ? messagesReturnTab : tab
    }
}

extension RootTabModel {
    /// A card or a link tapped in a chat, by its web path. `sheetRoomId`: the chat's room, where it was in a sheet.
    func openFromChat(_ path: String, sheetRoomId: String?) {
        let router = DeepLinkRouter.shared
        let destination = URL(string: DeepLinkRouter.normalizeIncoming(path)).map { router.resolve(url: $0) }
        if case let .planNew(agreed)? = destination, agreed != nil {
            // "Make it a plan": the form comes over Plans, and closed it is back in the chat. A chat on Plans' own stack
            // is under the form anyway.
            cardOpensOnTop = nil
            if selected != .plans || sheetRoomId != nil { comesBackToChat(from: .plans, sheetRoomId: sheetRoomId) }
        } else if let opensIn = destination.flatMap(\.tabFromChat) {
            cardOpensOnTop = opensIn == selected && sheetRoomId == nil ? opensIn : nil
            if cardOpensOnTop == nil { comesBackToChat(from: opensIn, sheetRoomId: sheetRoomId) }
        }
        router.handleFromChat(path: path)
    }

    private func comesBackToChat(from opensIn: RootTab, sheetRoomId: String?) {
        chatReturn = ChatReturn(
            opensIn: opensIn,
            tab: selected,
            messagesReturnTab: messagesReturnTab,
            sheetRoomId: sheetRoomId,
            linkedChat: linkedChat
        )
    }

    /// Whether the screen `tab` is opening goes on top of the chat it was tapped in, on this stack. Answers once.
    func takesOnTop(in tab: RootTab) -> Bool {
        defer { cardOpensOnTop = nil }
        return cardOpensOnTop == tab
    }

    /// A post tapped in a chat is an Around you story, which opens in Today. `onTop`: the chat is on the Pulse stack.
    func chatPostIsStory(onTop: Bool) {
        if onTop { comesBackToChat(from: .today, sheetRoomId: nil) } else { chatReturn?.opensIn = .today }
    }

    /// Today is opening a story: true for a chat's. Any other takes that one's place, and Back is Today's again.
    func opensChatStory() -> Bool {
        guard chatReturn?.opensIn == .today else { return false }
        guard chatReturn?.depth == nil else {
            chatReturn = nil
            return false
        }
        chatReturn?.depth = 0
        return true
    }

    /// `tab`'s stack went from `old` to `new`. The first change after a card's tap is its screen opening; once that screen
    /// is off again, the person is back in the chat. Another screen in its place isn't the chat's.
    func chatCardStackChanged<Route: Equatable>(in tab: RootTab, from old: [Route], to new: [Route]) {
        guard let back = chatReturn, back.opensIn == tab else { return }
        let kept = zip(old, new).prefix { $0 == $1 }.count
        if back.depth == nil, new.count > kept {
            chatReturn?.depth = kept
        } else if new.count <= back.depth ?? old.count - 1 {
            // Without a depth, the screen asked for was already on top.
            leftChatCard(in: tab)
        } else if let depth = back.depth, kept <= depth, old.count > depth {
            chatReturn = nil
        }
    }

    /// The form a chat's card opened over `tab` was closed, with nothing made of it.
    func leftChatForm(in tab: RootTab) {
        if chatReturn?.opensForm == true, chatReturn?.depth == nil { leftChatCard(in: tab) }
    }

    /// Back from the screen a chat's card opened in `tab`.
    func leftChatCard(in tab: RootTab) {
        guard let back = chatReturn, back.opensIn == tab, selected == tab else { return }
        chatReturn = nil
        if let room = back.sheetRoomId {
            DeepLinkRouter.shared.handle(path: "/chat/\(room)")
        } else {
            selected = back.tab
            if back.tab == .messages { restoreMessagesReturnTab(back.messagesReturnTab) }
            linkedChat = back.linkedChat
        }
    }
}

extension DeepLinkRouter.Destination {
    /// The tab a card's screen opens in; nil for one that opens over the tabs, and for what a chat has no card of.
    var tabFromChat: RootTab? {
        guard isAvailableAtLaunch else { return nil }
        return switch self {
        case .plan: .plans
        case .post: RootTab.pulseHome
        case .todayStory: .today
        case let .gig(id): id == "new" ? nil : .place
        case .listing, .businessProfile, .businessPage, .user, .beaconProfile, .supportTrain, .order, .myOrders, .businessOrders,
             .crewDayInvitation, .crewDayVisit, .crewDays, .crewDayAsk, .bookingDetail, .myBookings, .myPackages, .homeDetail,
             .homeDashboard: .place
        default: nil
        }
    }
}
