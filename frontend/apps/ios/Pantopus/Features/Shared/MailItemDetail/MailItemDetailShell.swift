//
//  MailItemDetailShell.swift
//  Pantopus
//
//  T6.5a (P19) — A17 Mailbox item detail archetype shell. Sibling
//  archetype to `ContentDetailShell`, specialized for mail item detail
//  screens. P20–P23 will compose every variant (Generic, Booklet,
//  Certified, Community, Ceremonial) on top of this.
//
//  Anatomy (top → bottom):
//    1. Top nav bar           (required — `MailTopBarConfig`)
//    2. Hero card slot        (generic `View`)
//    3. AI elf strip          (optional — `AIElfStripContent`)
//    4. Key facts slot        (generic `View`)
//    5. Body slot             (generic `View`)
//    6. Attachments row       (optional — `AttachmentsRowContent`)
//    7. Sender slot           (generic `View`)
//    8. Action buttons slot   (generic `View` — pinned at the bottom)
//
//  The shell owns:
//    - top bar layout + back chevron + eyebrow trust dot + overflow menu
//    - vertical spacing + horizontal padding for the scroll body
//    - AI elf strip rendering (sky gradient + sparkles disc + bullets)
//    - attachments list rendering (PDF / image / video / link tiles)
//    - sticky action buttons shelf above the system tab bar
//
//  Every screen-specific design — the hero gradient by trust level, the
//  key-facts panel, the body card, the sender card, the variant-specific
//  action affordances — lives in the **variant feature folder**. Per the
//  P19 brief, the shell only absorbs additive extensions when a slot is
//  used by ≥ 2 variants; for now the AI elf strip and attachments row
//  meet that bar (used by all 4 detail variants per the design files).
//
//  On a big-screen page wide enough (an iPad, the open iPhone Duo) (founder, 2026-11-23: "take advantage of the
//  iPad screen"), the piece keeps the page's main column (hero and body) and
//  the rest sits in a side panel beside it, as an inspector does: the
//  actions first, then Pantopus's read, the key facts, the attachments and
//  the sender. The panel stays put while the piece scrolls, so the actions
//  are always at hand, as the pinned shelf keeps them on a phone, without a
//  shelf stretched across the page. Phones, the closed iPhone Duo, narrow panes and
//  the largest text sizes keep the one column with the pinned shelf.
//

import SwiftUI

// swiftlint:disable file_length multiple_closures_with_trailing_closure

/// How a mail page uses an iPad page wide enough for a side panel (`MailItemDetailShell`).
public enum MailItemWideLayout: Sendable {
    /// The hero and body in the main column; the actions, Pantopus's read, key facts, attachments and sender in the
    /// panel beside them.
    case panel
    /// A letter that gets the page: the letter in the main column, its envelope (the hero) and its actions in the
    /// panel. The actions slot shows only there; elsewhere the page draws them at the end of the letter, hidden while
    /// the panel is up (`mailItemSidePanel`).
    case letterBeside
    /// One column, as on a phone: a booklet laid open as two pages takes the page's whole width.
    case oneColumn
}

private struct MailItemSidePanelKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// The mail page shows its side panel (an iPad page wide enough): set by `MailItemDetailShell` on its slots.
    var mailItemSidePanel: Bool {
        get { self[MailItemSidePanelKey.self] }
        set { self[MailItemSidePanelKey.self] = newValue }
    }
}

/// Archetype shell. Generic over five View slots so concrete screens can
/// drop in arbitrary hero / key-facts / body / sender / actions designs
/// without leaking that view's type into the shell. Default `Header`
/// types are `EmptyView` so callers can omit any slot they don't need.
@MainActor
public struct MailItemDetailShell<
    Hero: View,
    KeyFacts: View,
    Body: View,
    Sender: View,
    Actions: View
>: View {
    private let topBar: MailTopBarConfig
    private let heroContent: Hero
    private let aiElf: AIElfStripContent?
    private let keyFactsContent: KeyFacts
    private let bodyContent: Body
    private let attachments: AttachmentsRowContent?
    private let senderContent: Sender
    private let actionsContent: Actions
    private let wideLayout: MailItemWideLayout
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.readableColumnWidth) private var columnWidth
    /// Measured height of the sticky actions shelf; the scroll content leaves at least this much room below the last
    /// card so it can scroll clear of the shelf.
    @State private var actionsShelfHeight: CGFloat = 0
    /// The scroll view's size: a booklet sizes its pages to the part above the shelf.
    @State private var scrollSize: CGSize = .zero
    /// The Duo's fold where it runs down the page.
    @State private var hinge: PlaceHinge?

    public init(
        topBar: MailTopBarConfig,
        aiElf: AIElfStripContent? = nil,
        attachments: AttachmentsRowContent? = nil,
        wideLayout: MailItemWideLayout = .panel,
        @ViewBuilder hero: () -> Hero,
        @ViewBuilder keyFacts: () -> KeyFacts = { EmptyView() },
        @ViewBuilder body: () -> Body = { EmptyView() },
        @ViewBuilder sender: () -> Sender = { EmptyView() },
        @ViewBuilder actions: () -> Actions = { EmptyView() }
    ) {
        self.topBar = topBar
        self.aiElf = aiElf
        self.attachments = attachments
        self.wideLayout = wideLayout
        heroContent = hero()
        keyFactsContent = keyFacts()
        bodyContent = body()
        senderContent = sender()
        actionsContent = actions()
    }

    public var body: some View {
        // The Duo keeps the GeometryReader folded too, so folding to a page without the panel keeps the same tree.
        if WideLayout.mayBeBigScreen {
            // Read in layout, so the first pass already picks one column or the panel.
            GeometryReader { proxy in
                if showsSidePanel(width: proxy.size.width) {
                    paneled(width: proxy.size.width)
                } else {
                    oneColumn
                }
            }
            .readsPlaceHinge($hinge)
            // On the open Duo, whose column has the fold in it, the page asks for the screen's width from the width that
            // holds the piece beside its panel. An iPad's column holds both already.
            .readableColumnWidens(
                from: hasSidePanel ? WideLayout.columnsWidenFrom(
                    Self.sidePanelMinimumWidth,
                    columnWidth: columnWidth,
                    dynamicTypeSize: dynamicTypeSize
                ) : .infinity
            )
        } else {
            oneColumn
        }
    }

    /// The page as on a phone: one column, the actions pinned at the bottom.
    private var oneColumn: some View {
        ZStack(alignment: .bottom) {
            VStack(spacing: Spacing.s0) {
                MailItemDetailTopBar(config: topBar)
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        heroContent
                            .accessibilityElement(children: .contain)
                            .accessibilityIdentifier("mailItemDetail_hero")
                        if let aiElf {
                            AIElfStripView(content: aiElf)
                                .accessibilityIdentifier("mailItemDetail_aiElf")
                        }
                        keyFactsSection
                        bodySection
                        if let attachments {
                            AttachmentsRowView(content: attachments)
                                .accessibilityIdentifier("mailItemDetail_attachments")
                        }
                        senderSection
                        Spacer(minLength: actionsBottomInset)
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s3)
                    .padding(.bottom, Spacing.s10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .background(Theme.Color.appBg)
                .onGeometryChange(for: CGSize.self) { proxy in
                    proxy.size
                } action: { size in
                    scrollSize = size
                }
                .environment(
                    \.mailItemReadingArea,
                    MailItemReadingArea(size: scrollSize, coveredBottom: actionsShelfHeight)
                )
            }
            // A letter that gets the page draws its actions at its end instead (`MailItemWideLayout.letterBeside`).
            if wideLayout != .letterBeside {
                actionsShelf
                    .onGeometryChange(for: CGFloat.self) { proxy in
                        proxy.size.height
                    } action: { height in
                        actionsShelfHeight = height
                    }
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("mailItemDetailShell")
    }

    // MARK: - iPad side panel

    /// The narrowest page that holds the piece's column beside the panel: the width that holds two columns anywhere.
    private static var sidePanelMinimumWidth: CGFloat {
        WideLayout.minimumScreenWidth
    }

    /// The room between the piece and a panel past the Duo's fold: the fold itself, so no line of a letter crosses it.
    private func foldGap(in width: CGFloat) -> CGFloat {
        TransactionalDetailPanel.foldGap(in: width, hinge: hinge)
    }

    /// The panel's width, its margins included: a phone's content width, a little more on a big page; past the Duo's fold
    /// where it runs down the page, as beside a task or a bill.
    private func panelWidth(in width: CGFloat) -> CGFloat {
        if foldGap(in: width) > 0 { return TransactionalDetailPanel.panel(in: width, hinge: hinge) }
        return width >= 1000 ? 380 : 340
    }

    /// Whether the page lays the piece beside the panel: an iPad page wide enough, short of the largest text sizes,
    /// with something for the panel.
    private func showsSidePanel(width: CGFloat) -> Bool {
        WideLayout.isBigScreen && hasSidePanel && width >= Self.sidePanelMinimumWidth
    }

    /// Whether the page lays the piece beside the panel where it is wide enough: short of the largest text sizes, with
    /// something for the panel.
    private var hasSidePanel: Bool {
        guard wideLayout != .oneColumn, !dynamicTypeSize.isAccessibilitySize else { return false }
        return wideLayout == .letterBeside || Actions.self != EmptyView.self || aiElf != nil || attachments != nil
            || KeyFacts.self != EmptyView.self || Sender.self != EmptyView.self
    }

    /// The piece in the main column and the panel beside it, each scrolling on its own.
    private func paneled(width: CGFloat) -> some View {
        VStack(spacing: Spacing.s0) {
            MailItemDetailTopBar(config: topBar)
            HStack(alignment: .top, spacing: Spacing.s0) {
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        if wideLayout != .letterBeside {
                            heroSection
                        }
                        bodySection
                    }
                    .padding(.leading, WideLayout.margin)
                    .padding(.top, Spacing.s3)
                    .padding(.bottom, Spacing.s10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .onGeometryChange(for: CGSize.self) { proxy in
                    proxy.size
                } action: { size in
                    scrollSize = size
                }
                .environment(\.mailItemReadingArea, MailItemReadingArea(size: scrollSize, coveredBottom: 0))
                // Always there, with no width off the fold: the panel keeps its place when the Duo folds.
                Color.clear.frame(width: foldGap(in: width), height: 0)
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        if wideLayout == .letterBeside {
                            heroSection
                        }
                        if Actions.self != EmptyView.self {
                            actionsContent
                                .accessibilityElement(children: .contain)
                                .accessibilityIdentifier("mailItemDetail_actions")
                        }
                        if let aiElf {
                            AIElfStripView(content: aiElf)
                                .accessibilityIdentifier("mailItemDetail_aiElf")
                        }
                        keyFactsSection
                        if let attachments {
                            AttachmentsRowView(content: attachments)
                                .accessibilityIdentifier("mailItemDetail_attachments")
                        }
                        senderSection
                    }
                    .padding(.horizontal, WideLayout.margin)
                    .padding(.top, Spacing.s3)
                    .padding(.bottom, Spacing.s10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .scrollBounceBehavior(.basedOnSize)
                .frame(width: panelWidth(in: width))
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("mailItemDetail_sidePanel")
            }
            .environment(\.mailItemSidePanel, true)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("mailItemDetailShell")
    }

    private var heroSection: some View {
        heroContent
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("mailItemDetail_hero")
    }

    /// SwiftUI's @ViewBuilder doesn't have a clean way to ask "is this
    /// view EmptyView?" so we ship the slot unconditionally — EmptyView
    /// renders nothing, costs nothing.
    private var keyFactsSection: some View {
        keyFactsContent
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("mailItemDetail_keyFacts")
    }

    private var bodySection: some View {
        bodyContent
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("mailItemDetail_body")
    }

    private var senderSection: some View {
        senderContent
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("mailItemDetail_sender")
    }

    private var actionsShelf: some View {
        actionsContent
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("mailItemDetail_actions")
            // Not stretched across an iPad window where the page keeps one column.
            .mailPadBarWidth(MailPadLayout.formWidth)
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s4)
            .padding(.top, Spacing.s3)
            .frame(maxWidth: .infinity)
            .background(actionsShelfBackground)
    }

    /// When the actions slot is `EmptyView` (`Actions == EmptyView`) the
    /// shelf-background overlay would leave a stray rectangle at the
    /// bottom — `Actions.self == EmptyView.self` is the cheapest gate.
    @ViewBuilder private var actionsShelfBackground: some View {
        if Actions.self == EmptyView.self {
            EmptyView()
        } else {
            Theme.Color.appSurface
                .overlay(alignment: .top) {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                }
                .ignoresSafeArea(edges: .bottom)
        }
    }

    /// Leave room below the last card so the sticky actions shelf
    /// doesn't cover content: the shelf's measured height (a tall shelf
    /// used to hide the sender card), or a small gap when there's no shelf.
    private var actionsBottomInset: CGFloat {
        Actions.self == EmptyView.self || wideLayout == .letterBeside ? Spacing.s4 : max(Spacing.s16, actionsShelfHeight)
    }
}

/// Convenience init for the common minimal case (hero only — no key
/// facts, body, sender, or actions yet). Lets P19 acceptance test
/// "only required slots present" call the shell with one slot.
public extension MailItemDetailShell
    where KeyFacts == EmptyView,
    Body == EmptyView,
    Sender == EmptyView,
    Actions == EmptyView {
    init(
        topBar: MailTopBarConfig,
        aiElf: AIElfStripContent? = nil,
        attachments: AttachmentsRowContent? = nil,
        @ViewBuilder hero: () -> Hero
    ) {
        self.init(
            topBar: topBar,
            aiElf: aiElf,
            attachments: attachments,
            wideLayout: .panel,
            hero: hero,
            keyFacts: { EmptyView() },
            body: { EmptyView() },
            sender: { EmptyView() },
            actions: { EmptyView() }
        )
    }
}

// MARK: - Top bar

/// 44pt nav bar — back chevron (with the "Mail" label) + eyebrow
/// trust dot + overflow menu. Mirrors `mail-detail.jsx:7-39`.
public struct MailItemDetailTopBar: View {
    public let config: MailTopBarConfig

    public init(config: MailTopBarConfig) {
        self.config = config
    }

    public var body: some View {
        HStack(spacing: Spacing.s2) {
            backButton
            Spacer()
            eyebrow
            Spacer()
            trailingCluster
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 44)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the buttons in its top-right.
        .topBarSpansWindow()
        .accessibilityIdentifier("mailItemDetail_topBar")
    }

    @ViewBuilder private var backButton: some View {
        if let onBack = config.onBack {
            Button(action: { onBack() }) {
                HStack(spacing: Spacing.s0) {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.primaryInk)
                    // Mail lives in the Mail tab.
                    Text("Mail")
                        .font(.system(size: 15, weight: .regular))
                        .foregroundStyle(Theme.Color.primaryInk)
                }
                .padding(.horizontal, Spacing.s1)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to Mail")
            .accessibilityIdentifier("mailItemDetail_back")
            .backHiddenBesideList()
        } else {
            Spacer().frame(width: 44, height: 44)
        }
    }

    @ViewBuilder private var eyebrow: some View {
        if let label = config.eyebrow {
            HStack(spacing: Spacing.s1) {
                Circle()
                    .fill(config.trust.dotColor)
                    .frame(width: 8, height: 8)
                Text(label.uppercased())
                    .font(.system(size: 12, weight: .bold))
                    .tracking(0.5)
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("mailItemDetail_eyebrow")
        }
    }

    private var trailingCluster: some View {
        HStack(spacing: 2) {
            if let trailing = config.trailingAction {
                Button(action: { trailing.handler() }) {
                    Icon(
                        trailing.icon,
                        size: 18,
                        color: trailing.isActive ? Theme.Color.primaryInk : Theme.Color.appTextStrong
                    )
                    .frame(width: 34, height: 34)
                    .background(
                        Circle().fill(
                            trailing.isActive ? Theme.Color.primary100 : Theme.Color.appSurfaceSunken
                        )
                    )
                    .pointerLift(cornerRadius: Radii.pill)
                    .hitArea(horizontal: 5, vertical: 5)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(trailing.accessibilityLabel)
                .accessibilityIdentifier("mailItemDetail_trailingAction")
            }
            if !config.overflowItems.isEmpty {
                Menu {
                    ForEach(config.overflowItems) { item in
                        Button(role: item.isDestructive ? .destructive : nil) {
                            item.handler()
                        } label: {
                            Label(item.label, systemImage: item.icon.sfSymbolName)
                        }
                    }
                } label: {
                    Icon(.moreHorizontal, size: 18, color: Theme.Color.appTextStrong)
                        .frame(width: 34, height: 34)
                        .background(Circle().fill(Theme.Color.appSurfaceSunken))
                        .pointerLift(cornerRadius: Radii.pill)
                        // A Menu's button is as big as its label's frame: a real 44 pt frame around the 34 pt circle.
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("More actions")
                .accessibilityIdentifier("mailItemDetail_overflow")
            }
        }
    }
}

// MARK: - AI elf strip renderer

/// Sky-gradient extracted-info card. Renders `AIElfStripContent` per the
/// `ElfStrip` block in `mail-detail.jsx:137-198`.
public struct AIElfStripView: View {
    public let content: AIElfStripContent

    public init(content: AIElfStripContent) {
        self.content = content
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .center, spacing: Spacing.s2) {
                Icon(.sparkles, size: 13, color: Theme.Color.appTextInverse)
                    .frame(width: 24, height: 24)
                    .background(Theme.Color.primarySolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                Text(content.headline)
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.primary800)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let badge = content.trailingBadge {
                    Text(badge)
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Theme.Color.primaryInkStrong)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, 2)
                        .background(Theme.Color.appSurface)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.pill)
                                .stroke(Theme.Color.primary100, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: Radii.pill))
                        .accessibilityIdentifier("mailItemDetail_aiElfBadge")
                }
                if let onRedo = content.onRedo {
                    Button(action: { onRedo() }) {
                        HStack(spacing: 3) {
                            Icon(.arrowsRepeat, size: 11, color: Theme.Color.primaryInkStrong)
                            Text("Redo")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(Theme.Color.primaryInkStrong)
                        }
                        .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("mailItemDetail_aiElfRedo")
                }
            }
            Text(content.summary)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.primary900)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
            if !content.bullets.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    ForEach(content.bullets) { bullet in
                        AIElfBulletRow(bullet: bullet)
                    }
                }
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s3)
        .background(
            LinearGradient(
                colors: [Theme.Color.primary50, Theme.Color.primary100],
                startPoint: .top,
                endPoint: .bottom
            )
        )
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl)
                .stroke(Theme.Color.primary100, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl))
    }
}

private struct AIElfBulletRow: View {
    let bullet: AIElfBullet

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(bullet.icon, size: 10, color: Theme.Color.primaryInkStrong)
                .frame(width: 16, height: 16)
                .background(Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.xs)
                        .stroke(Theme.Color.primary100, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.xs))
                .padding(.top, 1)
            (
                Text(bullet.label).font(.system(size: 12, weight: .bold))
                    .foregroundColor(Theme.Color.appText)
                    + Text(bullet.text.map { " — \($0)" } ?? "")
                    .pantopusTextStyle(.caption)
                    .foregroundColor(Theme.Color.appTextStrong)
            )
            .fixedSize(horizontal: false, vertical: true)
        }
    }
}

// MARK: - Attachments row renderer

/// Section-card render for `AttachmentsRowContent`. Per `mail-detail.jsx:289`,
/// each row is a 36×44 type-color tile + name + meta + 32pt download button.
public struct AttachmentsRowView: View {
    public let content: AttachmentsRowContent

    public init(content: AttachmentsRowContent) {
        self.content = content
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            HStack(spacing: Spacing.s1) {
                Text(content.title.uppercased())
                    .font(.system(size: 11, weight: .bold))
                    .tracking(0.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text("· \(content.items.count)")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextMuted)
                Spacer()
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.top, Spacing.s2)
            .padding(.bottom, Spacing.s2)
            .accessibilityAddTraits(.isHeader)
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            ForEach(Array(content.items.enumerated()), id: \.element.id) { index, item in
                AttachmentRow(item: item)
                if index < content.items.count - 1 {
                    Rectangle()
                        .fill(Theme.Color.appBorderSubtle)
                        .frame(height: 1)
                        .padding(.leading, 60)
                }
            }
        }
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl))
    }
}

private struct AttachmentRow: View {
    let item: AttachmentItem

    var body: some View {
        Button(action: { item.onTap() }) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                tile
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                    if let meta = item.meta {
                        Text(meta)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: Spacing.s0)
                Icon(.download, size: 14, color: Theme.Color.appTextStrong)
                    .frame(width: 32, height: 32)
                    .background(Circle().fill(Theme.Color.appSurfaceSunken))
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("mailItemDetail_attachment_\(item.id)")
    }

    @ViewBuilder private var tile: some View {
        let tokens = AttachmentTileTokens.tokens(for: item.kind)
        Text(tokens.label)
            .font(.system(size: 9, weight: .bold))
            .tracking(0.4)
            .foregroundStyle(tokens.foreground)
            .frame(width: 36, height: 44)
            .background(tokens.background)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.sm)
                    .stroke(tokens.border, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.sm))
    }
}

/// Per-kind tile colors. Lifted from the design defaults — PDF tile is
/// red-50 / red-700 / red-200; image tile is sky; video is rose; link is
/// neutral. Each pair sits on the documented per-feature palette
/// exception so the shell file is the only place these hex literals
/// appear.
private enum AttachmentTileTokens {
    struct Tokens {
        let label: String
        let background: Color
        let foreground: Color
        let border: Color
    }

    static func tokens(for kind: AttachmentKind) -> Tokens {
        switch kind {
        case .pdf:
            // CSS fee2e2 / b91c1c / fecaca
            Tokens(
                label: "PDF",
                background: Color(red: 0xFE / 255.0, green: 0xE2 / 255.0, blue: 0xE2 / 255.0),
                foreground: Color(red: 0xB9 / 255.0, green: 0x1C / 255.0, blue: 0x1C / 255.0),
                border: Color(red: 0xFE / 255.0, green: 0xCA / 255.0, blue: 0xCA / 255.0)
            )
        case .image:
            // CSS dbeafe / 1d4ed8 / bfdbfe
            Tokens(
                label: "IMG",
                background: Color(red: 0xDB / 255.0, green: 0xEA / 255.0, blue: 0xFE / 255.0),
                foreground: Color(red: 0x1D / 255.0, green: 0x4E / 255.0, blue: 0xD8 / 255.0),
                border: Color(red: 0xBF / 255.0, green: 0xDB / 255.0, blue: 0xFE / 255.0)
            )
        case .video:
            // CSS fce7f3 / be185d / fbcfe8
            Tokens(
                label: "VID",
                background: Color(red: 0xFC / 255.0, green: 0xE7 / 255.0, blue: 0xF3 / 255.0),
                foreground: Color(red: 0xBE / 255.0, green: 0x18 / 255.0, blue: 0x5D / 255.0),
                border: Color(red: 0xFB / 255.0, green: 0xCF / 255.0, blue: 0xE8 / 255.0)
            )
        case .audio:
            // CSS ede9fe / 6d28d9 / ddd6fe
            Tokens(
                label: "AUD",
                background: Color(red: 0xED / 255.0, green: 0xE9 / 255.0, blue: 0xFE / 255.0),
                foreground: Color(red: 0x6D / 255.0, green: 0x28 / 255.0, blue: 0xD9 / 255.0),
                border: Color(red: 0xDD / 255.0, green: 0xD6 / 255.0, blue: 0xFE / 255.0)
            )
        case .link:
            // CSS f3f4f6 / 374151 / e5e7eb
            Tokens(
                label: "URL",
                background: Color(red: 0xF3 / 255.0, green: 0xF4 / 255.0, blue: 0xF6 / 255.0),
                foreground: Color(red: 0x37 / 255.0, green: 0x41 / 255.0, blue: 0x51 / 255.0),
                border: Color(red: 0xE5 / 255.0, green: 0xE7 / 255.0, blue: 0xEB / 255.0)
            )
        case .other:
            Tokens(
                label: "FILE",
                background: Color(red: 0xF3 / 255.0, green: 0xF4 / 255.0, blue: 0xF6 / 255.0),
                foreground: Color(red: 0x37 / 255.0, green: 0x41 / 255.0, blue: 0x51 / 255.0),
                border: Color(red: 0xE5 / 255.0, green: 0xE7 / 255.0, blue: 0xEB / 255.0)
            )
        }
    }
}
