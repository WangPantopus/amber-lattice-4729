//
//  FindHomeView.swift
//  Pantopus
//
//  A12.1 "Find or Add Home" — the discovery surface RN reaches from
//  `homes/find`. Search public-preview homes, tap one to start an
//  ownership claim, add the missing address, or paste an invite code.
//
// swiftlint:disable type_body_length file_length

import SwiftUI

@MainActor
public struct FindHomeView: View {
    @State private var viewModel: FindHomeViewModel
    @State private var presentedInviteToken: FindHomeInviteToken?
    @FocusState private var searchFocused: Bool
    /// The field takes the keyboard when the screen opens, not again on the
    /// way back from a claim (founder report 2026-10-29).
    @State private var focusedOnOpen = false
    /// The screen's width and the Duo's fold down it: on a big screen the invite code stands beside the results.
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private let onBack: @MainActor () -> Void
    private let onOpenClaimOwnership: @MainActor (String) -> Void
    private let onOpenHome: @MainActor (String) -> Void
    /// With the address typed here, empty when none was.
    private let onOpenAddHome: @MainActor (String) -> Void

    init(
        api: APIClient = .shared,
        onBack: @escaping @MainActor () -> Void,
        onOpenClaimOwnership: @escaping @MainActor (String) -> Void,
        onOpenHome: @escaping @MainActor (String) -> Void,
        onOpenAddHome: @escaping @MainActor (String) -> Void
    ) {
        _viewModel = State(initialValue: FindHomeViewModel(api: api))
        self.onBack = onBack
        self.onOpenClaimOwnership = onOpenClaimOwnership
        self.onOpenHome = onOpenHome
        self.onOpenAddHome = onOpenAddHome
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
            let layout = inviteBeside
                ? AnyLayout(HStackLayout(alignment: .top, spacing: hinge.map { $0.maxX - $0.minX } ?? 0))
                : AnyLayout(VStackLayout(spacing: Spacing.s0))
            layout {
                VStack(spacing: Spacing.s0) {
                    searchHeader
                    resultsArea
                }
                inviteSection
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: allowsBeside ? Self.besideWidth : .infinity)
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .onChange(of: viewModel.pendingEvent) { _, event in handle(event) }
        // Typed beside the results, the code stays open and on screen when a fold or a turn puts it under them.
        .onChange(of: viewModel.inviteCode) { _, code in
            if inviteBeside, !code.isEmpty { viewModel.isInviteSectionExpanded = true }
        }
        .onAppear {
            guard !focusedOnOpen else { return }
            focusedOnOpen = true
            searchFocused = true
        }
        // The shared T3.5 Token / Accept surface, in the reading column as Place shows it.
        .fullScreenCover(item: $presentedInviteToken) { item in
            TokenAcceptView(
                viewModel: TokenAcceptViewModel(
                    token: item.token,
                    onAccepted: { _ in presentedInviteToken = nil },
                    onDeclined: { presentedInviteToken = nil }
                )
            )
            .readableColumn()
        }
        .accessibilityIdentifier("findHome")
    }

    /// Room for the results at a phone's width and the invite code beside them.
    private static let besideWidth: CGFloat = 720

    /// Not at the accessibility text sizes: one column there, at the reading width.
    private var allowsBeside: Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
    }

    private var inviteBeside: Bool {
        allowsBeside && width >= Self.besideWidth
    }

    /// From the Duo's fold to the edge where the fold runs down the screen; nil under the results.
    private var inviteWidth: CGFloat? {
        guard inviteBeside else { return nil }
        return hinge.map { width - $0.maxX } ?? 340
    }

    // MARK: - Chrome

    private var topBar: some View {
        HStack(spacing: Spacing.s2) {
            Button(action: onBack) {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .pointerClickArea()
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("findHomeBack")

            Text("Find or Add Home")
                .pantopusTextStyle(.h3)
                .foregroundStyle(Theme.Color.appText)
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(.isHeader)

            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s2)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        // On an iPad the bar runs the window's width, Back in its top-left corner.
        .topBarSpansWindow()
    }

    private var searchHeader: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: Spacing.s2) {
                Icon(.search, size: 18, color: Theme.Color.appTextSecondary).allowsHitTesting(false)
                TextField(
                    "Search address (street + city + zip)",
                    text: Binding(
                        get: { viewModel.query },
                        set: { viewModel.updateQuery($0) }
                    )
                )
                .font(.system(size: 15))
                .foregroundStyle(Theme.Color.appText)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .focused($searchFocused)
                // Weakly: the keyboard's AutoFill can keep this field, and the action with it, after the screen closes.
                .onSubmit { [weak viewModel] in viewModel?.submitSearch() }
                .accessibilityIdentifier("findHomeSearchField")

                if !viewModel.query.isEmpty {
                    Button { viewModel.clearQuery() } label: {
                        Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                            .frame(width: 32, height: 32)
                            .contentShape(Rectangle())
                            .pointerHighlight(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                    .accessibilityIdentifier("findHomeSearchClear")
                }
            }
            .padding(Spacing.s3)
            .typesInFieldOnTap($searchFocused)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            }

            if case let .idle(hint) = viewModel.state, let hint {
                Text(hint)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .padding(.leading, Spacing.s1)
                    .accessibilityIdentifier("findHomeSearchHint")
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s2)
    }

    // MARK: - Result phases

    @ViewBuilder
    private var resultsArea: some View {
        switch viewModel.state {
        case .idle:
            idleFrame
        case .loading:
            shimmerFrame
        case let .loaded(homes):
            resultsList(homes)
        case .empty:
            emptyFrame
        case let .error(message):
            errorFrame(message)
        }
    }

    private var idleFrame: some View {
        stateFrame {
            EmptyState(
                icon: .search,
                headline: "Search for your home",
                subcopy: "Enter a street address, city, or ZIP to find a home that's already on Pantopus.",
                cta: EmptyState.CTA(title: "Add missing address") {
                    await MainActor.run { viewModel.addMissingHome() }
                },
                tint: Theme.Color.homeBg,
                accent: Theme.Color.home
            )
        }
        .accessibilityIdentifier("findHomeIdle")
    }

    /// A state centered in the room between the search and the invite row; it scrolls when the keyboard leaves too
    /// little room (the iPhone Duo closed, an SE), so the header stays in view instead of the screen moving up.
    private func stateFrame(@ViewBuilder _ content: @escaping () -> some View) -> some View {
        GeometryReader { proxy in
            ScrollView { content().centeredClearOfFold(minHeight: proxy.size.height) }
                .scrollBounceBehavior(.basedOnSize)
        }
    }

    private var shimmerFrame: some View {
        ScrollView {
            homesGrid {
                ForEach(0..<5, id: \.self) { _ in
                    HStack(spacing: Spacing.s3) {
                        Shimmer(width: 40, height: 40, cornerRadius: Radii.md)
                        VStack(alignment: .leading, spacing: Spacing.s1) {
                            Shimmer(width: 190, height: 14)
                            Shimmer(width: 120, height: 12)
                        }
                        Spacer(minLength: Spacing.s0)
                    }
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("findHomeLoading")
    }

    /// One column on a phone, as many as fit beside the invite code on an iPad.
    private func homesGrid(@ViewBuilder _ rows: () -> some View) -> some View {
        LazyVGrid(
            columns: WideLayout.gridColumns(phone: 1, minimum: 320, spacing: Spacing.s2),
            spacing: Spacing.s2,
            content: rows
        )
    }

    private func resultsList(_ homes: [DiscoveredHomeDTO]) -> some View {
        ScrollView {
            LazyVStack(spacing: Spacing.s2) {
                homesGrid {
                    ForEach(homes) { home in
                        FindHomeResultRow(home: home) { viewModel.selectHome(home) }
                    }
                }
                .dimmed(whileSearching: viewModel.isSearching)
                if !inviteBeside {
                    addMissingLink
                        .padding(.top, Spacing.s2)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s2)
            .padding(.bottom, Spacing.s4)
            // While the field has the keyboard, a tap on the results only
            // closes it (founder request 2026-10-29); tap again to open one.
            .closesKeyboardFirst(searchFocused)
        }
        .scrollDismissesKeyboard(.immediately)
        .refreshable { await viewModel.refresh() }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("findHomeResults")
    }

    private var emptyFrame: some View {
        stateFrame {
            EmptyState(
                icon: .home,
                headline: "No homes found",
                subcopy: "We couldn't find a home matching that address. Add it and we'll verify it with you.",
                cta: EmptyState.CTA(title: "Add missing address") {
                    await MainActor.run { viewModel.addMissingHome() }
                },
                tint: Theme.Color.homeBg,
                accent: Theme.Color.home
            )
        }
        .accessibilityIdentifier("findHomeEmpty")
    }

    private func errorFrame(_ message: String) -> some View {
        stateFrame {
            VStack(spacing: Spacing.s3) {
                Icon(.alertCircle, size: 32, color: Theme.Color.error)
                Text("Couldn't search homes")
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                Text(message)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, Spacing.s10)
                Button {
                    Task { await viewModel.refresh() }
                } label: {
                    Text("Retry")
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .padding(.horizontal, Spacing.s5)
                        .frame(height: 44)
                        .background(Theme.Color.primarySolid)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .pointerLift(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("findHomeRetry")
            }
        }
        .accessibilityIdentifier("findHomeError")
    }

    private var addMissingLink: some View {
        Button { viewModel.addMissingHome() } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.plusCircle, size: 16, color: Theme.Color.primaryInk)
                Text("Add missing address")
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.primaryInk)
            }
            .padding(.horizontal, Spacing.s4)
            .frame(height: 44)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.primary50)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .contentShape(Rectangle())
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("findHomeAddMissing")
    }

    // MARK: - Invite code

    /// Beside results that don't hold the home: adding it, in view however long the list is. Under them the list ends with
    /// it, and with nothing found it is the page's own button.
    @ViewBuilder private var addMissingBeside: some View {
        if inviteBeside, case .loaded = viewModel.state {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Not in the list?")
                    .pantopusTextStyle(.body)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text("Add your home's address and we'll verify it with you.")
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                addMissingLink
            }
            .padding(.top, Spacing.s5)
        }
    }

    /// A row that opens under the results; beside them it is open and has nothing to close.
    private var inviteSection: some View {
        let isOpen = viewModel.isInviteSectionExpanded || inviteBeside
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Button { viewModel.toggleInviteSection() } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.scanLine, size: 18, color: Theme.Color.primaryInk)
                    Text("Have an invite code?")
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.primaryInk)
                    Spacer(minLength: Spacing.s0)
                    if !inviteBeside {
                        Icon(isOpen ? .chevronUp : .chevronDown, size: 16, color: Theme.Color.primaryInk)
                    }
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerRowHover(outset: Spacing.s2)
            }
            .buttonStyle(.plain)
            .allowsHitTesting(!inviteBeside)
            .accessibilityLabel(inviteBeside ? "Have an invite code?" : isOpen ? "Hide invite code field" : "Enter an invite code")
            .accessibilityRemoveTraits(inviteBeside ? .isButton : [])
            .accessibilityIdentifier("findHomeInviteToggle")

            if isOpen {
                HStack(spacing: Spacing.s2) {
                    TextField(
                        "Enter a home invite code to continue.",
                        text: Binding(
                            get: { viewModel.inviteCode },
                            set: { viewModel.updateInviteCode($0) }
                        )
                    )
                    .font(.system(size: 15))
                    .foregroundStyle(Theme.Color.appText)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding(.horizontal, Spacing.s3)
                    .frame(height: 44)
                    .typesInFieldOnTap()
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .overlay {
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    }
                    .accessibilityIdentifier("findHomeInviteField")

                    Button {
                        Task { await viewModel.submitInviteCode() }
                    } label: {
                        Text(viewModel.isResolvingInvite ? "Checking…" : "Go")
                            .pantopusTextStyle(.body)
                            .foregroundStyle(Theme.Color.appTextInverse)
                            .padding(.horizontal, Spacing.s5)
                            .frame(height: 44)
                            .background(
                                inviteSubmitEnabled
                                    ? Theme.Color.primary600
                                    : Theme.Color.appSurfaceSunken
                            )
                            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                            .pointerLift(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .disabled(!inviteSubmitEnabled)
                    .accessibilityIdentifier("findHomeInviteSubmit")
                }

                if let inviteError = viewModel.inviteError {
                    Text(inviteError)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.error)
                        .accessibilityIdentifier("findHomeInviteError")
                }
            }
            addMissingBeside
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s4)
        .frame(width: inviteWidth)
        .frame(maxHeight: inviteBeside ? .infinity : nil, alignment: .top)
        .background(Theme.Color.appSurface)
        .overlay(alignment: inviteBeside ? .leading : .top) {
            Rectangle()
                .fill(Theme.Color.appBorderSubtle)
                .frame(width: inviteBeside ? 1 : nil, height: inviteBeside ? nil : 1)
        }
        .accessibilityIdentifier("findHomeInviteSection")
    }

    private var inviteSubmitEnabled: Bool {
        !viewModel.isResolvingInvite
            && !viewModel.inviteCode.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    // MARK: - Events

    private func handle(_ event: FindHomeOutboundEvent?) {
        guard let event else { return }
        switch event {
        case let .openClaimOwnership(homeId): onOpenClaimOwnership(homeId)
        case let .openHome(homeId): onOpenHome(homeId)
        case let .openAddHome(typed): onOpenAddHome(typed)
        case let .openInviteToken(token):
            presentedInviteToken = FindHomeInviteToken(token: token)
        }
        viewModel.acknowledgePendingEvent()
    }
}

/// `Identifiable` wrapper so the resolved invite token can drive a
/// `fullScreenCover(item:)`.
private struct FindHomeInviteToken: Identifiable {
    let token: String
    var id: String {
        token
    }
}

// MARK: - Result row

private struct FindHomeResultRow: View {
    let home: DiscoveredHomeDTO
    let onTap: @MainActor () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: Spacing.s3) {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.homeBg)
                    .frame(width: 40, height: 40)
                    .overlay {
                        Icon(.home, size: 20, strokeWidth: 2, color: Theme.Color.home)
                    }
                VStack(alignment: .leading, spacing: 2) {
                    Text(primaryLine)
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                    if let secondaryLine {
                        Text(secondaryLine)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: Spacing.s0)
                if let badge {
                    Text(badge)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, Spacing.s1)
                        .background(Theme.Color.appSurfaceSunken)
                        .clipShape(Capsule())
                } else {
                    Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted)
                }
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            }
            .pointerCardHover(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(primaryLine). \(secondaryLine ?? "")")
        .accessibilityIdentifier("findHomeResult.\(home.id)")
    }

    private var primaryLine: String {
        home.address?.nilIfEmpty ?? home.name?.nilIfEmpty ?? "Unnamed home"
    }

    private var secondaryLine: String? {
        [home.city, home.state, home.zipcode]
            .compactMap { $0?.nilIfEmpty }
            .joined(separator: ", ")
            .nilIfEmpty
    }

    /// Homes the viewer already belongs to (or has a live claim on)
    /// are not re-claimable — mirror the A12.1 "Claimed" pill.
    private var badge: String? {
        if home.isMember { return "Member" }
        switch home.claimStatus {
        case "pending": return "Pending"
        case "verified": return "Claimed"
        default: return nil
        }
    }
}

private extension String {
    var nilIfEmpty: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
