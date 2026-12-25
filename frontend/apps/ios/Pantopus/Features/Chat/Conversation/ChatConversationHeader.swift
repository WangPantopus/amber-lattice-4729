//
//  ChatConversationHeader.swift
//  Pantopus
//
//  The conversation's top bar. Its buttons are in `trailingActions`.
//

import SwiftUI

struct ChatConversationHeader: View {
    /// A Nearby Plan's chat counts "people" (board A4).
    @Environment(\.chatPlanContext) private var planContext
    /// Beside the chat list on a wide screen the list is the way back, so Back stays out.
    @Environment(\.chatConversationShowsBack) private var isTheWayBack
    /// A panel beside a screen came from the window's edge and has nowhere to go back to: it closes with an X at its
    /// end, as the details beside a conversation do.
    @Environment(\.isInPanel) private var isInPanel
    let mode: ChatConversationMode
    let counterparty: ChatCounterparty
    /// The other person's photo in a person DM.
    var avatarURL: URL?
    let creatorContext: ChatCreatorThreadContext
    let onBack: @MainActor () -> Void
    /// Opens the conversation-details drawer (topics + safety actions).
    var onOpenDetails: @MainActor () -> Void = {}
    /// The assistant's "New chat" (AI thread only).
    var onNewAIChat: @MainActor () -> Void = {}
    /// The assistant's More menu: "Delete conversation" (AI thread only).
    var onDeleteAIChat: @MainActor () -> Void = {}
    /// True while that delete runs.
    var isDeletingAIChat = false
    /// Opens the other person's profile from their avatar and name (person DMs only).
    var onOpenProfile: (@MainActor () -> Void)?
    /// The other person of a person DM: their avatar wears the Moments ring while they have Moments to watch.
    var momentsUserId: String?
    /// The other person of a person DM, for the phone button; it shows only where the server lets the two call each other.
    var callUserId: String?
    /// A group chat people started: its second line ("12 people"), and its page, opened from the mark and the name.
    var groupLine: String?
    var onOpenGroup: (@MainActor () -> Void)?
    @State private var callable: CallPersonDTO?

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            if showsBack {
                Button(action: onBack) {
                    Icon(.chevronLeft, size: 20, color: Theme.Color.appText)
                        .frame(width: 32, height: 32)
                        .hitArea(horizontal: 6, vertical: 6)
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("Back")
            }
            identity
            Spacer(minLength: Spacing.s0)
            trailingActions
            if isInPanel {
                Button(action: onBack) {
                    Icon(.x, size: 18, color: Theme.Color.appTextStrong)
                        .frame(width: 34, height: 34)
                        .hitArea(horizontal: 5, vertical: 5)
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .accessibilityLabel("Close")
                .accessibilityIdentifier("chatPanelClose")
            }
        }
        .padding(.leading, showsBack ? 10 : Spacing.s4)
        .padding(.trailing, 10)
        .padding(.vertical, 6)
        .frame(height: mode == .creatorThread ? 64 : 56)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).startsAtPanelEdge()
        }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the actions in its top-right.
        .topBarSpansWindow()
        .accessibilityIdentifier("chatConversationHeader")
        .task(id: callUserId) {
            callable = nil
            if let callUserId { callable = await CallAvailability.person(userId: callUserId) }
        }
    }

    private var showsBack: Bool {
        isTheWayBack && !isInPanel
    }

    /// Avatar, name and presence; a button to the profile when there is one.
    @ViewBuilder private var identity: some View {
        if let onOpenProfile {
            Button(action: onOpenProfile) { identityContent }
                .buttonStyle(.plain)
                .pointerHighlightsWords()
                .accessibilityHint("Opens their profile")
        } else if let onOpenGroup {
            Button(action: onOpenGroup) { identityContent.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .pointerHighlightsWords()
                .opensPanelHere()
                .accessibilityHint("Opens the group's page")
                .accessibilityIdentifier("chatGroupOpen")
        } else {
            identityContent
        }
    }

    private var identityContent: some View {
        HStack(alignment: .center, spacing: 10) {
            avatar
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    // A15 `.chat-id .name` — 14pt / 700.
                    Text(counterparty.displayName)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                        .titlesPanel()
                    if mode == .aiAssistant { aiBadge }
                    if mode == .fanThread { personaPill }
                    if mode == .creatorThread {
                        CreatorTierChip(
                            name: creatorContext.fanTierName,
                            rank: creatorContext.fanTierRank
                        )
                    }
                }
                if let presence {
                    HStack(spacing: 5) {
                        if presenceOnline {
                            Circle().fill(Theme.Color.successSolid).frame(width: 6, height: 6)
                        }
                        if mode == .aiAssistant, WideLayout.isBigScreen {
                            // Beside its screen the thread is as narrow as a phone's: whole words, not a cut line.
                            ViewThatFits(in: .horizontal) {
                                presenceLine(presence)
                                presenceLine("Replies in seconds")
                            }
                        } else {
                            presenceLine(presence)
                        }
                        if onOpenGroup != nil {
                            Icon(.chevronRight, size: 10, strokeWidth: 2.5, color: Theme.Color.appTextSecondary)
                        }
                    }
                }
            }
        }
    }

    /// A15 `.chat-id .sub` — 11pt regular.
    private func presenceLine(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 11))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .lineLimit(1)
    }

    @ViewBuilder private var avatar: some View {
        if mode == .aiAssistant {
            ChatAIAvatar(size: 36)
        } else if mode == .fanThread {
            ChatFanPersonaAvatar(initials: fanInitials, size: 36)
        } else if mode == .creatorThread {
            switch counterparty {
            case let .person(_, initials, _, verified, online):
                ChatPersonAvatar(
                    initials: initials,
                    verified: verified,
                    online: online,
                    size: 36,
                    ringColor: creatorTierColor(rank: creatorContext.fanTierRank),
                    imageURL: avatarURL
                )
            case let .group(name, _):
                ChatPersonAvatar(
                    initials: groupInitials(name),
                    verified: false,
                    online: false,
                    size: 36,
                    ringColor: creatorTierColor(rank: creatorContext.fanTierRank)
                )
            case .ai:
                ChatAIAvatar(size: 36)
            }
        } else {
            switch counterparty {
            case let .person(_, initials, _, verified, online):
                // Its two rings reach up to 58 pt around a photo of 36, and the bar is 56: the open Duo held sideways has
                // no status bar above it, so they stood at the glass. On a big screen the photo is a little smaller and
                // the Moments ring finer, clear of both edges; the name stays level with the list's title.
                let isBig = WideLayout.isBigScreen
                ChatPersonAvatar(initials: initials, verified: verified, online: online, size: isBig ? 32 : 36, imageURL: avatarURL)
                    .momentsRing(of: momentsUserId, lineWidth: isBig ? 1.5 : 2, gap: isBig ? 1.5 : 2)
            case .group where groupLine != nil:
                GroupMark(size: 36)
            case let .group(name, _):
                ChatPersonAvatar(initials: groupInitials(name), verified: false, online: false, size: 36)
            case .ai:
                ChatAIAvatar(size: 36)
            }
        }
    }

    @ViewBuilder private var trailingActions: some View {
        if mode == .fanThread {
            HStack(spacing: Spacing.s0) {
                Icon(.externalLink, size: 18, color: Theme.Color.appText).frame(width: 34, height: 34)
                Icon(.moreHorizontal, size: 18, color: Theme.Color.appText).frame(width: 34, height: 34)
            }
            .accessibilityHidden(true)
        } else if mode == .creatorThread {
            HStack(spacing: Spacing.s0) {
                Icon(.user, size: 18, color: Theme.Color.appText).frame(width: 34, height: 34)
                Icon(.moreHorizontal, size: 18, color: Theme.Color.appText).frame(width: 34, height: 34)
            }
            .accessibilityHidden(true)
        } else {
            switch counterparty {
            case .person:
                // A15 / A15.2 header actions: phone, then info.
                if let callable { ChatCallButton(person: callable) }
                Button(action: onOpenDetails) {
                    Icon(.info, size: 20, color: Theme.Color.appTextStrong)
                        .frame(width: 34, height: 34)
                        .hitArea(horizontal: 5, vertical: 5)
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.pill)
                .opensPanelHere()
                .accessibilityLabel("Conversation details")
            case .ai:
                // A15.3 header actions: square-pen "New chat" then
                // more-horizontal, whose menu deletes the conversation.
                HStack(spacing: 2) {
                    Button {
                        onNewAIChat()
                    } label: {
                        Icon(.squarePen, size: 18, color: Theme.Color.appTextStrong)
                            .frame(width: 34, height: 34)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .pointerHighlight(cornerRadius: Radii.pill)
                    .accessibilityLabel("New chat")
                    .accessibilityIdentifier("chatAINewChat")
                    Menu {
                        Button(role: .destructive) {
                            onDeleteAIChat()
                        } label: {
                            Label("Delete conversation", systemImage: "trash")
                        }
                        .accessibilityIdentifier("chatAIDeleteConversation")
                    } label: {
                        Icon(.moreHorizontal, size: 18, color: Theme.Color.appTextStrong)
                            .frame(width: 34, height: 34)
                            .contentShape(Rectangle())
                            .pointerHighlight(cornerRadius: Radii.pill)
                    }
                    .disabled(isDeletingAIChat)
                    .accessibilityLabel("More options")
                    .accessibilityIdentifier("chatAIMore")
                }
            case .group:
                // Group actions live in the inbox; no inactive overflow control in the header.
                EmptyView()
            }
        }
    }

    /// A15.3 `.ai-badge` — "AI" mini-badge in the name row (sparkles
    /// glyph, primary50 on primary700).
    private var aiBadge: some View {
        HStack(spacing: 3) {
            Icon(.sparkles, size: 8, strokeWidth: 3, color: Theme.Color.primaryInkStrong)
            Text("AI")
                .font(.system(size: 9, weight: .bold))
                .tracking(0.4)
                .foregroundStyle(Theme.Color.primaryInkStrong)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 1)
        .background(Theme.Color.primary50)
        .clipShape(Capsule())
    }

    private var personaPill: some View {
        HStack(spacing: 3) {
            Icon(.briefcase, size: 9, strokeWidth: 2.6, color: Theme.Color.business)
            Text("Persona")
                .font(.system(size: 9, weight: .bold))
                .tracking(0.4)
                .foregroundStyle(Theme.Color.business)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(Theme.Color.businessBg)
        .clipShape(Capsule())
    }

    private var presence: String? {
        if mode == .fanThread {
            switch counterparty {
            case let .person(_, _, locality, _, _):
                return locality.map { "\($0) · creator" } ?? "Creator"
            default:
                return "Creator"
            }
        }
        if mode == .creatorThread {
            return creatorContext.fanSubtitle
        }
        switch counterparty {
        case let .person(_, _, locality, verified, online):
            // "Verified neighbor" only when the person's verified badge
            // says so; otherwise the locality alone, or no subtitle.
            let status: String? = online ? "Active now" : (verified ? "Verified home" : nil)
            let parts = [status, locality].compactMap { $0 }
            return parts.isEmpty ? nil : parts.joined(separator: " · ")
        case .group where groupLine != nil:
            return groupLine
        case let .group(_, memberCount):
            return memberCount.map { planContext == nil ? "\($0) members" : "\($0) \($0 == 1 ? "person" : "people")" }
        case .ai:
            return "Replies in seconds · powered by Pantopus AI"
        }
    }

    private var presenceOnline: Bool {
        if mode == .fanThread { return true }
        if mode == .creatorThread {
            return creatorContext.fanTierRank > 1
        }
        if case let .person(_, _, _, _, online) = counterparty { return online }
        return false
    }

    private var fanInitials: String {
        switch counterparty {
        case let .person(_, initials, _, _, _): initials
        case let .group(name, _): groupInitials(name)
        case .ai: "AI"
        }
    }

    private func groupInitials(_ name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        return parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
    }
}
