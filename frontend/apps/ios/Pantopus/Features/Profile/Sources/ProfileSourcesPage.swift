//
//  ProfileSourcesPage.swift
//  Pantopus
//
//  A person's profile with sources (SPEC §5 phase 1, boards 1–4, 7, 12, 13):
//  the full-width header (the sky runs up under the status bar and the top
//  bar), then the tabs (first name, Work, Record) that stay under the top bar
//  as the page scrolls, then the picked tab: the first one opens with its lead
//  blocks (Says, Known for, You and, doors) and your own tips. A tab with
//  nothing isn't sent; with one tab left there is no tab bar. The top bar
//  floats over the sky as round glass buttons and turns solid once the sky
//  has gone under it. The rest comes from `PublicProfileView`, as today.
//

import SwiftUI

struct ProfileSourcesPage<Actions: View, OwnerTop: View, OwnerBottom: View>: View {
    let content: ProfileSourcesContent
    @Bindable var model: ProfilePageModel
    let avatarColor: ProfileAvatarColor
    let context: ProfileBlockContext
    /// Back or ✕ (the profile cover); nil in a preview, whose banner has Done.
    let leading: ProfileTopBar.Leading?
    let onBack: @MainActor () -> Void
    /// The top bar's Share: the share sheet with parts on your own page, the link on anyone else's.
    let onShare: (@MainActor () -> Void)?
    /// ⋯: follow, block, report and the rest, as today.
    let onMore: (@MainActor () -> Void)?
    let moreLabel: String
    /// What Share and ⋯ open, drawn behind them: a bubble at the button on an iPad. Nil where the page has it.
    var shareSheet: AnyView?
    var moreDialog: AnyView?
    /// A tap on the top of the page: the picture there, or setting one up on your own page. Nil where there is nothing
    /// to open.
    var onOpenCover: ((ProfileCoverTop) -> Void)?
    /// "Shake hands" in the top bar, while the server offers it (a verified home, the switch on); nil otherwise.
    var onShakeHands: (@MainActor () -> Void)?
    var shakeHandsLabel = "Shake hands"
    var onRefresh: (@MainActor () async -> Void)?
    /// Your own page: today's portfolio (add, open, delete), on Work, or on the first tab while there is no Work.
    var onManagePieces: (@MainActor () -> Void)?
    /// Your own page on a server with pieces (phase 2): the editor, pushed, for a new piece or one started from a job.
    var onEditPiece: (@MainActor (ProfilePieceEditorStart) -> Void)?
    var onOpenSaved: (@MainActor (String?) -> Void)?
    @ViewBuilder let actions: () -> Actions
    /// Your own page: the tips only you see, on the first tab after its lead blocks.
    @ViewBuilder let ownerTop: () -> OwnerTop
    /// Your own page: your month, Your account and Log out, at the foot.
    @ViewBuilder let ownerBottom: () -> OwnerBottom

    @State private var headerGone = false
    /// The tabs have scrolled up under the top bar: a copy stays drawn there.
    @State private var tabsPinned = false
    /// The blocks have scrolled up under the tabs, their first card's title with them.
    @State private var blocksTopGone = false
    /// The status bar's height: the page runs up under it, and so does the sky.
    @State private var topInset: CGFloat = 0
    /// The top bar's own height, below the status bar.
    @State private var barHeight: CGFloat = 52
    /// Where the header's top is now in the scroll view (0 at rest, negative as the page scrolls up).
    @State private var headerTop: CGFloat = 0
    /// The page's width, for whether its blocks go in two columns, and the open Duo's fold where it runs down it.
    @State private var pageWidth: CGFloat = 0
    @State private var hinge: PlaceHinge?
    /// The profile's reading width, grown with the text size as the profile's column is: the tabs keep it.
    @ScaledMetric(relativeTo: .body) private var readingWidth: CGFloat = ProfileWidth.reading
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    private static var tabsAnchor: String {
        "profileSourcesTabsAnchor"
    }

    private static var topAnchor: String {
        "profileSourcesTopAnchor"
    }

    /// The first tab's opening run: drawn above the tabs, as board 1 does.
    private static func isLead(_ block: ProfilePageBlockDTO) -> Bool {
        switch block.content {
        case .notice, .cards, .linesForYou, .wall, .says, .knownFor, .knownForWrite, .knownForHidden, .inCommon, .doors: true
        case .lines: block.id == "key_lines"
        default: false
        }
    }

    private var person: ProfileSourcesTab? {
        content.tab(.person)
    }

    /// `key_lines` sits inside the header card. Only the owner's notices come before it.
    private var keyLines: [ProfilePageLineDTO] {
        let lead = person?.blocks.prefix { Self.isLead($0) }
        guard let key = lead?.first(where: { $0.id == "key_lines" }), case let .lines(lines, _) = key.content else { return [] }
        return lines
    }

    private var leadBlocks: [ProfilePageBlockDTO] {
        guard let blocks = person?.blocks else { return [] }
        let lead = Array(blocks.prefix { Self.isLead($0) })
        return lead.filter { $0.id != "key_lines" }
    }

    /// The wall sits flush under the tabs when nothing of the owner's waits above it.
    private var opensWithWall: Bool {
        guard onFirstTab, case .wall = leadBlocks.first?.content else { return false }
        return true
    }

    private func tabBlocks(_ tab: ProfileSourcesTab) -> [ProfilePageBlockDTO] {
        guard tab.key == .person else { return tab.blocks }
        return Array(tab.blocks.drop { Self.isLead($0) })
    }

    private var selected: ProfileSourcesTab? {
        content.tab(model.selectedTab) ?? content.tabs.first
    }

    /// A preview has its own banner with Done, and nothing else to put in a bar.
    private var hasBar: Bool {
        leading != nil || onShare != nil || onMore != nil || onShakeHands != nil
    }

    /// The room the status bar and the top bar take over the page.
    private var topRoom: CGFloat {
        hasBar ? topInset + barHeight : 0
    }

    private var sky: ProfileSky? {
        content.header.place.map { ProfileSky($0.sky) }
    }

    private var hasBand: Bool {
        sky != nil || content.header.cover != nil
    }

    private var belowBar: CGFloat {
        content.header.cover == nil ? ProfileSourcesHeader<Actions>.skyBelowBar : ProfileCoverTop.belowBar(pageWidth, topRoom)
    }

    /// What a pull past the top shows: more sky, or the header's surface.
    private var aboveTop: Color {
        guard content.header.cover == nil else { return Theme.Color.appSurfaceSunken }
        return sky.map { SkyPalette.sky($0.phase, $0.weather).top.color } ?? Theme.Color.appSurface
    }

    /// The bar is solid (the page's surface, plain buttons) once the picture or the sky has gone under it, and always
    /// without one.
    private var barSolid: Bool {
        !hasBand || headerTop < -(belowBar - 24)
    }

    /// On a window that holds two phone-wide columns (an iPad, the open Duo held sideways), the page takes the whole
    /// width and its blocks go in two columns under the header; one column everywhere else, as before.
    private var blocksSplit: Bool {
        WideLayout.splits(width: pageWidth, dynamicTypeSize: typeSize)
    }

    /// The work pieces as tiles: on a big screen, from a page that shows three across (the open Duo upright).
    private var piecesAsTiles: Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize && pageWidth >= 600
    }

    /// The Record chart is on the page, and in two columns a month opened from it goes beside it, not in a card.
    private var showsChart: Bool {
        selected?.blocks.contains { if case .recordChart = $0.content { true } else { false } } ?? false
    }

    private var monthBeside: Bool {
        blocksSplit && showsChart
    }

    /// The first tab (or the only content) is showing: it opens with the lead blocks and your tips.
    private var onFirstTab: Bool {
        selected == nil || selected?.key == content.tabs.first?.key
    }

    var body: some View {
        ScrollViewReader { scroller in
            ZStack(alignment: .top) {
                aboveTop
                    .frame(height: topRoom + belowBar)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .ignoresSafeArea(edges: .top)
                    .accessibilityHidden(true)
                ScrollView {
                    // A plain stack: every block is laid out, so picking a tab lands exactly on its top. The tabs stay
                    // under the top bar by a copy drawn over the page once the real ones have scrolled up there.
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        Color.clear.frame(height: 0).id(Self.topAnchor)
                        ProfileSourcesHeader(
                            content: content,
                            avatarColor: avatarColor,
                            keyLines: keyLines,
                            topRoom: topRoom,
                            onOpenRecord: content.tab(.record) == nil ? nil : { select(.record, scroller) },
                            onOpenLink: context.openLink,
                            onOpenCover: onOpenCover.map { open in { open(coverTop) } },
                            belowBar: belowBar,
                            // The name moves into the top bar once it has gone under it.
                            onNameMoved: { headerGone = $0 < topRoom },
                            canSetCover: content.isOwner && leading != nil,
                            actions: actions
                        )
                        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .scrollView).minY } action: { headerTop = $0 }
                        // Picking a tab brings the tabs up to just under the top bar.
                        .overlay(alignment: .bottom) {
                            Color.clear.frame(height: topRoom).id(Self.tabsAnchor).accessibilityHidden(true)
                        }
                        if content.tabs.count > 1 {
                            tabBar(scroller)
                                .onGeometryChange(for: CGFloat.self) { $0.frame(in: .scrollView).minY } action: {
                                    tabsPinned = $0 < topRoom
                                    blocksTopGone = $0 < topRoom - (Spacing.s3 + Spacing.s4)
                                }
                        }
                        // Two columns on a wide window, the blocks dealt in turn; a stack everywhere else.
                        let blocksLayout = blocksSplit
                            ? AnyLayout(ProfileBlockColumns(spacing: Spacing.s3, hinge: hinge))
                            : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s3))
                        blocksLayout {
                            if onFirstTab {
                                ProfileBlockList(blocks: leadBlocks, context: context)
                                    .padding(.horizontal, Spacing.s4)
                                // The tips keep today's own inset (20 pt); the page's cards sit 16 pt in.
                                ownerTop()
                                    .padding(.horizontal, Spacing.s4 - Spacing.s5)
                                    // In two columns they start level with the card beside them, without their room above.
                                    .padding(.top, blocksSplit ? -Spacing.s4 : Spacing.s0)
                            }
                            tabContent
                        }
                        .environment(\.profilePiecesAsTiles, piecesAsTiles)
                        .animation(
                            reduceMotion ? nil : .snappy(duration: 0.25),
                            value: model.monthIsBesideChart && model.openedMonth != nil
                        )
                        .padding(.top, opensWithWall ? Spacing.s0 : Spacing.s3)
                        .padding(.bottom, footerText == nil ? Spacing.s10 : Spacing.s0)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.Color.appBg)
                        // A link's footer, under both columns on a wide window.
                        if let footerText {
                            Text(footerText)
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .frame(maxWidth: .infinity)
                                .padding(.top, Spacing.s4 + Spacing.s3)
                                .padding(.bottom, Spacing.s10)
                                .background(Theme.Color.appBg)
                        }
                    }
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { pageWidth = $0 }
                    .background { Color.clear.readsPlaceHinge($hinge) }
                }
                .ignoresSafeArea(edges: hasBar ? .top : [])
                .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { topInset = $0 }
                .refreshable {
                    if let onRefresh { await Task { await onRefresh() }.value }
                }
                // Tapping Profile again on the bar goes back to the top of your own page.
                .onChange(of: rootTabs?.profileReselected) { _, _ in
                    guard leading == .menu else { return }
                    withAnimation(.easeOut(duration: 0.25)) { scroller.scrollTo(Self.topAnchor, anchor: .top) }
                }
                .task(id: model.scrollsToTabs) {
                    guard model.scrollsToTabs else { return }
                    model.scrollsToTabs = false
                    await Task.yield()
                    scroller.scrollTo(Self.tabsAnchor, anchor: .top)
                }
                .onChange(of: monthBeside, initial: true) { wasBeside, isBeside in
                    // Leaving the chart closes its month; a page that gets too narrow goes on in the card.
                    if wasBeside, !isBeside, !showsChart { model.closeMonth() }
                    model.monthIsBesideChart = isBeside
                }
                // A month opened from further down the page: up to the chart, where it is.
                .onChange(of: model.openedMonth) { _, month in
                    guard month != nil, monthBeside, blocksTopGone else { return }
                    withAnimation(.easeOut(duration: 0.25)) { scroller.scrollTo(Self.tabsAnchor, anchor: .top) }
                }

                VStack(spacing: Spacing.s0) {
                    if hasBar {
                        topBar
                    }
                    if tabsPinned, content.tabs.count > 1 {
                        tabBar(scroller)
                            .accessibilityHidden(true)
                    }
                }
            }
            // Beside a list the sky ends at the page's own top, or it runs up under the list's bar and its title.
            .modifier(ProfilePageStaysUnderListBar())
        }
        // On a window wide enough for two columns (an iPad, the open Duo held sideways) the page takes the whole width
        // (the header and tabs keep the profile's reading width inside it); else the profile's column.
        .readableColumnWidens(from: WideLayout.isBigScreen ? WideLayout.minimumScreenWidth : .infinity)
        .profileColumn()
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("profileSourcesPage")
    }

    /// The picked tab's blocks, then your own page's parts and a link's footer.
    @ViewBuilder private var tabContent: some View {
        if let selected {
            if selected.key == .work, content.isOwner, let asks = model.asks, !asks.isEmpty {
                ProfileAskedOfYou(asks: asks, model: model) { ask in
                    guard let piece = ask.piece else { return }
                    Task { await model.open(pieceId: piece.id, owner: ask.from.userId ?? ask.from.username, ownerName: ask.from.name) }
                }
                .padding(.horizontal, Spacing.s4)
            }
            if selected.key == .work, content.isOwner, let mine = model.ownerPieces, let onEditPiece {
                ProfileOwnerWorkCard(mine: mine) { onEditPiece($0) }
                    .padding(.horizontal, Spacing.s4)
            }
            ProfileTabBlocks(
                blocks: tabBlocks(selected),
                context: context,
                monthBeside: monthBeside ? model : nil,
                onOpenSaved: selected.key == .record && content.isOwner ? onOpenSaved : nil
            )
            if selected.key == .work, let editRole = context.editRole, !selected.blocks.contains(where: { $0.id == "worked_learned" }) {
                ProfileOwnerRolesBlock(title: nil, lines: [], onEdit: editRole)
                    .padding(.horizontal, Spacing.s4)
            }
            if let onManagePieces, model.ownerPieces == nil,
               selected.key == .work || (selected.key == .person && content.tab(.work) == nil) {
                ProfileBlockCard(padded: false) {
                    ProfileTileRow(
                        tile: ProfileTile(icon: .plus, tint: .work),
                        title: "Add or remove pieces",
                        detail: "Your portfolio: pictures, videos, documents and links",
                        action: onManagePieces
                    )
                }
                .padding(.horizontal, Spacing.s4)
                .accessibilityIdentifier("profileSourcesManagePieces")
            }
            if selected.key == .record, !selected.blocks.isEmpty {
                ProfileReadingGuide(firstName: content.header.firstName, asOf: content.recordChart?.asOf)
                    .padding(.horizontal, Spacing.s4)
            }
        }
        ownerBottom()
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
    }

    /// A link's footer, under the page's blocks.
    private var footerText: String? {
        content.page.footer?.text
    }

    // MARK: - Tabs

    private func tabBar(_ scroller: ScrollViewProxy) -> some View {
        HStack(spacing: Spacing.s0) {
            ForEach(content.tabs) { tab in
                let on = tab.key == selected?.key
                Button { select(tab.key, scroller) } label: {
                    Text(tab.title)
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(on ? Theme.Color.primaryInk : Theme.Color.appTextSecondary)
                        .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .overlay(alignment: .bottom) {
                            Rectangle().fill(on ? Theme.Color.primaryInk : Color.clear).frame(height: 2)
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerHighlight(cornerRadius: Radii.md)
                .accessibilityAddTraits(on ? [.isSelected, .isButton] : .isButton)
                .accessibilityIdentifier("profileSourcesTab_\(tab.key.rawValue)")
            }
        }
        // The tabs keep the profile's reading width on a page as wide as the window; the bar runs across it.
        .frame(maxWidth: readingWidth)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Tabs")
    }

    /// Picks a tab and brings its top under the bar, as the boards show Work and Record.
    private func select(_ key: ProfileSourcesTab.Key, _ scroller: ScrollViewProxy) {
        model.selectedTab = key
        guard content.tabs.count > 1 else { return }
        // Once the new tab has laid out.
        Task { @MainActor in
            await Task.yield()
            scroller.scrollTo(Self.tabsAnchor, anchor: .top)
        }
    }
}

// MARK: - A picture at the top

extension ProfileSourcesPage {
    /// The top as it is with a picture in it, for framing one to it.
    private var coverTop: ProfileCoverTop {
        let height = hasBar ? topRoom + ProfileCoverTop.belowBar(pageWidth, topRoom) : 170
        return ProfileCoverTop(shape: pageWidth / height, mark: (typeSize.isAccessibilitySize ? 120 : 140) / max(1, pageWidth))
    }
}

// MARK: - Top bar

extension ProfileSourcesPage {
    /// ☰ or Back, the person's small picture and name once the header has scrolled away, Shake hands, Share and ⋯:
    /// round glass buttons over the sky, plain ones on the solid bar.
    private var topBar: some View {
        let solid = barSolid
        return HStack(spacing: Spacing.s0) {
            if leading == .menu {
                NavigationMenuButton(accessibilityIdentifier: "profile.menu", onPicture: !solid)
            } else if let leading {
                barButton(leading == .back ? .chevronLeft : .x, size: 24, solid: solid, action: onBack)
                    .accessibilityLabel(leading == .back ? "Back" : "Close")
                    .accessibilityIdentifier("publicProfileBack")
                    .backHiddenBesideList(when: leading == .back)
            } else {
                Color.clear.frame(width: 44, height: 44)
            }
            Spacer(minLength: Spacing.s2)
            if headerGone, solid {
                HStack(spacing: Spacing.s2) {
                    ProfileAvatarDisc(
                        name: content.header.name,
                        showsInitials: !content.header.name.isEmpty,
                        imageURL: content.header.portraitURL,
                        color: avatarColor,
                        size: 26
                    )
                    .momentsRing(of: content.header.userId, lineWidth: 1.5, gap: 1.5, spoken: false)
                    Text(content.header.name)
                        .scaledFont(16, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                }
                .accessibilityHidden(true)
                .transition(.opacity)
            }
            Spacer(minLength: Spacing.s2)
            if let onShakeHands {
                barButton(.qrCode, size: 19, solid: solid, action: onShakeHands)
                    .accessibilityLabel(shakeHandsLabel)
                    .accessibilityIdentifier("profileShakeHands")
            }
            if let onShare {
                barButton(.share, size: 20, solid: solid, action: onShare)
                    .background { shareSheet }
                    .accessibilityLabel(content.isOwner ? "Share your profile" : "Share \(content.header.firstName)'s profile")
                    .accessibilityIdentifier("profileSourcesShare")
            }
            if let onMore {
                barButton(.moreHorizontal, size: 20, solid: solid, action: onMore)
                    .background { moreDialog }
                    .accessibilityLabel(moreLabel)
                    .accessibilityIdentifier("publicProfileMore")
            }
        }
        .padding(.horizontal, 6)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 }
        .background {
            if solid {
                Theme.Color.appSurface.ignoresSafeArea(edges: .top)
            }
        }
        .overlay(alignment: .bottom) {
            // The pinned tabs bring their own line.
            Rectangle().fill(Theme.Color.appBorder).frame(height: solid && headerTop < -8 && !tabsPinned ? 1 : 0)
        }
        .animation(.easeOut(duration: 0.15), value: headerGone)
        .animation(.easeOut(duration: 0.15), value: solid)
        // A month open beside its chart closes first (`ProfileMonthHeader`).
        .closesOnEscape(enabled: leading == .close && !(model.monthIsBesideChart && model.openedMonth != nil), perform: onBack)
        .topBarSpansWindow()
    }

    private func barButton(_ icon: PantopusIcon, size: CGFloat, solid: Bool, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            if solid {
                Icon(icon, size: size, strokeWidth: icon == .chevronLeft || icon == .x ? 2.25 : 2, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            } else {
                PictureBarButtonFace(icon: icon, iconSize: min(size, 20))
                    .pointerLift(cornerRadius: Radii.pill)
            }
        }
        .buttonStyle(.plain)
    }
}
