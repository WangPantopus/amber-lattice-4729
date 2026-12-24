//
//  ChatReturn.swift
//  Pantopus
//
//  Back from a plan opened in a chat, by its card or its link, returns to that chat (founder, 2026-12-24). The plan
//  opens in the Plans tab, with the chat kept as it was in its own; a chat on the Plans tab's own stack gets the plan
//  on top of it. In Business Mode the business's tabs stay, as they do under a chat. A Moment plays over the chat
//  (`ChatOpenings`). Plans opened from anywhere else go where they went, and a tab picked on the bar is where Back
//  stays.
//

import Foundation

/// The chat a plan was opened from, while the plan shows.
struct ChatReturn: Equatable {
    /// The tab the chat is in.
    let tab: RootTab
    /// While `tab` is Messages, the tab Messages itself had been opened from.
    let messagesReturnTab: RootTab
    /// The chat was in a sheet, which closed for the plan: this room opens again.
    let sheetRoomId: String?
    /// The plan has opened. Another one after it, from a link or a notification, isn't the chat's.
    var isOpen = false

    /// The tab under the chat.
    var underneath: RootTab {
        tab == .messages ? messagesReturnTab : tab
    }
}

extension RootTabModel {
    /// A card or a link tapped in a chat, by its web path. `sheetRoomId`: the chat's room, where it was in a sheet.
    func openFromChat(_ path: String, sheetRoomId: String?) {
        let router = DeepLinkRouter.shared
        let isPlan = URL(string: DeepLinkRouter.normalizeIncoming(path)).map { router.resolve(url: $0).isPlan } ?? false
        planOpensOverChat = isPlan && selected == .plans && sheetRoomId == nil
        if isPlan, !planOpensOverChat {
            chatReturn = ChatReturn(tab: selected, messagesReturnTab: messagesReturnTab, sheetRoomId: sheetRoomId)
        }
        router.handle(path: path)
    }

    /// Plans is opening a screen a link asked for. True when it goes on top of the chat it was tapped in, on this stack.
    func takesPlanOverChat() -> Bool {
        if planOpensOverChat {
            planOpensOverChat = false
            return true
        }
        if chatReturn?.isOpen == true { chatReturn = nil } else { chatReturn?.isOpen = true }
        return false
    }

    /// The Plans stack went back to its first screen: the person is in the chat again when the plan came from one.
    func leftPlans() {
        guard let back = chatReturn, selected == .plans else { return }
        chatReturn = nil
        if let room = back.sheetRoomId {
            DeepLinkRouter.shared.handle(path: "/chat/\(room)")
        } else {
            selected = back.tab
            if back.tab == .messages { restoreMessagesReturnTab(back.messagesReturnTab) }
        }
    }
}
