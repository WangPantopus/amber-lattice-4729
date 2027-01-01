//
//  CreatorInboxView.swift
//  Pantopus
//
//  P1.2 Creator Inbox — standalone DM thread list for creators.
//  Top bar (back · "Creator inbox" · "@handle" subtitle · mark-all-read
//  + filter trailing actions). Sunken counts banner. Filter chip strip
//  with All / Unread / Bronze+ / Flagged. Avatar-first row list reusing
//  the visual language of `ConversationRow` plus a tier chip + flagged
//  indicator. Tap a row to push the persona-DM thread (`PersonaDmThreadView`),
//  addressed by thread id — not generic chat. On a big screen wide enough the
//  thread opens beside the list instead (`ListBesideDetail`), as Messages'.
//

// swiftlint:disable file_length type_body_length

import SwiftUI

private struct CreatorInboxPromptContent {
    let id: String
    let icon: PantopusIcon
    let title: String
    let subtitle: String
    let cta: String
}

/// A thread open beside the list, by the two ids it is read with.
private struct CreatorInboxOpenedThread: Hashable {
    let personaId: String
    let threadId: String
}

public struct CreatorInboxView: View {
    @State private var viewModel: CreatorInboxViewModel
    /// The thread open beside the list; nil on phones, where a tap pushes it.
    @State private var openedThread: CreatorInboxOpenedThread?
    private let onBack: @MainActor () -> Void
    private let onOpenThread: @MainActor (CreatorInboxRowContent) -> Void
    /// Opens the broadcast composer for the given Beacon (persona) id.
    private let onOpenBroadcast: @MainActor (String) -> Void
    private let onOpenSettings: @MainActor () -> Void

    public init(
        viewModel: CreatorInboxViewModel = CreatorInboxViewModel(),
        onBack: @escaping @MainActor () -> Void = {},
        onOpenThread: @escaping @MainActor (CreatorInboxRowContent) -> Void = { _ in },
        onOpenBroadcast: @escaping @MainActor (String) -> Void = { _ in },
        onOpenSettings: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
        self.onOpenThread = onOpenThread
        self.onOpenBroadcast = onOpenBroadcast
        self.onOpenSettings = onOpenSettings
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
            // Around every state, so the open thread stays while the list loads again.
            ListBesideDetail(
                opened: $openedThread,
                list: { beside in content(beside: beside) },
                detail: { thread in
                    PersonaDmThreadView(viewModel: viewModel.threadModel(personaId: thread.personaId, threadId: thread.threadId))
                        .onThreadChanged { Task { await viewModel.refreshThreads() } }
                        .readableColumn()
                },
                placeholder: { besidePlaceholder }
            )
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .onChange(of: openedThread) { _, thread in viewModel.shownThreadId = thread?.threadId }
        .overlay(alignment: .bottom) {
            if let toast = viewModel.toast {
                ToastView(message: toast)
                    // Over an open chat's message box, not on it.
                    .padding(.bottom, openedThread == nil ? Spacing.s6 : 96)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .accessibilityIdentifier("creatorInboxToast")
                    .dismissToast(after: toast) { viewModel.toast = nil }
            }
        }
        .animation(.easeInOut(duration: 0.2), value: viewModel.toast)
        .accessibilityIdentifier("creatorInbox")
    }

    /// Beside the list while no thread is open.
    @ViewBuilder private var besidePlaceholder: some View {
        switch viewModel.state {
        case .loaded:
            ChatConversationPlaceholder(listIsEmpty: false)
        case .empty:
            ChatConversationPlaceholder(listIsEmpty: true, emptyNote: "When a fan messages you, the chat opens here.")
        case .loading, .error:
            Color.clear
        }
    }

    private func open(_ row: CreatorInboxRowContent, beside: Bool) {
        // In a window made narrow, a thread with words not sent yet opens over the list, where they are; a pushed one
        // starts empty.
        guard beside || viewModel.holdsWords(threadId: row.id) else { return onOpenThread(row) }
        let thread = viewModel.threadDestination(for: row)
        openedThread = CreatorInboxOpenedThread(personaId: thread.personaId, threadId: thread.threadId)
        viewModel.threadOpenedBeside(id: row.id)
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack(alignment: .center, spacing: Spacing.s0) {
            Button(action: onBack) {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 36, height: 36)
            }
            .buttonStyle(.plain)
            .pointerHighlight(cornerRadius: Radii.pill)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("creatorInboxBackButton")

            VStack(spacing: 1) {
                Text("Creator inbox")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                if let handle = headerHandle, !handle.isEmpty {
                    Text(handle)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("creatorInboxTitle")

            HStack(spacing: Spacing.s0) {
                Icon(.check, size: 19, color: Theme.Color.appTextStrong)
                    .frame(width: 36, height: 36)
                    .accessibilityHidden(true)
                Icon(.slidersHorizontal, size: 19, color: Theme.Color.appTextStrong)
                    .frame(width: 36, height: 36)
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 56)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the actions in its top-right.
        .topBarSpansWindow()
    }

    private var headerHandle: String? {
        switch viewModel.state {
        case let .loaded(loaded): loaded.header.handle
        case let .empty(header): header.handle
        case .loading, .error: nil
        }
    }

    // MARK: - Content

    @ViewBuilder
    private func content(beside: Bool) -> some View {
        switch viewModel.state {
        case .loading:
            loadingFrame
        case let .loaded(loaded):
            loadedFrame(loaded, beside: beside)
        case .empty:
            emptyFrame
        case let .error(message):
            errorFrame(message: message)
        }
    }

    private var loadingFrame: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                Shimmer(height: 36, cornerRadius: Radii.sm)
                Shimmer(height: 44, cornerRadius: Radii.pill)
                ForEach(0..<5, id: \.self) { _ in
                    Shimmer(height: 68, cornerRadius: Radii.lg)
                }
            }
            .padding(Spacing.s4)
        }
        .accessibilityIdentifier("creatorInboxLoading")
    }

    private func loadedFrame(_ loaded: CreatorInboxLoaded, beside: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            countsBanner(loaded.counts)
            filterStrip(chips: loaded.chips)
            threadsList(rows: loaded.rows, isCrossPersona: loaded.header.isCrossPersona, beside: beside)
        }
    }

    private func errorFrame(message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load your inbox")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s5)
            Button {
                Task { await viewModel.refresh() }
            } label: {
                Text("Try again")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, 22)
                    .frame(height: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.pill)
            .accessibilityIdentifier("creatorInboxRetry")
            Spacer()
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("creatorInboxError")
    }

    // MARK: - Counts banner

    private func countsBanner(_ counts: CreatorInboxCounts) -> some View {
        HStack(spacing: 14) {
            Icon(.inbox, size: 15, color: Theme.Color.primaryInk)
            HStack(spacing: Spacing.s0) {
                Text("\(counts.total)")
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text(" threads · ")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                Text("\(counts.unread)")
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(counts.unread > 0 ? Theme.Color.primary700 : Theme.Color.appTextStrong)
                Text(" unread · ")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                Text("\(counts.flagged)")
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(counts.flagged > 0 ? Theme.Color.warning : Theme.Color.appTextStrong)
                Text(" flagged")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            Spacer(minLength: Spacing.s0)
            Button(action: onOpenSettings) {
                HStack(spacing: 2) {
                    Text("Settings")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                    Icon(.chevronRight, size: 12, color: Theme.Color.primaryInk)
                }
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("creatorInboxSettingsLink")
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 10)
        .background(Theme.Color.appSurfaceMuted)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(
            "\(counts.total) threads, \(counts.unread) unread, \(counts.flagged) flagged"
        )
        .accessibilityIdentifier("creatorInboxCounts")
    }

    // MARK: - Filter strip

    private func filterStrip(chips: [CreatorInboxChipContent]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(chips) { chip in
                    filterChip(chip)
                }
            }
            .padding(.horizontal, Spacing.s4)
        }
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .accessibilityIdentifier("creatorInboxFilterStrip")
    }

    private func filterChip(_ chip: CreatorInboxChipContent) -> some View {
        let isActive = viewModel.activeFilter == chip.filter
        return Button {
            viewModel.selectFilter(chip.filter)
        } label: {
            HStack(spacing: 5) {
                Text(chip.label)
                    .font(.system(size: 11.5, weight: .semibold))
                Text("\(chip.count)")
                    .font(.system(size: 9.5, weight: .bold))
                    .opacity(0.85)
            }
            .foregroundStyle(isActive ? Theme.Color.appTextInverse : Theme.Color.appTextStrong)
            .padding(.horizontal, 11)
            .padding(.vertical, 5)
            .background(isActive ? Theme.Color.primarySolid : Theme.Color.appSurface)
            .overlay(
                Capsule().stroke(
                    isActive ? Theme.Color.primary600 : Theme.Color.appBorder,
                    lineWidth: 1
                )
            )
            .clipShape(Capsule())
            .pointerLift(cornerRadius: Radii.pill)
            .frame(minHeight: 28)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("creatorInboxChip_\(chip.id)")
        .accessibilityLabel("\(chip.label), \(chip.count)")
        .accessibilityAddTraits(isActive ? [.isButton, .isSelected] : .isButton)
    }

    // MARK: - Threads list

    private func threadsList(rows: [CreatorInboxRowContent], isCrossPersona: Bool, beside: Bool) -> some View {
        Group {
            if rows.isEmpty {
                filteredEmptyState
            } else {
                ScrollViewReader { proxy in
                    threads(rows, isCrossPersona: isCrossPersona, beside: beside)
                        .listArrowKeys(rows.map(\.id), openRow: beside ? openedThread?.threadId : nil, proxy: proxy) { id in
                            if let row = rows.first(where: { $0.id == id }) { open(row, beside: beside) }
                        }
                }
            }
        }
    }

    private func threads(_ rows: [CreatorInboxRowContent], isCrossPersona: Bool, beside: Bool) -> some View {
        ScrollView {
            VStack(spacing: Spacing.s0) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                    threadRow(
                        row,
                        isLast: index == rows.count - 1,
                        isCrossPersona: isCrossPersona,
                        beside: beside
                    )
                }
            }
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s5)
        }
        .refreshable { await viewModel.refresh() }
        .accessibilityIdentifier("creatorInboxList")
    }

    private var filteredEmptyState: some View {
        VStack(spacing: Spacing.s2) {
            Spacer()
            Icon(.inbox, size: 32, color: Theme.Color.appTextMuted)
            Text("No threads in this view")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Text("Try another filter to see the rest of your inbox.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Spacer()
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("creatorInboxFilteredEmpty")
    }

    // MARK: - Empty state (no threads at all)

    private var emptyFrame: some View {
        ScrollView {
            VStack(spacing: Spacing.s0) {
                emptyHero
                emptyPromptList
                emptyFootnote
            }
            .padding(.horizontal, 28)
            .padding(.top, Spacing.s8)
            .padding(.bottom, 60)
            .frame(maxWidth: .infinity)
        }
        .accessibilityIdentifier("creatorInboxEmpty")
    }

    private var emptyHero: some View {
        VStack(spacing: 18) {
            ZStack {
                Circle()
                    .fill(Theme.Color.primary50)
                    .frame(width: 88, height: 88)
                Icon(.inbox, size: 38, strokeWidth: 1.7, color: Theme.Color.primaryInk)
            }
            VStack(spacing: Spacing.s2) {
                Text("No DM threads yet")
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(
                    "Your fans haven't reached out. DMs usually start after a broadcast, " +
                        "a paywall reply, or a tip — try one of these to get the inbox moving."
                )
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 280)
            }
        }
        .padding(.bottom, 22)
    }

    private var emptyPromptList: some View {
        VStack(spacing: Spacing.s2) {
            emptyPromptRow(
                CreatorInboxPromptContent(
                    id: "broadcast",
                    icon: .megaphone,
                    title: "Send a broadcast",
                    subtitle: "Fans can reply privately to anything you post",
                    cta: "Compose"
                )
            ) { onOpenBroadcast(viewModel.personaId) }
            emptyPromptRow(
                CreatorInboxPromptContent(
                    id: "unlock",
                    icon: .shield,
                    title: "Unlock fan DMs",
                    subtitle: "Bronze+ fans can message you directly",
                    cta: "Settings"
                ),
                action: onOpenSettings
            )
            emptyPromptRow(
                CreatorInboxPromptContent(
                    id: "tip",
                    icon: .handCoins,
                    title: "Enable tip-with-message",
                    subtitle: "Tips arrive as paid DMs at the top of inbox",
                    cta: "Turn on"
                ),
                action: onOpenSettings
            )
        }
        .padding(.bottom, 18)
    }

    private func emptyPromptRow(
        _ prompt: CreatorInboxPromptContent,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.primary50)
                    Icon(prompt.icon, size: 16, color: Theme.Color.primaryInk)
                }
                .frame(width: 32, height: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text(prompt.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(prompt.subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
                Spacer(minLength: Spacing.s0)
                HStack(spacing: 2) {
                    Text(prompt.cta)
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(Theme.Color.primaryInk)
                    Icon(.arrowRight, size: 11, color: Theme.Color.primaryInk)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 11)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(minHeight: 48)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.lg)
        .accessibilityIdentifier("creatorInboxPrompt_\(prompt.id)")
    }

    private var emptyFootnote: some View {
        HStack(spacing: 6) {
            Icon(.shieldCheck, size: 12, color: Theme.Color.primaryInk)
            // The real gate: a membership on a tier that includes messages.
            Text("Only members on a tier with messaging can message you.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.Color.appTextMuted)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: 280)
    }

    // MARK: - Row

    private func threadRow(
        _ row: CreatorInboxRowContent,
        isLast: Bool,
        isCrossPersona: Bool,
        beside: Bool
    ) -> some View {
        let isOpen = beside && openedThread?.threadId == row.id
        return Button {
            open(row, beside: beside)
        } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                avatar(row)
                middle(row, isCrossPersona: isCrossPersona)
                if row.unread {
                    Circle()
                        .fill(Theme.Color.primary600)
                        .frame(width: 8, height: 8)
                        .padding(.top, Spacing.s2)
                        .accessibilityHidden(true)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(minHeight: 56)
            .listRowEffects(id: row.id)
            .background(isOpen ? Theme.Color.primary50 : Theme.Color.appSurface)
            .overlay(alignment: .bottom) {
                if !isLast {
                    Rectangle()
                        .fill(Theme.Color.appBorderSubtle)
                        .frame(height: 1)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(rowAccessibilityLabel(row))
        .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("creatorInboxRow_\(row.id)")
    }

    private func avatar(_ row: CreatorInboxRowContent) -> some View {
        ZStack(alignment: .bottomTrailing) {
            ZStack {
                Circle().fill(Theme.Color.primary500)
                Text(row.initials.isEmpty ? "?" : row.initials)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .frame(width: 44, height: 44)
            if row.verifiedLocal {
                Icon(.check, size: 8, strokeWidth: 4, color: Theme.Color.appTextInverse)
                    .frame(width: 16, height: 16)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Circle())
                    .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 2))
                    .offset(x: 1, y: 1)
                    .accessibilityLabel("Verified")
            }
        }
        .frame(width: 46, height: 46)
    }

    private func middle(_ row: CreatorInboxRowContent, isCrossPersona: Bool) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Text(row.handle.isEmpty ? row.displayName : row.handle)
                    .font(.system(size: 13.5, weight: row.unread ? .bold : .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                if let tier = row.tierName {
                    tierChip(tier: tier, rank: row.tierRank)
                }
                if isCrossPersona, let persona = row.personaChip {
                    personaChip(persona)
                }
                if row.flagged {
                    Icon(.flag, size: 11, strokeWidth: 2.4, color: Theme.Color.warning)
                        .accessibilityLabel("Flagged")
                }
                Spacer(minLength: Spacing.s0)
                Text(row.timeAgo)
                    .font(.system(size: 10.5, weight: row.unread ? .bold : .medium))
                    .foregroundStyle(row.unread ? Theme.Color.primaryInk : Theme.Color.appTextMuted)
                    .lineLimit(1)
            }
            Text(row.preview)
                .font(.system(size: 12, weight: row.unread ? .semibold : .regular))
                .foregroundStyle(row.unread ? Theme.Color.appText : Theme.Color.appTextSecondary)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func tierChip(tier: String, rank: Int) -> some View {
        HStack(spacing: 3) {
            if rank >= 4 {
                Icon(.crown, size: 9, strokeWidth: 2.4, color: Self.tierColor(rank: rank))
            } else if rank >= 2 {
                Icon(.shield, size: 9, strokeWidth: 2.4, color: Self.tierColor(rank: rank))
            }
            Text(tier.uppercased())
                .font(.system(size: 9, weight: .bold))
                .tracking(0.4)
                .foregroundStyle(Self.tierColor(rank: rank))
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 2)
        .background(Self.tierBgColor(rank: rank))
        .clipShape(Capsule())
        .accessibilityLabel("\(tier) tier")
    }

    private func personaChip(_ label: String) -> some View {
        Text(label)
            .font(.system(size: 9, weight: .bold))
            .tracking(0.4)
            .foregroundStyle(Theme.Color.primary700)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(Theme.Color.primary50)
            .clipShape(Capsule())
            .accessibilityLabel("Persona \(label)")
    }

    private func rowAccessibilityLabel(_ row: CreatorInboxRowContent) -> String {
        var parts: [String] = [row.displayName.isEmpty ? row.handle : row.displayName]
        if let tier = row.tierName { parts.append("\(tier) tier") }
        if row.verifiedLocal { parts.append("verified") }
        if row.flagged { parts.append("flagged") }
        parts.append(row.preview)
        if row.unread { parts.append("unread") }
        parts.append(row.timeAgo)
        return parts.joined(separator: ". ")
    }

    // MARK: - Tier color helpers (rank → semantic token)

    //
    // Mirrors the rank → semantic-token mapping already used in
    // `AudienceProfileView.tierColor(rank:)` so the tier chip on
    // a Creator Inbox row reads the same as on the Audience Profile
    // Threads tab. The design names (bronze / silver / gold) are
    // intentionally rendered via the existing semantic tokens —
    // bronze/silver/gold aren't in `Theme.Color`, and the preamble
    // forbids introducing new color values.

    static func tierColor(rank: Int) -> Color {
        switch rank {
        case 1: Theme.Color.appTextSecondary
        case 2: Theme.Color.warning
        case 3: Theme.Color.appTextStrong
        case 4: Theme.Color.warning
        default: Theme.Color.appTextSecondary
        }
    }

    static func tierBgColor(rank: Int) -> Color {
        switch rank {
        case 1: Theme.Color.appSurfaceSunken
        case 2: Theme.Color.warningBg
        case 3: Theme.Color.appSurfaceSunken
        case 4: Theme.Color.warningLight
        default: Theme.Color.appSurfaceSunken
        }
    }
}

#Preview {
    CreatorInboxView()
}
