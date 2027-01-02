//
//  TransactionalDetailShell.swift
//  Pantopus
//
//  Bespoke shell for the T2.6 Transactional Detail archetype. Three
//  entry points (gig / listing / invoice) share this canvas — the
//  per-entity view-model projects its payload into
//  `ContentDetailContent` and the shell renders the slots.
//
//  Distinct from the read-only `ContentDetailShell` under
//  `Features/Shared/ContentDetail/` — that shell is a generic slot-based
//  scaffold for non-transactional detail surfaces (public profile,
//  pulse post, home dashboard).
//

// swiftlint:disable file_length function_body_length multiple_closures_with_trailing_closure type_body_length

import SwiftUI

/// One row in the top-bar overflow menu. Used by owner-mode listing
/// detail to surface "Edit listing" without crowding the dock.
public struct ContentDetailOverflowItem: Sendable {
    public let label: String
    public let icon: PantopusIcon?
    public let identifier: String
    public let action: @MainActor @Sendable () -> Void
    public let role: ButtonRole?

    public init(
        label: String,
        icon: PantopusIcon? = nil,
        identifier: String,
        role: ButtonRole? = nil,
        action: @escaping @MainActor @Sendable () -> Void
    ) {
        self.label = label
        self.icon = icon
        self.identifier = identifier
        self.role = role
        self.action = action
    }
}

/// Sticky-dock transactional-detail shell.
public struct TransactionalDetailShell: View {
    private let state: ContentDetailState
    private let onBack: @MainActor () -> Void
    private let onPrimaryAction: @MainActor () -> Void
    private let onSecondaryAction: (@MainActor () -> Void)?
    private let onQuietAction: @MainActor () -> Void
    private let onRetry: @MainActor () -> Void
    private let onMessageCounterparty: (@MainActor () -> Void)?
    /// Opens the counterparty's profile from their photo and name.
    private let onOpenCounterparty: (@MainActor (String) -> Void)?
    private let overflowItems: [ContentDetailOverflowItem]
    /// Optional trailing top-bar control rendered before the overflow
    /// menu (e.g. the gig-detail bookmark toggle).
    private let topBarAccessory: AnyView?
    /// Taps on the cover's glass chips (share, bookmark). Without it the
    /// chips are decorative.
    private let onGlassAction: (@MainActor (PantopusIcon) -> Void)?
    /// Glass chips drawn in their "on" state (a saved bookmark).
    private let activeGlassActions: Set<PantopusIcon>
    private let scrollFooter: AnyView?
    /// The dialogs or share list a glass chip, or the dock's second button, opens (`buttonDialogs`).
    private var glassDialogs: (@MainActor (PantopusIcon) -> AnyView?)?
    private var secondaryDialogs: (@MainActor () -> AnyView)?
    /// Above the title: what has to be seen first (`leadsWith`).
    private var lead: AnyView?
    /// Under the title and its chips (`followsTitle`).
    private var underTitle: AnyView?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @Environment(\.appSceneID) private var sceneID
    /// The Duo's fold where it runs down the page (held sideways): the side panel starts past it.
    @State private var hinge: PlaceHinge?
    /// The dock's height, kept clear at the foot of the side panel it sits on.
    @State private var dockHeight: CGFloat = 0
    /// Where the dock begins in the window, for what has to know that it is covered (`pageBarTop`).
    @State private var dockTop = CGFloat.infinity

    public init(
        state: ContentDetailState,
        overflowItems: [ContentDetailOverflowItem] = [],
        topBarAccessory: AnyView? = nil,
        onGlassAction: (@MainActor (PantopusIcon) -> Void)? = nil,
        activeGlassActions: Set<PantopusIcon> = [],
        onBack: @escaping @MainActor () -> Void,
        onPrimaryAction: @escaping @MainActor () -> Void = {},
        onSecondaryAction: (@MainActor () -> Void)? = nil,
        onQuietAction: @escaping @MainActor () -> Void = {},
        onRetry: @escaping @MainActor () -> Void = {},
        onOpenCounterparty: (@MainActor (String) -> Void)? = nil,
        onMessageCounterparty: (@MainActor () -> Void)? = nil,
        @ViewBuilder scrollFooter: () -> some View = { EmptyView() }
    ) {
        self.state = state
        self.onBack = onBack
        self.onPrimaryAction = onPrimaryAction
        self.onSecondaryAction = onSecondaryAction
        self.onQuietAction = onQuietAction
        self.onRetry = onRetry
        self.onMessageCounterparty = onMessageCounterparty
        self.onOpenCounterparty = onOpenCounterparty
        self.overflowItems = overflowItems
        self.topBarAccessory = topBarAccessory
        self.onGlassAction = onGlassAction
        self.activeGlassActions = activeGlassActions
        self.scrollFooter = AnyView(scrollFooter())
    }

    /// What a glass chip and the dock's second button open, each on a clear view drawn behind its button: a share list
    /// (`systemShareSheet`) or a dialog points at the view it is attached to on a big screen.
    func buttonDialogs(
        glass: (@MainActor (PantopusIcon) -> AnyView?)? = nil,
        secondary: (@MainActor () -> AnyView)? = nil
    ) -> Self {
        var copy = self
        copy.glassDialogs = glass
        copy.secondaryDialogs = secondary
        return copy
    }

    /// Cards that stand above the item's title: something the reader has to look at before the rest.
    func leadsWith(@ViewBuilder _ cards: () -> some View) -> Self {
        var copy = self
        copy.lead = AnyView(cards())
        return copy
    }

    /// Cards right under the item's price, title and chips: the page names the item before it says where it stands.
    func followsTitle(@ViewBuilder _ cards: () -> some View) -> Self {
        var copy = self
        copy.underTitle = AnyView(cards())
        return copy
    }

    public var body: some View {
        ZStack(alignment: .bottom) {
            switch state {
            case .loading: loadingFrame
            case let .loaded(content):
                loadedFrame(content)
            case let .error(message): errorFrame(message: message)
            }
        }
        .background(Theme.Color.appSurface)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("contentDetailShell")
    }

    // MARK: - Frames

    private var loadingFrame: some View {
        VStack(spacing: Spacing.s0) {
            topNav(trailing: trailingOverflow(transparent: false), transparent: false)
            if WideLayout.mayBeBigScreen {
                wideLoading
            } else {
                ScrollView { loadingItem }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading detail")
        .accessibilityIdentifier("contentDetailLoading")
    }

    private var loadingItem: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Shimmer(height: 200, cornerRadius: Radii.lg)
            Shimmer(width: 240, height: 20, cornerRadius: Radii.sm)
            Shimmer(width: 160, height: 14, cornerRadius: Radii.xs)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(0..<4, id: \.self) { _ in
                    Shimmer(height: 14, cornerRadius: Radii.xs)
                }
            }
            .padding(.top, Spacing.s2)
        }
        .padding(Spacing.s4)
    }

    /// The placeholders on an iPad or a Duo: where the loaded page will have its panel, the item's at its reading width and
    /// the panel's beside them. Only a page about someone's item takes a message, so without one this is an invoice.
    private var wideLoading: some View {
        let allowed = panelAllowed(hasParts: onMessageCounterparty != nil)
        let minimum = panelPageMinimum
        return GeometryReader { proxy in
            let width = proxy.size.width
            let beside = allowed && width >= minimum
            HStack(spacing: Spacing.s0) {
                ScrollView {
                    loadingItem
                        .frame(maxWidth: beside ? TransactionalDetailPanel.itemReadingWidth : .infinity)
                        .frame(maxWidth: .infinity)
                }
                if beside {
                    let foldGap = TransactionalDetailPanel.foldGap(in: width, hinge: hinge)
                    if foldGap > 0 {
                        Color.clear.frame(width: foldGap)
                    }
                    Divider().background(Theme.Color.appBorderSubtle)
                    VStack(spacing: Spacing.s4) {
                        Shimmer(height: 64, cornerRadius: Radii.lg)
                        Shimmer(height: 72, cornerRadius: Radii.lg)
                        Spacer(minLength: Spacing.s0)
                        Shimmer(height: 48, cornerRadius: Radii.lg)
                    }
                    .padding(Spacing.s5)
                    .frame(width: TransactionalDetailPanel.panel(in: width, hinge: hinge))
                    .background(Theme.Color.appSurface)
                }
            }
        }
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: allowed ? minimum : .infinity)
    }

    /// Whether the side panel may show, given whether the page has parts for it: an invoice has nothing but its total, so
    /// open beside its list it stays one page.
    private func panelAllowed(hasParts: Bool) -> Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize && (hasParts || !isOpenedBesideList)
    }

    /// The narrowest page that holds the panel.
    private var panelPageMinimum: CGFloat {
        isOpenedBesideList ? ListBesideDetailWidth.minimumDetailWithPanel : TransactionalDetailPanel.minimumWidth
    }

    private func errorFrame(message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            topNav(trailing: trailingOverflow(transparent: false), transparent: false)
            VStack(spacing: Spacing.s3) {
                Icon(.alertCircle, size: 40, color: Theme.Color.error)
                Text("Couldn't load detail")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text(message)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                Button(action: onRetry) {
                    Text("Try again")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .padding(.horizontal, 22)
                        .frame(height: 44)
                        .background(Theme.Color.primarySolid)
                        .clipShape(Capsule())
                        .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("contentDetailRetry")
            }
            .centeredClearOfFold()
        }
        .padding(Spacing.s5)
        .accessibilityIdentifier("contentDetailError")
    }

    /// The page: on a big screen wide enough, the item in the main column with its facts and buttons in a side panel;
    /// else the one page with the dock pinned at the bottom. On an iPad or a Duo (`mayBeBigScreen`, which a fold
    /// doesn't change) both are one tree (`adaptiveFrame`), read in the layout pass, so the first pass already picks
    /// and turning, folding or resizing keeps the page's scroll and state. Elsewhere the phone's page as it was.
    @ViewBuilder
    private func loadedFrame(_ content: ContentDetailContent) -> some View {
        if WideLayout.mayBeBigScreen {
            let allowed = panelAllowed(hasParts: hasPanelParts(content))
            let minimum = panelPageMinimum
            GeometryReader { proxy in
                adaptiveFrame(
                    content,
                    width: proxy.size.width,
                    beside: allowed && proxy.size.width >= minimum
                )
            }
            .readsPlaceHinge($hinge)
            // Beside, the page takes the screen's whole width (the item keeps a reading width in it).
            .readableColumnWidens(from: allowed ? minimum : .infinity)
        } else {
            onePageFrame(content)
        }
    }

    /// What the page keeps free at its end, so that the dock covers nothing of it.
    private static func room(over dock: ContentDetailDock) -> CGFloat {
        dock.quiet == nil ? 110 : dock.quietNote == nil ? 154 : 194
    }

    /// The item down one page, the facts in it and the dock pinned at the bottom, as on a phone.
    private func onePageFrame(_ content: ContentDetailContent) -> some View {
        ZStack(alignment: .bottom) {
            ScrollView {
                VStack(spacing: Spacing.s0) {
                    if let cover = content.cover {
                        coverView(cover)
                    }
                    if content.cover == nil {
                        topNav(trailing: trailingOverflow(transparent: false), transparent: false)
                    }
                    lead.environment(\.pageBarTop, dockTop)
                    contentBody(content)
                    scrollFooter
                    Spacer(minLength: Self.room(over: content.dock))
                }
            }
            .scrollIndicators(.hidden)
            if let cover = content.cover {
                topNav(trailing: glassTrailing(cover.glassActions), transparent: true)
                    .frame(maxHeight: .infinity, alignment: .top)
            }
            // The dock would ride up on the keyboard and cover the text box being typed in (the Ask card).
            if !TextEditingState.shared.isEditing(in: sceneID) {
                stickyDock(content.dock)
            }
        }
    }

    /// A page on an iPad or a Duo: the one page, or the item in the main column (cover, title, details) with, beside
    /// it, a panel holding the numbers, the other person, the trust notes and the buttons, which stay at hand while the
    /// item scrolls. One tree either way: the item stays in the same scroll view (only the panel's parts move between
    /// it and the panel), the glass bar and the dock keep their places in the ZStack (the dock framed to the panel's
    /// width at its foot when beside). The panel starts past the Duo's fold.
    private func adaptiveFrame(_ content: ContentDetailContent, width: CGFloat, beside: Bool) -> some View {
        let panelWidth = TransactionalDetailPanel.panel(in: width, hinge: hinge)
        let foldGap = beside ? TransactionalDetailPanel.foldGap(in: width, hinge: hinge) : 0
        let showsDock = !TextEditingState.shared.isEditing(in: sceneID)
        return ZStack(alignment: .bottom) {
            HStack(spacing: Spacing.s0) {
                ScrollView {
                    VStack(spacing: Spacing.s0) {
                        if let cover = content.cover {
                            coverView(cover)
                        }
                        if content.cover == nil {
                            topNav(trailing: trailingOverflow(transparent: false), transparent: false)
                        }
                        VStack(spacing: Spacing.s0) {
                            // Beside, the dock lies over the panel alone.
                            lead.environment(\.pageBarTop, beside ? .infinity : dockTop)
                            contentBody(content, panelParts: !beside)
                            scrollFooter
                        }
                        // Beside the panel the item keeps a reading width, centred in a wide window.
                        .frame(maxWidth: beside ? TransactionalDetailPanel.itemReadingWidth : .infinity)
                        .frame(maxWidth: .infinity)
                        Spacer(minLength: beside ? Spacing.s10 : Self.room(over: content.dock))
                    }
                }
                .scrollIndicators(.hidden)
                if beside {
                    if foldGap > 0 {
                        // Over the Duo's fold: the panel starts past it.
                        Color.clear.frame(width: foldGap)
                    }
                    Divider().background(Theme.Color.appBorderSubtle)
                    ScrollView {
                        sidePanelParts(content)
                            .padding(.top, content.cover == nil ? Spacing.s4 : 60)
                            .padding(.bottom, Spacing.s4)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    // Room for the dock at the panel's foot.
                    .contentMargins(.bottom, showsDock ? dockHeight : 0, for: .scrollContent)
                    .frame(width: panelWidth)
                    .background(Theme.Color.appSurface)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("contentDetailSidePanel")
                }
            }
            if let cover = content.cover {
                topNav(trailing: glassTrailing(cover.glassActions), transparent: true)
                    .frame(maxHeight: .infinity, alignment: .top)
            }
            // The dock would ride up on the keyboard and cover the text box being typed in (the Ask card).
            if showsDock {
                stickyDock(content.dock)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { dockHeight = $0 }
                    .frame(width: beside ? panelWidth : nil)
                    .frame(maxWidth: .infinity, alignment: beside ? .trailing : .center)
            }
        }
    }

    /// Whether the page has the numbers, the other person or trust notes to put in the panel (an invoice has none).
    private func hasPanelParts(_ content: ContentDetailContent) -> Bool {
        !content.statStrip.isEmpty || content.counterparty != nil || !content.trustCapsules.isEmpty
    }

    /// The panel's parts: the numbers, the other person and the trust notes, as the one page shows them; the price where
    /// a page has none of them, so an invoice's total sits with its buttons.
    private func sidePanelParts(_ content: ContentDetailContent) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if !hasPanelParts(content), content.hero.priceLine != nil {
                priceBlock(content.hero, kind: content.kind)
                    .padding(.horizontal, Spacing.s5)
            }
            if !content.statStrip.isEmpty {
                statStrip(content.statStrip)
                    .padding(.horizontal, Spacing.s5)
            }
            if let counterparty = content.counterparty {
                counterpartySection(content, counterparty)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, 18)
            }
            if !content.trustCapsules.isEmpty {
                trustCapsuleWrap(content.trustCapsules)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, Spacing.s5)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Build the trailing-nav chrome: optional accessory (bookmark, …)
    /// followed by the overflow control. Returns `nil` when neither is
    /// wired, which short-circuits to the bare back-only top bar.
    @MainActor
    private func trailingOverflow(transparent: Bool) -> AnyView? {
        let overflow: AnyView? = overflowItems.isEmpty
            ? nil
            : AnyView(OverflowMenuButton(items: overflowItems, transparent: transparent))
        switch (topBarAccessory, overflow) {
        case (nil, nil):
            return nil
        case let (accessory?, nil):
            return accessory
        case let (nil, overflow?):
            return overflow
        case let (accessory?, overflow?):
            return AnyView(
                HStack(spacing: 4) {
                    accessory
                    overflow
                }
            )
        }
    }

    /// Trailing chrome for the cover-overlay (transparent) top bar:
    /// decorative glass action chips (share / bookmark) followed by any
    /// overflow menu. Falls back to the overflow-only control when no
    /// glass actions are wired.
    @MainActor
    private func glassTrailing(_ icons: [PantopusIcon]) -> AnyView? {
        guard !icons.isEmpty else { return trailingOverflow(transparent: true) }
        return AnyView(
            HStack(spacing: 4) {
                if let topBarAccessory {
                    topBarAccessory
                }
                ForEach(Array(icons.enumerated()), id: \.offset) { _, icon in
                    glassChip(icon)
                }
                if !overflowItems.isEmpty {
                    OverflowMenuButton(items: overflowItems, transparent: true)
                }
            }
            .accessibilityIdentifier("contentDetailGlassActions")
        )
    }

    /// One cover chip: a button when the host handles taps, else decoration.
    @MainActor @ViewBuilder
    private func glassChip(_ icon: PantopusIcon) -> some View {
        let active = activeGlassActions.contains(icon)
        let chip = Icon(icon, size: 18, strokeWidth: 2, color: active ? Theme.Color.primary600 : Theme.Color.appText)
            .frame(width: 36, height: 36)
            .background(Color.white.opacity(0.85))
            .clipShape(Circle())
        if let onGlassAction {
            Button { onGlassAction(icon) } label: { chip.pointerLift(cornerRadius: Radii.pill) }
                .buttonStyle(.plain)
                .accessibilityLabel(Self.glassActionLabel(icon, active: active))
                .accessibilityIdentifier("contentDetailGlassAction.\(icon.rawValue)")
                .background { glassDialogs?(icon) }
        } else {
            chip
        }
    }

    private static func glassActionLabel(_ icon: PantopusIcon, active: Bool) -> String {
        switch icon {
        case .share: "Share"
        case .bookmark: active ? "Saved — tap to remove" : "Save"
        default: icon.rawValue
        }
    }

    /// The page's body. `panelParts`: the numbers, the other person and the trust notes are in it (one page) or in
    /// the side panel instead.
    private func contentBody(_ content: ContentDetailContent, panelParts: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            heroBlock(content, showsPrice: panelParts || hasPanelParts(content))
            underTitle
            if panelParts, !content.statStrip.isEmpty {
                statStrip(content.statStrip)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, 18)
            }
            if panelParts, let counterparty = content.counterparty {
                counterpartySection(content, counterparty)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, 18)
            }
            ForEach(content.modules) { module in
                moduleView(module)
                    .padding(.top, 22)
            }
            if panelParts, !content.trustCapsules.isEmpty {
                trustCapsuleWrap(content.trustCapsules)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, Spacing.s5)
            }
        }
    }

    /// "Posted By" (a task) and the other person's card.
    private func counterpartySection(_ content: ContentDetailContent, _ counterparty: ContentDetailCounterparty) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if content.kind == .gig {
                Text("Posted By")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityIdentifier("contentDetailPostedByHeader")
            }
            counterpartyCard(counterparty)
        }
    }

    // MARK: - Top nav

    private func topNav(trailing: AnyView?, transparent: Bool) -> some View {
        HStack {
            Button(action: onBack) {
                Icon(.chevronLeft, size: 20, strokeWidth: 2.2, color: Theme.Color.appText)
                    .frame(width: 36, height: 36)
                    .background(transparent ? Color.white.opacity(0.85) : Color.clear)
                    .clipShape(Circle())
                    .pointerOnTopBarCircle(filled: transparent)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("contentDetailBackButton")
            .backHiddenBesideList()
            Spacer()
            if let trailing { trailing }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(transparent ? Color.clear : Theme.Color.appSurface)
        // On an iPad the bar runs the window's width: Back in its top-left corner, the actions in its top-right.
        .topBarSpansWindow()
    }

    // MARK: - Cover

    private func coverView(_ cover: ContentDetailCover) -> some View {
        ZStack(alignment: .bottom) {
            ZStack {
                LinearGradient(
                    colors: [cover.gradient.start, cover.gradient.end],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                .frame(height: 300)
                if let url = cover.imageUrl {
                    CachedAsyncImage(url: url) { phase in
                        switch phase {
                        case let .success(image):
                            image.resizable().aspectRatio(contentMode: .fill)
                        default:
                            Icon(cover.placeholderIcon, size: 56, strokeWidth: 1.6, color: .white.opacity(0.85))
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: 300)
                    .clipped()
                } else {
                    Icon(cover.placeholderIcon, size: 56, strokeWidth: 1.6, color: .white.opacity(0.85))
                        .frame(maxWidth: .infinity, maxHeight: 300)
                }
            }
            .grayscale(cover.sold ? 0.85 : 0)
            .brightness(cover.sold ? -0.06 : 0)
            if cover.sold {
                soldStamp
            }
            if cover.pageCount > 1 {
                HStack(spacing: 5) {
                    ForEach(0..<cover.pageCount, id: \.self) { i in
                        Capsule()
                            .fill(i == cover.activePage ? .white : .white.opacity(0.6))
                            .frame(width: i == cover.activePage ? 18 : 5, height: 5)
                    }
                }
                .padding(.bottom, 14)
            }
        }
        .frame(height: 280)
        .clipped()
        .accessibilityIdentifier("contentDetailCover")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(cover.sold ? "Sold" : "Photo")
    }

    /// Tilted "SOLD" stamp overlaid on the desaturated hero (listing sold).
    private var soldStamp: some View {
        Text("SOLD")
            .font(.system(size: 28, weight: .black))
            .kerning(4)
            .foregroundStyle(Theme.Color.error.opacity(0.92))
            .padding(.horizontal, 28)
            .padding(.vertical, 10)
            .background(Color.white.opacity(0.85))
            .overlay(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .stroke(Theme.Color.error.opacity(0.85), lineWidth: 3)
            )
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            .rotationEffect(.degrees(-12))
            .accessibilityIdentifier("contentDetailSoldStamp")
    }

    // MARK: - Hero

    @ViewBuilder
    private func heroBlock(_ content: ContentDetailContent, showsPrice: Bool) -> some View {
        if content.kind == .listing {
            listingHero(content, showsPrice: showsPrice)
        } else {
            standardHero(content, showsPrice: showsPrice)
        }
    }

    /// Gig + invoice ordering: status pill → mono ref → title → subtitle →
    /// price.
    private func standardHero(_ content: ContentDetailContent, showsPrice: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if let pill = content.statusPill {
                statusPillView(pill)
                    .padding(.top, Spacing.s1)
                    .padding(.leading, Spacing.s5)
            }
            if let monoId = content.hero.monoId {
                Text(monoId)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.leading, Spacing.s5)
                    .padding(.top, 10)
            }
            heroTitle(content.hero.title)
                .padding(.top, content.hero.monoId == nil ? 4 : 6)
            if content.hero.categoryChip != nil || content.hero.meta != nil {
                heroSubtitle(content.hero)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, 10)
            }
            if showsPrice, content.hero.priceLine != nil {
                priceBlock(content.hero, kind: content.kind)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, 18)
            }
        }
    }

    /// Listing ordering: optional sold pill (+ age meta) → price (struck +
    /// sale tag) → title → inline condition/pickup/distance pills.
    private func listingHero(_ content: ContentDetailContent, showsPrice: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if let pill = content.statusPill {
                HStack(spacing: 10) {
                    statusPillView(pill)
                    if let meta = content.hero.meta {
                        Text(meta)
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .padding(.top, Spacing.s1)
                .padding(.leading, Spacing.s5)
            }
            if showsPrice, content.hero.priceLine != nil {
                priceBlock(content.hero, kind: content.kind)
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, content.statusPill == nil ? 18 : 12)
            }
            heroTitle(content.hero.title)
                .padding(.top, 10)
            if !content.hero.inlinePills.isEmpty {
                FlowLayoutCompat(spacing: 6) {
                    ForEach(content.hero.inlinePills) { statusPillView($0) }
                }
                .padding(.horizontal, Spacing.s5)
                .padding(.top, 10)
            }
        }
    }

    private func heroTitle(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 22, weight: .bold))
            .foregroundStyle(Theme.Color.appText)
            .lineLimit(3)
            .padding(.horizontal, Spacing.s5)
            .accessibilityAddTraits(.isHeader)
    }

    private func priceBlock(_ hero: ContentDetailHero, kind: ContentDetailKind) -> some View {
        let priceColor: Color = {
            if hero.priceStrikethrough { return Theme.Color.appTextSecondary }
            if hero.priceTone == .success { return Theme.Color.success }
            return kind == .listing ? Theme.Color.primary600 : Theme.Color.appText
        }()
        return HStack(alignment: hero.priceCheckDisc ? .center : .lastTextBaseline, spacing: Spacing.s2) {
            Text(hero.priceLine ?? "")
                .font(.system(size: 32, weight: .heavy).monospacedDigit())
                .strikethrough(hero.priceStrikethrough, color: Theme.Color.appTextSecondary)
                .foregroundStyle(priceColor)
            if let saleTag = hero.saleTag {
                Text(saleTag)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.success)
            }
            if hero.priceCheckDisc {
                ZStack {
                    Circle().fill(Theme.Color.successSolid).frame(width: 28, height: 28)
                    Icon(.check, size: 15, strokeWidth: 3, color: .white)
                }
                .accessibilityHidden(true)
            }
            if let note = hero.priceNote {
                Text(note)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            if hero.saleTag == nil, let caption = hero.priceCaption {
                Text(caption)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let trailing = hero.priceTrailingLabel {
                Spacer(minLength: Spacing.s2)
                Text(trailing)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .modifier(ReadOutAs(words: hero.priceSpoken))
    }

    private func heroSubtitle(_ hero: ContentDetailHero) -> some View {
        HStack(spacing: Spacing.s2) {
            if let chip = hero.categoryChip {
                Text(chip.label.uppercased())
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(chip.category.color)
                    .padding(.horizontal, Spacing.s2)
                    .padding(.vertical, 2)
                    .background(chip.category.color.opacity(0.12))
                    .clipShape(Capsule())
            }
            if let meta = hero.meta {
                Text(meta)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }

    private func statusPillView(_ pill: ContentDetailPill) -> some View {
        HStack(spacing: 5) {
            if let icon = pill.icon {
                Icon(icon, size: 11, strokeWidth: 2.4, color: pillForeground(pill.tone))
            }
            Text(pill.label)
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(pillForeground(pill.tone))
        }
        .padding(.horizontal, 10)
        .padding(.vertical, Spacing.s1)
        .background(pillBackground(pill.tone))
        .clipShape(Capsule())
    }

    private func pillForeground(_ tone: ContentDetailPill.Tone) -> Color {
        switch tone {
        case .info: Theme.Color.primary700
        case .success: Theme.Color.success
        case .warning: Theme.Color.warning
        case .business: Theme.Color.business
        case .neutral: Theme.Color.appTextSecondary
        case .error: Theme.Color.error
        }
    }

    private func pillBackground(_ tone: ContentDetailPill.Tone) -> Color {
        switch tone {
        case .info: Theme.Color.primary50
        case .success: Theme.Color.successBg
        case .warning: Theme.Color.warningBg
        case .business: Theme.Color.businessBg
        case .neutral: Theme.Color.appSurfaceSunken
        case .error: Theme.Color.errorBg
        }
    }

    // MARK: - Stat strip

    private func statStrip(_ stats: [ContentDetailStat]) -> some View {
        HStack(spacing: Spacing.s0) {
            ForEach(Array(stats.enumerated()), id: \.element.id) { index, stat in
                VStack(spacing: 2) {
                    Text(stat.top)
                        .font(.system(size: 13.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(stat.bottom)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .frame(maxWidth: .infinity)
                if index < stats.count - 1 {
                    Divider()
                        .frame(width: 1, height: 28)
                        .background(Color.black.opacity(0.10))
                }
            }
        }
        .padding(10)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("contentDetailStatStrip")
    }

    // MARK: - Counterparty

    private func counterpartyCard(_ party: ContentDetailCounterparty) -> some View {
        HStack(spacing: Spacing.s3) {
            counterpartyIdentity(party)
            Spacer(minLength: Spacing.s0)
            if party.showsMessageButton, let onMessage = onMessageCounterparty {
                Button(action: onMessage) {
                    Icon(.messageCircle, size: 16, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                        .frame(width: 36, height: 36)
                        .background(Theme.Color.primary50)
                        .clipShape(Circle())
                        .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Message")
                .accessibilityIdentifier("contentDetailCounterpartyMessage")
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceSunken)
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityIdentifier("contentDetailCounterparty")
    }

    /// The counterparty's photo, name and trust line, which open their profile when there is one to open.
    @ViewBuilder
    private func counterpartyIdentity(_ party: ContentDetailCounterparty) -> some View {
        let identity = HStack(spacing: Spacing.s3) {
            AvatarView(initials: party.initials, verified: party.verified, size: 44, imageUrl: party.avatarUrl)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(party.displayName)
                        .font(.system(size: 13.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    if let kind = party.identityKind {
                        identityChip(kind)
                    }
                }
                HStack(spacing: Spacing.s1) {
                    if let rating = party.rating {
                        Icon(.star, size: 10, color: Theme.Color.warning)
                        Text(String(format: "%.1f", rating))
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    if let trailing = party.trailing {
                        Text(party.rating == nil ? trailing : " · \(trailing)")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
            }
        }
        if let userId = party.userId, let onOpenCounterparty {
            Button { onOpenCounterparty(userId) } label: {
                identity.contentShape(Rectangle()).pointerRowHover(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens \(party.displayName)'s profile")
            .accessibilityIdentifier("contentDetailCounterpartyProfile")
        } else {
            identity
        }
    }

    private func identityChip(_ kind: String) -> some View {
        let label = kind == "business" ? "Business" : "Personal"
        let bg: Color = kind == "business" ? Theme.Color.businessBg : Theme.Color.primary50
        let fg: Color = kind == "business" ? Theme.Color.business : Theme.Color.primary700
        return HStack(spacing: 3) {
            Icon(kind == "business" ? .shieldCheck : .user, size: 8, strokeWidth: 2.6, color: fg)
            Text(label.uppercased())
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(fg)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 1)
        .background(bg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xs, style: .continuous))
    }

    // MARK: - Modules

    @ViewBuilder
    // swiftlint:disable:next cyclomatic_complexity
    private func moduleView(_ module: ContentDetailModule) -> some View {
        switch module {
        case let .description(m):
            sectionCard(title: m.title, icon: m.icon) {
                Text(m.body)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineSpacing(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        case let .included(m):
            sectionCard(title: m.title, icon: .listChecks) {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    ForEach(m.rows) { row in
                        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                            Icon(row.isPosters ? .home : .check, size: 13, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
                                .accessibilityHidden(true)
                            Text(row.label)
                                .font(.system(size: 13.5))
                                .foregroundStyle(Theme.Color.appTextStrong)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("gigDetail.included")
            }
        case let .facts(m):
            sectionCard(title: m.title, icon: nil) { GigFactsList(facts: m) }
        case let .detailRow(m):
            sectionCard(title: m.title, icon: m.sectionIcon) {
                opensMaps(m.mapsAddress) { detailRow(m) }
                    .background(Theme.Color.appSurfaceSunken)
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        case let .captionedText(m):
            sectionCard(title: m.title, icon: m.icon) {
                Text(m.label)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        case let .twoStop(m):
            sectionCard(title: m.title, icon: m.icon) {
                twoStopCard(m.stops)
            }
        case let .capsuleRow(m):
            FlowLayoutCompat(spacing: 6) {
                ForEach(m.capsules) { statusPillView($0) }
            }
            .padding(.horizontal, Spacing.s5)
        case let .detailsGrid(m):
            sectionCard(title: m.title, icon: m.icon) {
                detailsGrid(m.rows)
            }
        case let .callout(m):
            calloutCard(m)
                .padding(.horizontal, Spacing.s5)
        case let .photoStrip(m):
            sectionCard(title: m.title, icon: m.icon, sub: m.countLabel) {
                HStack(spacing: Spacing.s2) {
                    ForEach(m.tiles) { tile in
                        photoTile(tile)
                    }
                }
            }
        case let .similarItems(m):
            sectionCard(title: m.title, icon: nil, sub: m.sub) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(m.items) { item in
                            VStack(alignment: .leading, spacing: 6) {
                                LinearGradient(
                                    colors: [item.gradient.start, item.gradient.end],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                                .frame(width: 120, height: 120)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                Text(item.title)
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(Theme.Color.appText)
                                    .lineLimit(1)
                                Text(item.price)
                                    .font(.system(size: 12, weight: .bold))
                                    .foregroundStyle(Theme.Color.primaryInk)
                            }
                            .frame(width: 120)
                        }
                    }
                }
            }
        case let .bids(m):
            sectionCard(title: m.title, icon: nil, sub: m.sub) {
                bidsTable(m.bids)
            }
        case let .locationMap(m):
            ContentDetailLocationMapView(map: m)
        case let .standing(m):
            DealCard(title: m.title, line: m.line, tone: m.waits ? .warning : .plain, identifier: "gigDetail.reserved")
                .padding(.horizontal, Spacing.s5)
        case .fromTo, .lineItems, .summary:
            invoiceModuleView(module)
        }
    }

    /// Invoice-only modules, split out to keep `moduleView`'s cyclomatic
    /// complexity under the SwiftLint threshold.
    @ViewBuilder
    private func invoiceModuleView(_ module: ContentDetailModule) -> some View {
        switch module {
        case let .fromTo(m):
            HStack(spacing: Spacing.s2) {
                partyCard(m.from)
                partyCard(m.to)
            }
            .padding(.horizontal, Spacing.s5)
        case let .lineItems(m):
            sectionCard(title: m.title, icon: m.icon) {
                lineItemsTable(m)
            }
        case let .summary(m):
            summaryCard(m)
                .padding(.horizontal, Spacing.s5)
        default:
            EmptyView()
        }
    }

    /// One photo-strip square. Renders the real attachment when the tile
    /// carries a URL, falling back to the deterministic gradient + glyph
    /// while it loads or when there is no image.
    private func photoTile(_ tile: ContentDetailPhotoTile) -> some View {
        LinearGradient(
            colors: [tile.gradient.start, tile.gradient.end],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        .aspectRatio(1, contentMode: .fit)
        .overlay {
            if let url = tile.imageURL {
                CachedAsyncImage(url: url) { phase in
                    if case let .success(image) = phase {
                        image.resizable().scaledToFill()
                    } else {
                        Icon(tile.icon, size: 24, strokeWidth: 1.8, color: .white.opacity(0.9))
                    }
                }
            } else {
                Icon(tile.icon, size: 24, strokeWidth: 1.8, color: .white.opacity(0.9))
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func sectionCard(
        title: String,
        icon: PantopusIcon?,
        sub: String? = nil,
        @ViewBuilder content: () -> some View
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(spacing: 6) {
                if let icon { Icon(icon, size: 13, color: Theme.Color.appTextSecondary) }
                Text(title.uppercased())
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .kerning(1.2)
                if let sub {
                    Text("· \(sub)")
                        .font(.system(size: 10))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            content()
        }
        .padding(.horizontal, Spacing.s5)
    }

    private func bidsTable(_ rows: [ContentDetailBidRow]) -> some View {
        VStack(spacing: Spacing.s0) {
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, bid in
                if let userId = bid.userId, let onOpenCounterparty {
                    Button { onOpenCounterparty(userId) } label: {
                        bidRow(bid).contentShape(Rectangle()).pointerRowHover(cornerRadius: Radii.md)
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityHint("Opens \(bid.displayName)'s profile")
                    .accessibilityIdentifier("contentDetailBidProfile")
                } else {
                    bidRow(bid)
                }
                if index < rows.count - 1 {
                    Divider().background(Theme.Color.appBorder.opacity(0.5))
                }
            }
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func bidLine(@ViewBuilder content: () -> some View) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6, content: content)
                .fixedSize(horizontal: true, vertical: false)
            VStack(alignment: .leading, spacing: 1, content: content)
        }
    }

    private func bidRow(_ bid: ContentDetailBidRow) -> some View {
        let amountColor: Color = bid.won ? Theme.Color.success : (bid.dimmed ? Theme.Color.appTextSecondary : Theme.Color.primary600)
        return HStack(spacing: 10) {
            AvatarView(initials: bid.initials, verified: bid.verified, size: 36)
            VStack(alignment: .leading, spacing: 1) {
                bidLine {
                    Text(bid.displayName)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.Color.appText)
                    if bid.won {
                        bidTagPill("Picked", foreground: Theme.Color.success, background: Theme.Color.successBg)
                    } else if let tag = bid.tag {
                        bidTagPill(tag, foreground: Theme.Color.primaryInkStrong, background: Theme.Color.primary50)
                    }
                    if bid.verified { Text("Verified home") }
                }
                bidLine {
                    if let count = bid.paidTaskCount, count >= 0 {
                        Text(count == 0 ? "New here" : "\(count) completed \(count == 1 ? "job" : "jobs")")
                    }
                    if let rating = bid.ratingLine, let reviews = bid.reviewCount, reviews > 0 {
                        HStack(spacing: Spacing.s1) {
                            Icon(.star, size: 9, color: Theme.Color.warning)
                            Text("\(rating) (\(reviews) \(reviews == 1 ? "review" : "reviews"))")
                        }
                    }
                }
            }
            .font(.caption2.weight(.medium))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(bid.amount)
                .font(.subheadline.bold())
                .layoutPriority(1)
                .strikethrough(bid.dimmed)
                .foregroundStyle(amountColor)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .background(bid.won ? Theme.Color.successBg : Color.clear)
        .opacity(bid.dimmed ? 0.55 : 1)
    }

    private func bidTagPill(_ text: String, foreground: Color, background: Color) -> some View {
        Text(text.uppercased())
            .font(.system(size: 9, weight: .bold))
            .foregroundStyle(foreground)
            .padding(.horizontal, 5)
            .padding(.vertical, 1)
            .background(background)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xs, style: .continuous))
    }

    // MARK: - Two-stop / details grid / callout

    private func detailRow(_ row: ContentDetailDetailRow) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(row.rowIcon, size: 14, color: Theme.Color.primaryInk)
            Text(row.label)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s2)
            if let trailing = row.trailing {
                Text(trailing)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if row.mapsAddress != nil { openInMapsLabel }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
    }

    /// Seen beside an address; VoiceOver hears it as the row's hint.
    private var openInMapsLabel: some View {
        Text("Open in Maps")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(Theme.Color.primaryInk)
            .fixedSize()
            .accessibilityHidden(true)
    }

    /// A row that shows the way to its address in a maps app; without an address it stays as it is.
    @ViewBuilder
    private func opensMaps(_ address: String?, @ViewBuilder row: () -> some View) -> some View {
        if let address, !address.isEmpty {
            let row = row()
            MapsAsk { ask in
                Button { ask(.words(address)) } label: {
                    row.frame(minHeight: 44).contentShape(Rectangle()).pointerRowHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint("Asks which maps app to open")
                .accessibilityIdentifier("contentDetailOpenInMaps")
            }
        } else {
            row()
        }
    }

    private func twoStopCard(_ stops: [ContentDetailTwoStop.Stop]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(stops.enumerated()), id: \.element.id) { index, stop in
                opensMaps(stop.address) {
                    HStack(spacing: Spacing.s2) {
                        Text(stop.letter)
                            .font(.system(size: 9, weight: .heavy))
                            .foregroundStyle(stop.tone == .primary ? Theme.Color.primaryInkStrong : Theme.Color.success)
                            .frame(width: 14, height: 14)
                            .background(stop.tone == .primary ? Theme.Color.primary100 : Theme.Color.successBg)
                            .clipShape(Circle())
                        Text(stop.address)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: Spacing.s2)
                        if let distance = stop.distance {
                            Text(distance)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        openInMapsLabel
                    }
                }
                if index < stops.count - 1 {
                    Rectangle()
                        .fill(Theme.Color.appBorder)
                        .frame(width: 1, height: 10)
                        .padding(.leading, 6)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .background(Theme.Color.appSurfaceMuted)
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func detailsGrid(_ rows: [ContentDetailDetailsGrid.Row]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(rows) { row in
                HStack(alignment: .top, spacing: Spacing.s4) {
                    Text(row.key)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(width: 96, alignment: .leading)
                    Text(row.value)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func calloutCard(_ callout: ContentDetailCallout) -> some View {
        Group {
            switch callout.style {
            case .banner: calloutBanner(callout)
            case .empty: calloutEmpty(callout)
            }
        }
        .accessibilityIdentifier("contentDetailCallout_\(callout.identifier)")
    }

    private func calloutBanner(_ callout: ContentDetailCallout) -> some View {
        HStack(spacing: 10) {
            calloutIconDisc(callout.iconTone, icon: callout.icon)
            VStack(alignment: .leading, spacing: 1) {
                Text(callout.title)
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundStyle(callout.tone == .success ? Theme.Color.success : Theme.Color.appText)
                if let subtitle = callout.subtitle {
                    Text(subtitle)
                        .font(.system(size: 11, weight: .medium, design: callout.subtitleMono ? .monospaced : .default))
                        .foregroundStyle(callout.tone == .success ? Theme.Color.success : Theme.Color.appTextSecondary)
                }
            }
            Spacer(minLength: Spacing.s2)
            if let action = callout.trailingActionLabel {
                Text(action)
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .padding(.horizontal, Spacing.s3)
                    .frame(height: 30)
                    .background(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .background(calloutBackground(callout.tone))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(callout.tone == .success ? Theme.Color.success.opacity(0.4) : Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func calloutEmpty(_ callout: ContentDetailCallout) -> some View {
        VStack(spacing: Spacing.s1) {
            calloutIconDisc(callout.iconTone, icon: callout.icon, size: 42)
                .padding(.bottom, Spacing.s1)
            Text(callout.title)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            if let subtitle = callout.subtitle {
                Text(subtitle)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 240)
            }
            if let footer = callout.footerPill {
                HStack(spacing: 5) {
                    Icon(.eye, size: 11, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                    Text(footer)
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, Spacing.s1)
                .background(Theme.Color.appSurface)
                .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                .clipShape(Capsule())
                .padding(.top, Spacing.s2)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 18)
        .padding(.vertical, 20)
        .background(Theme.Color.appSurfaceMuted)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.appBorder, style: StrokeStyle(lineWidth: 1.5, dash: [5]))
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func calloutBackground(_ tone: ContentDetailCallout.Tone) -> Color {
        switch tone {
        case .success: Theme.Color.successBg
        case .neutral, .dashed: Theme.Color.appSurfaceMuted
        }
    }

    @ViewBuilder
    private func calloutIconDisc(_ tone: ContentDetailCallout.IconTone, icon: PantopusIcon, size: CGFloat = 30) -> some View {
        switch tone {
        case .success:
            ZStack {
                Circle().fill(Theme.Color.successSolid)
                Icon(icon, size: size * 0.5, strokeWidth: 2.6, color: .white)
            }
            .frame(width: size, height: size)
        case .successOutline:
            ZStack {
                Circle().fill(Theme.Color.appSurface)
                    .overlay(Circle().stroke(Theme.Color.success, lineWidth: 1.5))
                Icon(icon, size: size * 0.47, strokeWidth: 2.4, color: Theme.Color.success)
            }
            .frame(width: size, height: size)
        case .primary:
            ZStack {
                Circle().fill(Theme.Color.primary50)
                Icon(icon, size: size * 0.47, strokeWidth: 2, color: Theme.Color.primaryInk)
            }
            .frame(width: size, height: size)
        }
    }

    private func partyCard(_ party: ContentDetailParty) -> some View {
        let accentColor: Color = switch party.accent {
        case .business: Theme.Color.business
        case .personal: Theme.Color.primary600
        case .neutral: Theme.Color.appTextSecondary
        }
        return VStack(alignment: .leading, spacing: 6) {
            Text(party.label.uppercased())
                .font(.system(size: 9, weight: .bold))
                .foregroundStyle(Theme.Color.appTextMuted)
                .kerning(1.2)
            Text(party.name)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            HStack(spacing: 3) {
                Circle().fill(accentColor).frame(width: 6, height: 6)
                Text(party.sub)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(accentColor)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func lineItemsTable(_ module: ContentDetailLineItems) -> some View {
        VStack(spacing: Spacing.s0) {
            HStack {
                Text("Item")
                Text("Qty")
                    .frame(width: 36, alignment: .center)
                Text("Unit")
                    .frame(width: 60, alignment: .trailing)
                Text("Total")
                    .frame(width: 60, alignment: .trailing)
            }
            .font(.system(size: 9, weight: .bold))
            .foregroundStyle(Theme.Color.appTextMuted)
            .kerning(0.8)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurfaceMuted)
            ForEach(Array(module.rows.enumerated()), id: \.element.id) { _, row in
                HStack(spacing: Spacing.s0) {
                    Text(row.item)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.Color.appText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(row.qty)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(width: 36, alignment: .center)
                    Text(row.unit)
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .frame(width: 60, alignment: .trailing)
                    Text(row.total)
                        .font(.system(size: 12, weight: .semibold).monospacedDigit())
                        .foregroundStyle(Theme.Color.appText)
                        .frame(width: 60, alignment: .trailing)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 10)
                Divider().background(Theme.Color.appBorder.opacity(0.5))
            }
            if !module.fees.isEmpty || module.totalValue != nil {
                lineItemsFooter(module)
            }
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    /// Fees / tax block + grand-total row, rendered in the muted footer of
    /// the line-items card per the A09.4 design.
    private func lineItemsFooter(_ module: ContentDetailLineItems) -> some View {
        VStack(spacing: Spacing.s0) {
            ForEach(module.fees) { fee in
                HStack {
                    Text(fee.label)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextStrong)
                    Spacer()
                    Text(fee.value)
                        .font(.system(size: 12, weight: .medium).monospacedDigit())
                        .foregroundStyle(Theme.Color.appTextStrong)
                }
                .padding(.vertical, 4)
            }
            if let totalValue = module.totalValue {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1).padding(.vertical, Spacing.s1)
                HStack(alignment: .lastTextBaseline) {
                    Text(module.totalLabel ?? "Total")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Spacer()
                    Text(totalValue)
                        .font(.system(size: 16, weight: .heavy).monospacedDigit())
                        .foregroundStyle(module.totalTone == .success ? Theme.Color.success : Theme.Color.primaryInk)
                }
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurfaceMuted)
    }

    private func summaryCard(_ summary: ContentDetailSummary) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(summary.rows) { row in
                HStack {
                    Text(row.label)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.Color.appTextStrong)
                    Spacer()
                    Text(row.value)
                        .font(.system(size: 13, weight: .medium).monospacedDigit())
                        .foregroundStyle(Theme.Color.appTextStrong)
                }
            }
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1).padding(.vertical, 2)
            HStack(alignment: .lastTextBaseline) {
                Text(summary.totalLabel)
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
                Text(summary.totalValue)
                    .font(.system(size: 16, weight: .bold).monospacedDigit())
                    .foregroundStyle(summary.totalTone == .success ? Theme.Color.success : Theme.Color.primaryInk)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.appSurfaceSunken)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    // MARK: - Trust capsules

    private func trustCapsuleWrap(_ capsules: [ContentDetailTrustCapsule]) -> some View {
        FlowLayoutCompat(spacing: 6) {
            ForEach(capsules) { capsule in
                statusPillView(capsule)
            }
        }
    }

    // MARK: - Sticky dock

    private func stickyDock(_ dock: ContentDetailDock) -> some View {
        VStack(spacing: Spacing.s0) {
            dockButtons(dock)
            if let quiet = dock.quiet {
                Button(action: onQuietAction) {
                    Text(quiet.label)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!quiet.enabled)
                .accessibilityIdentifier("contentDetailDockQuiet")
            }
            if let note = dock.quietNote {
                Text(note)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("contentDetailDockQuietNote")
            }
        }
        // On a big screen the buttons keep a button row's width, centered under the page; half folded like a book,
        // on one side of the iPhone Duo's fold. The bar's material still runs the whole width.
        .padBottomActionWidth()
        .besideFold()
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .padding(.bottom, dock.quiet == nil ? Spacing.s6 : Spacing.s3)
        .frame(maxWidth: .infinity)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minY } action: { dockTop = $0 }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("contentDetailDock")
    }

    private func dockButtons(_ dock: ContentDetailDock) -> some View {
        HStack(spacing: 10) {
            if dock.primaryLeads { primaryButton(dock.primary) }
            if let secondary = dock.secondary { secondaryButton(secondary, fills: !dock.showsPrimary) }
            if dock.showsPrimary, !dock.primaryLeads { primaryButton(dock.primary) }
        }
    }

    private func secondaryButton(_ secondary: ContentDetailDockButton, fills: Bool) -> some View {
        Button(action: { onSecondaryAction?() }) {
            HStack(spacing: 6) {
                if let icon = secondary.icon {
                    Icon(icon, size: 15, strokeWidth: 2.2, color: Theme.Color.appText)
                }
                Text(secondary.label)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
            }
            .padding(.horizontal, 18)
            .frame(maxWidth: fills ? .infinity : nil)
            .frame(height: 48)
            .background(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("contentDetailDockSecondary")
        .background { secondaryDialogs?() }
    }

    private func primaryButton(_ button: ContentDetailDockButton) -> some View {
        Button(action: { if button.enabled { onPrimaryAction() } }) {
            HStack(spacing: 6) {
                if let icon = button.icon {
                    Icon(
                        icon,
                        size: 16,
                        strokeWidth: 2.2,
                        color: button.enabled ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary
                    )
                }
                Text(button.label)
                    .font(.system(size: 14.5, weight: .bold))
                    .foregroundStyle(button.enabled ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 48)
            .background(button.enabled ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(button.enabled ? Color.clear : Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .shadow(
                color: button.enabled ? Theme.Color.primary600.opacity(0.30) : Color.clear,
                radius: 8,
                x: 0,
                y: 6
            )
            .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .disabled(!button.enabled)
        .accessibilityIdentifier("contentDetailDockPrimary")
    }
}

/// Reads the whole out in other words than it is written; as it stands without them.
private struct ReadOutAs: ViewModifier {
    let words: String?

    func body(content: Content) -> some View {
        if let words {
            content.accessibilityElement(children: .ignore).accessibilityLabel(words)
        } else {
            content
        }
    }
}

/// The widths of a task, listing or invoice page's side panel.
enum TransactionalDetailPanel {
    /// The narrowest page that holds the item beside the panel: the width that holds two columns anywhere.
    @MainActor static var minimumWidth: CGFloat {
        WideLayout.minimumScreenWidth
    }

    /// The item's widest beside the panel: Apple's reading width, centred in the rest of a wide window.
    static let itemReadingWidth: CGFloat = 672

    /// The panel: a phone's width, a little more on a big window; past the Duo's fold where it runs down the page.
    /// Whichever side the Duo's tab strip is on: 455 or 371 pt are left of the fold, and the item reads in both.
    static func panel(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        if let hinge, hinge.minX >= 360, width - hinge.maxX >= 320 {
            return width - hinge.maxX
        }
        return width >= 1100 ? 400 : 360
    }

    /// The room between the item and a panel that starts past the Duo's fold: the fold itself; none elsewhere.
    static func foldGap(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        guard let hinge, panel(in: width, hinge: hinge) == width - hinge.maxX else { return 0 }
        return hinge.maxX - hinge.minX
    }
}

// MARK: - Avatar + Flow layout

private struct AvatarView: View {
    let initials: String
    let verified: Bool
    let size: CGFloat
    var imageUrl: URL?

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Group {
                if let imageUrl {
                    CachedAsyncImage(url: imageUrl) { phase in
                        switch phase {
                        case let .success(image):
                            image.resizable().scaledToFill()
                        default:
                            initialsCircle
                        }
                    }
                } else {
                    initialsCircle
                }
            }
            .frame(width: size, height: size)
            .clipShape(Circle())
            if verified {
                ZStack {
                    Circle()
                        .fill(Theme.Color.primary600)
                        .frame(width: size * 0.36, height: size * 0.36)
                        .overlay(Circle().stroke(Color.white, lineWidth: 2))
                    Icon(.check, size: size * 0.18, strokeWidth: 3, color: .white)
                }
                .offset(x: 2, y: 2)
            }
        }
    }

    private var initialsCircle: some View {
        Circle()
            .fill(Theme.Color.primarySolid)
            .overlay(
                Text(initials)
                    .font(.system(size: size * 0.36, weight: .bold))
                    .foregroundStyle(.white)
            )
    }
}

/// Minimal flow-layout shim using `Layout` (iOS 16+) so the shell can
/// wrap an unknown number of trust capsules without adding a third-party
/// package.
private struct FlowLayoutCompat: Layout {
    let spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var lineHeight: CGFloat = 0
        for sub in subviews {
            let size = sub.sizeThatFits(.unspecified)
            if x + size.width > maxWidth {
                x = 0
                y += lineHeight + spacing
                lineHeight = 0
            }
            x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
        }
        return CGSize(width: maxWidth, height: y + lineHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        var x: CGFloat = bounds.minX
        var y: CGFloat = bounds.minY
        var lineHeight: CGFloat = 0
        for sub in subviews {
            let size = sub.sizeThatFits(.unspecified)
            if x + size.width > bounds.maxX {
                x = bounds.minX
                y += lineHeight + spacing
                lineHeight = 0
            }
            sub.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
        }
    }
}

// MARK: - Overflow menu

/// Trailing top-bar overflow ("...") menu. Renders nothing when the
/// items list is empty so the bare back-only top bar still hits the
/// same layout. The transparent variant matches the cover-overlay
/// chrome — same white-fill chip used for the back button.
private struct OverflowMenuButton: View {
    let items: [ContentDetailOverflowItem]
    let transparent: Bool

    var body: some View {
        Menu {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                Button(role: item.role) {
                    item.action()
                } label: {
                    Text(item.label)
                }
                .accessibilityIdentifier(item.identifier)
            }
        } label: {
            Icon(.moreVertical, size: 20, strokeWidth: 2.2, color: Theme.Color.appText)
                .frame(width: 36, height: 36)
                .background(transparent ? Color.white.opacity(0.85) : Color.clear)
                .clipShape(Circle())
                .pointerOnTopBarCircle(filled: transparent)
        }
        .accessibilityLabel("More actions")
        .accessibilityIdentifier("contentDetailOverflowMenu")
    }
}

private extension View {
    /// The iPad pointer on a top bar's circle: one drawn over the cover (`filled`) lifts, a bare icon is highlighted.
    @ViewBuilder
    func pointerOnTopBarCircle(filled: Bool) -> some View {
        if filled {
            pointerLift(cornerRadius: Radii.pill)
        } else {
            pointerHighlight(cornerRadius: Radii.pill)
        }
    }
}
