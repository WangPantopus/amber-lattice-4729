//
//  NewMessageView.swift
//  Pantopus
//
//  Contact picker for the New Message flow (T6.6b P25). Modal-style
//  top bar (Cancel + title), sticky search bar (the primary
//  affordance), then stacked card-style sections — Connections,
//  Recent, People — each with avatar-first contact rows. Tap a
//  row → emit a `NewMessageDestination` to the host, which pops the
//  picker and pushes the chat-conversation route in `.person` mode.
//

import SwiftUI

public struct NewMessageView: View {
    @State private var viewModel: NewMessageViewModel
    @FocusState private var searchFocused: Bool
    /// The same picker chooses a co-organizer in Manage train, with its own wording.
    private let title: String
    private let emptyHeadline: String?
    private let emptyBody: String?
    /// Messages' own picker: a search that finds nobody offers to invite a business.
    private let invitesBusinesses: Bool
    /// The top bar's way out: "Done" where a picked chat opens beside the picker.
    private let cancelTitle: String
    /// What "Invite someone to Pantopus" shares from its own button; without it the screen's host invites.
    private let inviteItems: (@MainActor () -> [Any])?
    @State private var isInviting = false
    /// Messages' own picker: starts a group chat, for those who may (`group_chats`).
    private let startsGroups: Bool
    @State private var mayStartGroup = false
    @State private var isStartingGroup = false
    @State private var newGroup = NewGroupViewModel()
    /// A search for "group chat" opened this: New group opens over it, for those who may start one.
    @MainActor static var groupAsked = false
    /// The group just started; it opens once the sheet it was started in has gone.
    @State private var startedGroup: GroupChatRoomResponse.Room?

    public init(
        viewModel: NewMessageViewModel,
        title: String = "New message",
        emptyHeadline: String? = nil,
        emptyBody: String? = nil,
        invitesBusinesses: Bool = false,
        cancelTitle: String = "Cancel",
        startsGroups: Bool = false,
        inviteItems: (@MainActor () -> [Any])? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
        self.title = title
        self.emptyHeadline = emptyHeadline
        self.emptyBody = emptyBody
        self.invitesBusinesses = invitesBusinesses
        self.cancelTitle = cancelTitle
        self.startsGroups = startsGroups
        self.inviteItems = inviteItems
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
            searchBar
            if mayStartGroup { NewGroupRow { isStartingGroup = true } }
            content
        }
        // On an iPad window that holds two columns of people the picker takes the window's whole width.
        .wideColumnsScreen()
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .mailClosesOnEscape(cancelTitle) { viewModel.tapCancel() }
        .task { await viewModel.load() }
        .task {
            guard startsGroups else { return }
            mayStartGroup = await GroupPeople.mayStart()
            if mayStartGroup, Self.groupAsked { isStartingGroup = true }
            Self.groupAsked = false
        }
        .sheet(isPresented: $isStartingGroup, onDismiss: openStartedGroup) {
            NewGroupView(viewModel: newGroup, inviteItems: inviteItems) {
                isStartingGroup = false
                newGroup = NewGroupViewModel()
            } onStarted: { room in
                startedGroup = room
                isStartingGroup = false
            }
            .keepsTypedWords(newGroup.holdsWork, isBusy: newGroup.isStarting)
            .presentationSizingPageOnIPad()
        }
        .onDisappear { viewModel.stopSearch() }
        .accessibilityIdentifier("newMessage")
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack(alignment: .center, spacing: Spacing.s0) {
            Button { viewModel.tapCancel() } label: {
                Text(cancelTitle)
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .padding(.horizontal, Spacing.s2)
                    .frame(height: 36)
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityLabel(cancelTitle)
            .accessibilityIdentifier("newMessageCancel")
            Spacer(minLength: Spacing.s0)
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("newMessageTitle")
            Spacer(minLength: Spacing.s0)
            // Spacer to balance the Cancel button's width and keep
            // the title visually centered.
            Color.clear.frame(width: 60, height: 36)
        }
        .padding(.horizontal, Spacing.s3)
        .frame(height: 52)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        // On an iPad the bar runs the window's width, Cancel in its top-left corner.
        .topBarSpansWindow()
    }

    private func openStartedGroup() {
        guard let room = startedGroup else { return }
        startedGroup = nil
        newGroup = NewGroupViewModel()
        viewModel.open(group: room)
    }

    // MARK: - Search bar

    private var searchBar: some View {
        let hasText = !viewModel.searchText.isEmpty
        return HStack(spacing: Spacing.s2) {
            Icon(.search, size: 16, color: searchFocused ? Theme.Color.primary600 : Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
            TextField(
                "Search by name, username or area",
                text: Binding(
                    get: { viewModel.searchText },
                    set: { viewModel.updateSearch($0) }
                )
            )
            .focused($searchFocused)
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.appText)
            .submitLabel(.search)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .accessibilityIdentifier("newMessageSearchField")
            if viewModel.isSearching {
                ProgressView().controlSize(.small)
                    .accessibilityLabel("Searching")
                    .allowsHitTesting(false)
            }
            if hasText {
                Button { viewModel.clearSearch() } label: {
                    Icon(.x, size: 14, color: Theme.Color.appTextMuted)
                        .pointerHighlightsIcon()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
                .accessibilityIdentifier("newMessageSearchClear")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 9)
        .typesInFieldOnTap($searchFocused)
        .background(Theme.Color.appSurfaceSunken)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(
                    searchFocused ? Theme.Color.primary600 : Color.clear,
                    lineWidth: 1.5
                )
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .wideColumnsMargins(Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
    }

    // MARK: - Content

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading: loadingFrame
        case .empty: emptyFrame
        case let .loaded(sections): loadedFrame(sections)
        case .searchFailed:
            errorFrame(
                "Check your connection and try again.",
                title: "Couldn't search right now"
            ) { viewModel.retrySearch() }
        case let .error(message): errorFrame(message)
        }
    }

    private var emptyFrame: some View {
        VStack(spacing: 18) {
            Spacer()
            Icon(.search, size: 32, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                .frame(width: 72, height: 72)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            VStack(spacing: Spacing.s2) {
                Text(emptyHeadline ?? viewModel.emptyHeadline)
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 280)
                    .accessibilityAddTraits(.isHeader)
                Text(emptyBody ?? viewModel.emptyBody)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 280)
            }
            HStack(spacing: 6) {
                ForEach(viewModel.emptySearchHints, id: \.self) { hint in
                    HStack(spacing: Spacing.s1) {
                        Icon(.search, size: 10, color: Theme.Color.appTextMuted)
                        Text(hint)
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextStrong)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
                }
            }
            Button {
                if inviteItems == nil { viewModel.tapInvite() } else { isInviting = true }
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.userPlus, size: 15, color: Theme.Color.appText)
                    Text("Invite someone to Pantopus")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                }
                .padding(.horizontal, Spacing.s5)
                .padding(.vertical, Spacing.s3)
                .background(Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            }
            .buttonStyle(.plain)
            .pointerLift(cornerRadius: Radii.lg)
            .accessibilityIdentifier("newMessageInvite")
            .systemShareSheet(isPresented: $isInviting) { inviteItems?() ?? [] }
            Spacer()
        }
        .padding(.horizontal, Spacing.s8)
        .padding(.bottom, 60)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("newMessageEmpty")
    }

    private func loadedFrame(_ sections: [NewMessageSection]) -> some View {
        ScrollView {
            VStack(spacing: 18) {
                ForEach(sections) { section in
                    sectionCard(section)
                }
                if sections.isEmpty {
                    searchEmptyState
                } else if viewModel.searchFailed {
                    RefreshNotice(text: "Couldn't search everyone on Pantopus.") { viewModel.retrySearch() }
                }
            }
            .wideColumnsMargins(Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s6)
        }
        .refreshable { await viewModel.refresh() }
        .accessibilityIdentifier("newMessageContent")
    }

    private func sectionCard(_ section: NewMessageSection) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(section.label.uppercased())
                    .font(.system(size: 11, weight: .bold))
                    .kerning(0.88)
                    .foregroundStyle(Theme.Color.appTextStrong)
                Text("(\(section.rows.count))")
                    .font(.system(size: 11, weight: .medium))
                    .kerning(0.44)
                    .foregroundStyle(Theme.Color.appTextMuted)
                Spacer(minLength: Spacing.s0)
            }
            .padding(.horizontal, Spacing.s1)
            .padding(.top, Spacing.s1)
            .padding(.bottom, 10)
            .accessibilityIdentifier("newMessageSection_\(section.id.rawValue)")
            contactRows(section.rows)
        }
    }

    /// One card with a line between the people; on a big screen a card for each, two side by side where they fit. The
    /// same rows either way, so folding the Duo keeps the place.
    private func contactRows(_ rows: [NewMessageContactRow]) -> some View {
        let cards = WideLayout.isBigScreen
        return PadSectionStack {
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                VStack(spacing: Spacing.s0) {
                    NewMessageContactRowView(row: row, minHeight: cards ? 68 : 56) { viewModel.tap(row: row) }
                        .pointerRowHover()
                    if !cards, index < rows.count - 1 {
                        Rectangle()
                            .fill(Theme.Color.appBorder.opacity(0.6))
                            .frame(height: 1)
                            .padding(.leading, 14)
                    }
                }
                .cardLook(cards, cornerRadius: Radii.xl, hairline: true)
                .padding(.bottom, cards ? 10 : Spacing.s0)
                .padSectionColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
            }
        }
        .cardLook(!cards, cornerRadius: Radii.xl, hairline: true)
        // Its own container: the cards' order counts within their section, so VoiceOver reads one section after the
        // other.
        .accessibilityElement(children: .contain)
    }
}

/// The frames shown while the contacts load.
private extension NewMessageView {
    var loadingFrame: some View {
        ScrollView {
            if WideLayout.isBigScreen {
                // The cards the people come in.
                WideColumns {
                    ForEach(0..<6, id: \.self) { index in
                        rowSkeleton.frame(minHeight: 68)
                            .cardLook(true, cornerRadius: Radii.xl, hairline: true)
                            .padding(.bottom, 10)
                            .placeColumn(index.isMultiple(of: 2) ? .leading : .trailing, order: index)
                    }
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.top, Spacing.s3)
            } else {
                VStack(spacing: 18) {
                    ForEach(0..<2, id: \.self) { _ in
                        sectionSkeleton
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s3)
            }
        }
        .accessibilityIdentifier("newMessageLoading")
    }

    var sectionSkeleton: some View {
        VStack(alignment: .leading, spacing: 10) {
            Shimmer(width: 100, height: 11, cornerRadius: Radii.xs)
                .padding(.leading, Spacing.s1)
            VStack(spacing: Spacing.s0) {
                ForEach(0..<3, id: \.self) { idx in
                    rowSkeleton
                    if idx < 2 {
                        Rectangle().fill(Theme.Color.appBorder.opacity(0.6)).frame(height: 1).padding(.leading, 14)
                    }
                }
            }
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        }
    }

    var rowSkeleton: some View {
        HStack(spacing: 11) {
            Shimmer(width: 38, height: 38, cornerRadius: 19)
            VStack(alignment: .leading, spacing: 5) {
                Shimmer(width: 140, height: 12, cornerRadius: Radii.xs)
                Shimmer(width: 100, height: 10, cornerRadius: Radii.xs)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }
}

private extension NewMessageView {
    /// Pivot used when search is active but no rows match. Distinct
    /// from the full empty frame so the search bar stays addressable.
    var searchEmptyState: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.search, size: 28, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                .frame(width: 56, height: 56)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            Text(viewModel.isSearching ? "Searching…" : viewModel.normalizedSearch.count < 2 ? "Keep typing" : "No matches")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text(viewModel.isSearching ? "Finding people on Pantopus." : viewModel.normalizedSearch.count < 2
                ? "Enter at least 2 characters to search." : "Try a different name, username or area.")
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if invitesBusinesses, !viewModel.isSearching, viewModel.normalizedSearch.count >= 2 {
                InviteBusinessLink(name: viewModel.searchText)
            }
        }
        .padding(.top, Spacing.s10)
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("newMessageNoMatches")
    }
}

/// "Invite them": the share sheet with the link to "List your business", sent from the customer's own phone.
private struct InviteBusinessLink: View {
    let name: String

    var body: some View {
        if let url = InviteLinks.businessInviteUrl(name: name) {
            // One text, so Copy and apps that take a single item keep the link.
            ShareLink(item: "\(InviteLinks.businessInviteMessage) \(url.absoluteString)") {
                Text("Is it a business? Invite them")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.business)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerHighlightsWords()
            .accessibilityIdentifier("newMessageInviteBusiness")
        }
    }
}

/// The error frames, kept out of the struct body so it stays within the
/// type-body limit.
extension NewMessageView {
    private func errorFrame(
        _ message: String,
        title: String = "Couldn't load contacts",
        retry: (@MainActor () -> Void)? = nil
    ) -> some View {
        VStack(spacing: Spacing.s3) {
            Spacer()
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text(title)
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button {
                if let retry { retry() } else { Task { await viewModel.refresh() } }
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
            .accessibilityIdentifier("newMessageRetry")
            Spacer()
        }
        .padding(.horizontal, Spacing.s6)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("newMessageError")
    }
}
