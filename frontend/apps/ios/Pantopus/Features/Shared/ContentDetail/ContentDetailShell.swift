//
//  ContentDetailShell.swift
//  Pantopus
//
//  Reusable detail scaffold. Concrete screens supply three slots — a
//  header, a body, and an optional CTA — and the shell handles the top
//  bar, scroll container, and back-chevron chrome.
//

import SwiftUI

/// Top-bar trailing action payload for the content-detail shell.
public struct ContentDetailTopBarAction: Sendable {
    public let icon: PantopusIcon
    public let accessibilityLabel: String
    public let text: String?
    public let handler: @Sendable () -> Void
    /// The dialogs this button opens, on a clear view drawn behind it: on a big screen a dialog is a bubble pointing at
    /// the view it is attached to. Nil draws nothing.
    public let dialogs: (@MainActor @Sendable () -> AnyView)?
    /// Its choices, when the button opens a menu instead of doing one thing.
    public let menu: (@MainActor @Sendable () -> AnyView)?

    public init(
        icon: PantopusIcon,
        accessibilityLabel: String,
        text: String? = nil,
        dialogs: (@MainActor @Sendable () -> AnyView)? = nil,
        menu: (@MainActor @Sendable () -> AnyView)? = nil,
        handler: @escaping @Sendable () -> Void
    ) {
        self.icon = icon
        self.accessibilityLabel = accessibilityLabel
        self.text = text
        self.dialogs = dialogs
        self.menu = menu
        self.handler = handler
    }
}

/// Generic content-detail shell with pluggable header / body / cta slots.
///
/// Rather than wiring three type parameters through the view hierarchy
/// (`Shell<H, B, C>`), we keep the shell ergonomic by taking three
/// `@ViewBuilder` closures — each screen inlines whichever concrete
/// header / body / CTA it uses.
@MainActor
public struct ContentDetailShell<HeaderView: View, BodyView: View, CTAView: View>: View {
    private let title: String?
    private let onBack: (() -> Void)?
    /// The page is open beside a list on a big screen and goes away on its own: the bar's Back is an ✕ that says Close.
    private let backCloses: Bool
    private let topBarAction: ContentDetailTopBarAction?
    private let topBarSecondaryAction: ContentDetailTopBarAction?
    /// Before the other two, on the plain bar only (`scalesType` false).
    private let topBarThirdAction: ContentDetailTopBarAction?
    private let onRefresh: (@Sendable () async -> Void)?
    private let scalesType: Bool
    private let scrollOverlay: AnyView?
    /// Where the reader was down the page, when the screen's model keeps it through a fold (`ScrollPlace`).
    private let scrollPlace: ScrollPlace?
    /// Kept at the foot of the body (a reply box): under the whole page on one page, under the body beside the panel.
    /// Pass it for the page's whole life, or never (with and without are two view trees), on a page with no button
    /// at its foot (beside or not, the button would float over it).
    private let bodyBottomInset: AnyView?
    private let headerContent: HeaderView
    private let bodyContent: BodyView
    private let ctaContent: CTAView
    /// Opened out of a card: a drag down closes the screen, so it doesn't pull to refresh.
    @Environment(\.opensWithItemZoom) private var opensWithItemZoom
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.readableColumnWidth) private var columnWidth
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    /// On a big screen, the header and the main button in a panel beside the body (`headerBeside()`).
    private var headerBesideOnBigScreens = false
    @State private var hinge: PlaceHinge?
    /// The header's height on one page, above the body in the same scroll view (`ScrollPlace`).
    @State private var headerHeight: CGFloat = 0

    public init(
        title: String? = nil,
        onBack: (() -> Void)? = nil,
        backCloses: Bool = false,
        topBarAction: ContentDetailTopBarAction? = nil,
        topBarSecondaryAction: ContentDetailTopBarAction? = nil,
        topBarThirdAction: ContentDetailTopBarAction? = nil,
        onRefresh: (@Sendable () async -> Void)? = nil,
        scalesType: Bool = false,
        scrollOverlay: AnyView? = nil,
        scrollPlace: ScrollPlace? = nil,
        bodyBottomInset: AnyView? = nil,
        @ViewBuilder header: () -> HeaderView,
        @ViewBuilder body: () -> BodyView,
        @ViewBuilder cta: () -> CTAView = { EmptyView() }
    ) {
        self.title = title
        self.onBack = onBack
        self.backCloses = backCloses
        self.topBarAction = topBarAction
        self.topBarSecondaryAction = topBarSecondaryAction
        self.topBarThirdAction = topBarThirdAction
        self.onRefresh = onRefresh
        self.scalesType = scalesType
        self.scrollOverlay = scrollOverlay
        self.scrollPlace = scrollPlace
        self.bodyBottomInset = bodyBottomInset
        headerContent = header()
        bodyContent = body()
        ctaContent = cta()
    }

    /// On a big screen wide enough (an iPad's column, the open Duo held sideways), the header and the main button sit
    /// in a panel on the leading side, ending at the Duo's fold, and the body scrolls beside it. For a page whose
    /// header is its summary (a record, a bill, a post); not for one whose body lays out its own columns. Phones, the
    /// closed Duo and narrow windows keep the one page.
    public func headerBeside() -> Self {
        var copy = self
        copy.headerBesideOnBigScreens = true
        return copy
    }

    public var body: some View {
        if headerBesideOnBigScreens, WideLayout.mayBeBigScreen {
            let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
            let minimum = isOpenedBesideList ? ListBesideDetailWidth.minimumDetailWithPanel : ContentDetailBeside.minimumWidth
            // Read in layout, so the first pass already picks; one tree for both layouts (`adaptivePage`).
            GeometryReader { proxy in
                adaptivePage(width: proxy.size.width, beside: allowed && proxy.size.width >= minimum)
            }
            .readsPlaceHinge($hinge)
            // Beside, the page takes the screen's whole width (the body keeps a reading width in it).
            .readableColumnWidens(from: allowed ? minimum : .infinity)
        } else {
            onePage
        }
    }

    /// The page has a button at its foot: not none, and not the post page's reply (`InlineReplyCTA`, in its body).
    private static var hasCTA: Bool {
        !(CTAView.self == EmptyView.self || CTAView.self == NoCTA.self || CTAView.self == InlineReplyCTA.self)
    }

    /// The header, body and button down one page, as on a phone.
    private var onePage: some View {
        ZStack(alignment: .bottomTrailing) {
            scroll
                .background(Theme.Color.appBg)
                .overlay(alignment: .top) {
                    scrollOverlay?.padding(Spacing.s3)
                }
                // The page runs under the bar, which slides away while it
                // scrolls down and comes back near its top (founder request
                // 2026-11-07).
                .scrollAwayHeader {
                    ContentDetailTopBar(
                        title: title,
                        onBack: onBack,
                        backCloses: backCloses,
                        action: topBarAction,
                        secondaryAction: topBarSecondaryAction,
                        thirdAction: topBarThirdAction,
                        scalesType: scalesType
                    )
                }
            // A bar keeps a button's width on a big screen and stays off the half-folded Duo's crease; a round button
            // stays in its corner.
            if !Self.hasCTA {
                ctaContent
            } else {
                ContentDetailCTADock { ctaContent }
                    .padding(Spacing.s4)
            }
        }
        .background(Theme.Color.appBg)
        .bottomInset(bodyBottomInset)
    }

    /// A page that opts into `headerBeside()`, on an iPad or a Duo: one page, or beside it the header in a panel on the
    /// leading side. One tree either way: the body stays in the same scroll view (only the header moves between the
    /// panel and the top of the body), and the button stays in the same place in the ZStack, framed to the panel's
    /// width at its foot when beside, so turning or folding keeps what is typed, expanded and scrolled to.
    private func adaptivePage(width: CGFloat, beside: Bool) -> some View {
        let panelWidth = ContentDetailBeside.panel(in: width, hinge: hinge)
        let foldGap = beside ? ContentDetailBeside.foldGap(in: width, hinge: hinge) : 0
        let hasCTA = Self.hasCTA
        return ZStack(alignment: .bottom) {
            HStack(spacing: Spacing.s0) {
                if beside {
                    ScrollView {
                        headerContent
                            .closesKeyboardFirst()
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, Spacing.s4)
                    }
                    // Room for the button at the panel's foot.
                    .contentMargins(.bottom, hasCTA ? 96 : 0, for: .scrollContent)
                    .frame(width: panelWidth)
                    .background(Theme.Color.appSurface)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("contentDetailSidePanel")
                    if foldGap > 0 {
                        // Over the Duo's fold: the body starts past it.
                        Color.clear.frame(width: foldGap)
                    }
                    Divider().background(Theme.Color.appBorderSubtle)
                }
                adaptiveBodyScroll(showsHeader: !beside, readingWidth: beside)
                    .overlay(alignment: .top) {
                        scrollOverlay?.padding(Spacing.s3)
                    }
                    // Under the body only: beside, the panel runs to the bottom.
                    .bottomInset(bodyBottomInset)
            }
            .background(Theme.Color.appBg)
            .scrollAwayHeader {
                ContentDetailTopBar(
                    title: title,
                    onBack: onBack,
                    backCloses: backCloses,
                    action: topBarAction,
                    secondaryAction: topBarSecondaryAction,
                    thirdAction: topBarThirdAction,
                    scalesType: scalesType
                )
            }
            if hasCTA {
                ContentDetailCTADock { ctaContent }
                    .padding(Spacing.s4)
                    .frame(width: beside ? panelWidth : nil)
                    .frame(maxWidth: .infinity, alignment: beside ? .leading : .trailing)
            }
        }
        .background(Theme.Color.appBg)
        .environment(\.contentDetailIsBeside, beside)
    }

    /// The body (and, on one page, the header above it), pulled down to refresh. Beside the panel the body keeps a
    /// reading width, centred.
    @ViewBuilder
    private func adaptiveBodyScroll(showsHeader: Bool, readingWidth: Bool) -> some View {
        let scroll = ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                if showsHeader {
                    headerContent
                        .closesKeyboardFirst()
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { headerHeight = $0 }
                }
                bodyContent
                Spacer(minLength: Spacing.s10)
            }
            .frame(maxWidth: readingWidth ? ContentDetailBeside.bodyReadingWidth : .infinity, alignment: .leading)
            .frame(maxWidth: .infinity)
            .padding(.vertical, Spacing.s4)
            .keepsScrollPlace(scrollPlace, bodyTop: showsHeader ? Spacing.s4 + headerHeight + Spacing.s4 : 0)
        }
        if let onRefresh, !opensWithItemZoom {
            scroll.refreshable { await onRefresh() }
        } else {
            scroll
        }
    }

    @ViewBuilder private var scroll: some View {
        if let onRefresh, !opensWithItemZoom {
            scrollContent.refreshable { await onRefresh() }
        } else {
            scrollContent
        }
    }

    private var scrollContent: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                // A tap on the header while a reply is typed only closes the keyboard.
                headerContent
                    .closesKeyboardFirst()
                bodyContent
                Spacer(minLength: Spacing.s10)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, Spacing.s4)
            .keepsScrollPlace(scrollPlace)
        }
    }
}

/// 44pt top bar used by the content-detail shell.
public struct ContentDetailTopBar: View {
    let title: String?
    let onBack: (() -> Void)?
    /// Back is an ✕ that says Close (`ContentDetailShell`).
    let backCloses: Bool
    let action: ContentDetailTopBarAction?
    var secondaryAction: ContentDetailTopBarAction?
    var thirdAction: ContentDetailTopBarAction?
    var scalesType: Bool

    public init(
        title: String?,
        onBack: (() -> Void)?,
        backCloses: Bool = false,
        action: ContentDetailTopBarAction?,
        secondaryAction: ContentDetailTopBarAction? = nil,
        thirdAction: ContentDetailTopBarAction? = nil,
        scalesType: Bool = false
    ) {
        self.title = title
        self.onBack = onBack
        self.backCloses = backCloses
        self.action = action
        self.secondaryAction = secondaryAction
        self.thirdAction = thirdAction
        self.scalesType = scalesType
    }

    public var body: some View {
        Group {
            if scalesType { scalableBar } else { standardBar }
        }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the actions in its top-right.
        .topBarSpansWindow()
    }

    private var standardBar: some View {
        HStack(spacing: Spacing.s2) {
            if let onBack {
                Button(action: onBack) {
                    Icon(backCloses ? .x : .chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel(backCloses ? "Close" : "Back")
                .backHiddenBesideList(when: !backCloses)
            } else {
                Spacer().frame(width: 44, height: 44)
            }
            // Three buttons leave no room to balance them: the title stands beside Back.
            if secondaryAction == nil || thirdAction == nil {
                if secondaryAction != nil || thirdAction != nil {
                    // Balance the second trailing button so the title stays centered.
                    Spacer().frame(width: 44, height: 44)
                }
                Spacer()
            }
            if let title {
                Text(title)
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
            }
            Spacer()
            if let thirdAction {
                control(thirdAction) {
                    Icon(thirdAction.icon, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
            }
            if let secondaryAction {
                control(secondaryAction) {
                    Icon(secondaryAction.icon, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
            }
            if let action {
                control(action) {
                    Icon(action.icon, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
            } else {
                Spacer().frame(width: 44, height: 44)
            }
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 44)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
    }

    private var scalableBar: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) {
                backControl
                if let title {
                    Text(title)
                        .pulseFont(.headline)
                        .fixedSize()
                        .accessibilityAddTraits(.isHeader)
                }
                Spacer(minLength: 0)
                if let secondaryAction { scalableAction(secondaryAction).fixedSize() }
                if let action { scalableAction(action) }
            }
            VStack(alignment: .trailing, spacing: 0) {
                HStack(spacing: Spacing.s2) {
                    backControl
                    if let title {
                        // At the largest sizes a one-word title shrinks to
                        // fit rather than breaking mid-word.
                        Text(title).pulseFont(.headline)
                            .lineLimit(1)
                            .minimumScaleFactor(0.5)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityAddTraits(.isHeader)
                    }
                    if let action { scalableAction(action) }
                }
                if let secondaryAction { scalableAction(secondaryAction) }
            }
        }
        .foregroundStyle(Theme.Color.appText)
        .padding(.horizontal, Spacing.s2)
        .frame(minHeight: 44)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
    }

    private var backControl: some View {
        Button { onBack?() } label: {
            Icon(backCloses ? .x : .chevronLeft, size: 22, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(backCloses ? "Close" : "Back")
        .disabled(onBack == nil)
        .backHiddenBesideList(when: !backCloses)
    }

    /// The action as a button, or as a menu when it has choices.
    private func control(_ action: ContentDetailTopBarAction, @ViewBuilder label: () -> some View) -> some View {
        Group {
            if let menu = action.menu {
                Menu { menu() } label: { label() }.menuStyle(.button)
            } else {
                Button(action: action.handler) { label() }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(action.accessibilityLabel)
        .background { action.dialogs?() }
    }

    private func scalableAction(_ action: ContentDetailTopBarAction) -> some View {
        control(action) {
            if let text = action.text {
                Text(text).pulseFont(.button)
                    .padding(.horizontal, Spacing.s2)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            } else {
                Icon(action.icon, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
        }
    }
}

private extension View {
    /// `inset` kept at this view's foot (`safeAreaInset`), or the view as it is with none.
    @ViewBuilder
    func bottomInset(_ inset: AnyView?) -> some View {
        if let inset {
            safeAreaInset(edge: .bottom, spacing: 0) { inset }
        } else {
            self
        }
    }
}
