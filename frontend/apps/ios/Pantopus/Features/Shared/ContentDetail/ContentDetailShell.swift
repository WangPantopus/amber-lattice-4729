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

    public init(icon: PantopusIcon, accessibilityLabel: String, text: String? = nil, handler: @escaping @Sendable () -> Void) {
        self.icon = icon
        self.accessibilityLabel = accessibilityLabel
        self.text = text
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
    private let topBarAction: ContentDetailTopBarAction?
    private let topBarSecondaryAction: ContentDetailTopBarAction?
    private let onRefresh: (@Sendable () async -> Void)?
    private let scalesType: Bool
    private let scrollOverlay: AnyView?
    /// Where the reader was down the page, when the screen's model keeps it through a fold (`ScrollPlace`).
    private let scrollPlace: ScrollPlace?
    private let headerContent: HeaderView
    private let bodyContent: BodyView
    private let ctaContent: CTAView
    /// Opened out of a card: a drag down closes the screen, so it doesn't pull to refresh.
    @Environment(\.opensWithItemZoom) private var opensWithItemZoom
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.readableColumnWidth) private var columnWidth
    /// On a big screen, the header and the main button in a panel beside the body (`headerBeside()`).
    private var headerBesideOnBigScreens = false
    @State private var hinge: PlaceHinge?
    /// The header's height on one page, above the body in the same scroll view (`ScrollPlace`).
    @State private var headerHeight: CGFloat = 0

    public init(
        title: String? = nil,
        onBack: (() -> Void)? = nil,
        topBarAction: ContentDetailTopBarAction? = nil,
        topBarSecondaryAction: ContentDetailTopBarAction? = nil,
        onRefresh: (@Sendable () async -> Void)? = nil,
        scalesType: Bool = false,
        scrollOverlay: AnyView? = nil,
        scrollPlace: ScrollPlace? = nil,
        @ViewBuilder header: () -> HeaderView,
        @ViewBuilder body: () -> BodyView,
        @ViewBuilder cta: () -> CTAView = { EmptyView() }
    ) {
        self.title = title
        self.onBack = onBack
        self.topBarAction = topBarAction
        self.topBarSecondaryAction = topBarSecondaryAction
        self.onRefresh = onRefresh
        self.scalesType = scalesType
        self.scrollOverlay = scrollOverlay
        self.scrollPlace = scrollPlace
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
            // Read in layout, so the first pass already picks; one tree for both layouts (`adaptivePage`).
            GeometryReader { proxy in
                adaptivePage(width: proxy.size.width, beside: allowed && proxy.size.width >= ContentDetailBeside.minimumWidth)
            }
            .readsPlaceHinge($hinge)
            // Beside, the page takes the screen's whole width (the body keeps a reading width in it).
            .readableColumnWidens(from: allowed ? ContentDetailBeside.minimumWidth : .infinity)
        } else {
            onePage
        }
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
                        action: topBarAction,
                        secondaryAction: topBarSecondaryAction,
                        scalesType: scalesType
                    )
                }
            // A bar keeps a button's width on a big screen and stays off the half-folded Duo's crease; a round button
            // stays in its corner.
            if CTAView.self == EmptyView.self || CTAView.self == NoCTA.self {
                ctaContent
            } else {
                ContentDetailCTADock { ctaContent }
                    .padding(Spacing.s4)
            }
        }
        .background(Theme.Color.appBg)
    }

    /// A page that opts into `headerBeside()`, on an iPad or a Duo: one page, or beside it the header in a panel on the
    /// leading side. One tree either way: the body stays in the same scroll view (only the header moves between the
    /// panel and the top of the body), and the button stays in the same place in the ZStack, framed to the panel's
    /// width at its foot when beside, so turning or folding keeps what is typed, expanded and scrolled to.
    private func adaptivePage(width: CGFloat, beside: Bool) -> some View {
        let panelWidth = ContentDetailBeside.panel(in: width, hinge: hinge)
        let foldGap = beside ? ContentDetailBeside.foldGap(in: width, hinge: hinge) : 0
        let hasCTA = !(CTAView.self == EmptyView.self || CTAView.self == NoCTA.self)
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
            }
            .background(Theme.Color.appBg)
            .scrollAwayHeader {
                ContentDetailTopBar(
                    title: title,
                    onBack: onBack,
                    action: topBarAction,
                    secondaryAction: topBarSecondaryAction,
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

/// The widths of a detail page's panel beside its body.
enum ContentDetailBeside {
    /// The narrowest page that holds the panel beside a body a phone wide.
    static let minimumWidth: CGFloat = 760

    /// The body's widest beside the panel: Apple's reading width, centred in the rest of a wide window.
    static let bodyReadingWidth: CGFloat = 672

    /// The panel: a phone's width, up to the Duo's fold where it runs down the page and leaves the body room.
    static func panel(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        if let hinge, hinge.minX >= 320, width - hinge.maxX >= 360 {
            return hinge.minX
        }
        return width >= 1100 ? 400 : 360
    }

    /// The room between a panel that ends at the Duo's fold and the body: the fold itself; none elsewhere.
    static func foldGap(in width: CGFloat, hinge: PlaceHinge?) -> CGFloat {
        guard let hinge, panel(in: width, hinge: hinge) == hinge.minX else { return 0 }
        return hinge.maxX - hinge.minX
    }
}

/// A detail page's bottom button: a bar (one that takes the width offered) is no wider than 560 pt on a big screen and
/// keeps to one side of the half-folded Duo's fold; a round button keeps its own size, in its corner. On phones a
/// bar keeps the whole width, as before.
struct ContentDetailCTADock<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @State private var fold: CGRect?

    var body: some View {
        ContentDetailCTADockLayout(capsBar: WideLayout.isBigScreen, fold: fold) { content() }
            .readsActiveFold($fold)
    }
}

private struct ContentDetailCTADockLayout: Layout {
    let capsBar: Bool
    let fold: CGRect?

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        guard let content = subviews.first else { return .zero }
        let natural = content.sizeThatFits(proposal)
        guard let width = proposal.width, isBar(natural, in: width) else { return natural }
        let area = barArea(in: CGRect(x: 0, y: 0, width: width, height: natural.height))
        return CGSize(width: width, height: content.sizeThatFits(ProposedViewSize(width: area.width, height: proposal.height)).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        guard let content = subviews.first else { return }
        let natural = content.sizeThatFits(proposal)
        guard isBar(natural, in: bounds.width) else {
            content.place(at: CGPoint(x: bounds.maxX, y: bounds.midY), anchor: .trailing, proposal: proposal)
            return
        }
        let area = barArea(in: bounds)
        content.place(
            at: CGPoint(x: area.midX, y: bounds.midY),
            anchor: .center,
            proposal: ProposedViewSize(width: area.width, height: bounds.height)
        )
    }

    /// A bar takes the whole width it is offered.
    private func isBar(_ natural: CGSize, in width: CGFloat) -> Bool {
        natural.width >= width - 0.5
    }

    /// Where a bar goes: the larger side of a fold down through it, else the width, capped on a big screen.
    private func barArea(in bounds: CGRect) -> CGRect {
        var area = bounds
        if let fold {
            let crease = fold.offsetBy(dx: bounds.minX, dy: bounds.minY)
            if crease.height > crease.width, crease.minX > bounds.minX, crease.maxX < bounds.maxX {
                let leading = CGRect(x: bounds.minX, y: bounds.minY, width: crease.minX - bounds.minX, height: bounds.height)
                let trailing = CGRect(x: crease.maxX, y: bounds.minY, width: bounds.maxX - crease.maxX, height: bounds.height)
                area = leading.width >= trailing.width ? leading : trailing
            }
        }
        if capsBar, area.width > 560 {
            area = area.insetBy(dx: (area.width - 560) / 2, dy: 0)
        }
        return area
    }
}

/// 44pt top bar used by the content-detail shell.
public struct ContentDetailTopBar: View {
    let title: String?
    let onBack: (() -> Void)?
    let action: ContentDetailTopBarAction?
    var secondaryAction: ContentDetailTopBarAction?
    var scalesType: Bool

    public init(
        title: String?,
        onBack: (() -> Void)?,
        action: ContentDetailTopBarAction?,
        secondaryAction: ContentDetailTopBarAction? = nil,
        scalesType: Bool = false
    ) {
        self.title = title
        self.onBack = onBack
        self.action = action
        self.secondaryAction = secondaryAction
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
                    Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
            } else {
                Spacer().frame(width: 44, height: 44)
            }
            if secondaryAction != nil {
                // Balance the second trailing button so the title stays centered.
                Spacer().frame(width: 44, height: 44)
            }
            Spacer()
            if let title {
                Text(title)
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
            }
            Spacer()
            if let secondaryAction {
                Button(action: secondaryAction.handler) {
                    Icon(secondaryAction.icon, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(secondaryAction.accessibilityLabel)
            }
            if let action {
                Button(action: action.handler) {
                    Icon(action.icon, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(action.accessibilityLabel)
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
            Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
        .disabled(onBack == nil)
    }

    private func scalableAction(_ action: ContentDetailTopBarAction) -> some View {
        Button(action: action.handler) {
            if let text = action.text {
                Text(text).pulseFont(.button)
                    .padding(.horizontal, Spacing.s2)
                    .frame(minHeight: 44)
            } else {
                Icon(action.icon, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(action.accessibilityLabel)
    }
}
