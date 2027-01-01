//
//  LegalContentView.swift
//  Pantopus
//
//  A19.1 Privacy Policy + A19.2 Terms of Service — long-form legal viewer.
//  Reshaped from the old flat block list into the A19 archetype:
//
//    • `DocMetaStrip`   — "Last updated <date> · v<version>"
//    • `LegalTOCCard`   — collapsible "Jump to section" that scrolls to an anchor
//    • `LegalSection`   — primary-tinted numbered headings + paragraph / sub-
//                         heading / bullet body blocks
//    • `BackToTopFab`   — fades in once the reader scrolls past the TOC
//
//  Privacy + Terms share one scaffold; only the slot content (meta, TOC,
//  sections, contact footer) changes. The copy is stored as structured data
//  and mirrored word-for-word with Android (`settings/legal/LegalScreens.kt`).
//
//  The remaining bundled docs (Acceptable use / Cookies / Open-source) are not
//  part of the A19 design, so they keep the legacy flat renderer until they
//  get their own pass.
//

import SwiftUI

// swiftlint:disable file_length

// MARK: - Entry point (doc routing)

public struct LegalContentView: View {
    let document: LegalDocument
    private let onBack: @MainActor () -> Void

    public init(document: LegalDocument, onBack: @escaping @MainActor () -> Void) {
        self.document = document
        self.onBack = onBack
    }

    public var body: some View {
        switch document {
        case .privacy, .terms:
            LegalLongFormView(document: document, onBack: onBack)
        case .acceptableUse, .cookies, .openSource:
            LegacyLegalContentView(document: document, onBack: onBack)
        }
    }
}

// MARK: - Long-form scaffold (stateful host)

/// Owns the two pieces of scroll state the A19 scaffold needs — whether the
/// TOC is expanded, and whether the reader has scrolled past it — and feeds
/// them into the stateless `LegalScaffold`. The scaffold publishes its live
/// scroll offset back up via `LegalScrollOffsetKey`.
struct LegalLongFormView: View {
    let document: LegalDocument
    let onBack: @MainActor () -> Void

    @State private var tocOpen = true
    @State private var showBackToTop = false
    @State private var showsShareSheet = false

    var body: some View {
        LegalScaffold(
            model: LegalDocs.model(for: document),
            title: document.title,
            accessibilityID: "legalContent.\(document.rawValue)",
            tocOpen: tocOpen,
            showBackToTop: showBackToTop,
            onShare: openShare,
            shareSheet: shareSheet,
            onBack: onBack
        ) {
            withAnimation(Motion.screenTransition) { tocOpen.toggle() }
        }
        .onPreferenceChange(LegalScrollOffsetKey.self) { offset in
            // Mirror the design threshold: the fab appears past `scrollTop > 220`.
            showBackToTop = offset > 220
        }
    }

    /// Behind the bar's Share: on an iPad the share sheet is a popover pointing at it.
    private var shareSheet: @MainActor @Sendable () -> AnyView {
        { AnyView(Color.clear.systemShareSheet(isPresented: $showsShareSheet) { shareURL.map { [$0] } ?? [] }) }
    }

    /// The document's public web page, which Share hands out.
    private var shareURL: URL? {
        document.publicPath.flatMap { URL(string: InviteLinks.publicPageURLString(path: $0)) }
    }

    /// Opens the share sheet, or `nil` (no Share) without a public page.
    private var openShare: (@MainActor () -> Void)? {
        guard shareURL != nil else { return nil }
        return { showsShareSheet = true }
    }
}

/// The stateless A19 legal scaffold — top bar + meta strip + scrollable TOC /
/// sectioned body + back-to-top fab. Scroll state (`tocOpen` / `showBackToTop`)
/// is injected so the live host can drive it and snapshot tests can pin a
/// specific frame.
struct LegalScaffold: View {
    let model: LegalDocModel
    let title: String
    let accessibilityID: String
    let tocOpen: Bool
    let showBackToTop: Bool
    /// Opens the share sheet for the document's public page; `nil` hides Share.
    var onShare: (@MainActor () -> Void)?
    /// The share sheet itself, drawn behind the Share button it opens from.
    var shareSheet: (@MainActor @Sendable () -> AnyView)?
    let onBack: @MainActor () -> Void
    let onToggleTOC: () -> Void

    /// Anchor for the top of the document (the TOC card). Section anchors are
    /// `LegalSection`'s own `"sec-<n>"` ids.
    static let topAnchorID = "sec-0"
    private let scrollSpace = "legalScroll"

    /// The document's width inside the reading column: where it holds two columns (an iPad window), the contents stay
    /// beside the text.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The text's column beside the contents: the reading width, grown with the text size.
    @ScaledMetric(relativeTo: .body) private var readingWidth: CGFloat = 672
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList

    /// The contents in a column of their own on the left, the text beside them; else the contents card above the text.
    /// Beside the list of documents they are a third pane, which takes more room.
    private var contentsBeside: Bool {
        WideLayout.splits(width: width, dynamicTypeSize: typeSize)
            && (!isOpenedBesideList || width >= ListBesideDetailWidth.minimumDetailWithPanel)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(
                title: title,
                onBack: onBack,
                action: shareAction
            )
            DocMetaStrip(lastUpdated: model.lastUpdated, version: model.version)
            ScrollViewReader { proxy in
                HStack(alignment: .top, spacing: Spacing.s0) {
                    if contentsBeside {
                        ScrollView {
                            contents(proxy)
                                .padding(Spacing.s5)
                        }
                        .frame(width: Self.contentsWidth)
                        .background(Theme.Color.appBg)
                        .overlay(alignment: .trailing) {
                            Rectangle().fill(Theme.Color.appBorderSubtle).frame(width: 1)
                        }
                    }
                    ZStack(alignment: .bottomTrailing) {
                        ScrollView {
                            VStack(alignment: .leading, spacing: Spacing.s0) {
                                if contentsBeside {
                                    Color.clear.frame(height: 0).id(Self.topAnchorID)
                                } else {
                                    contents(proxy)
                                        .id(Self.topAnchorID)
                                }

                                ForEach(Array(model.sections.enumerated()), id: \.offset) { index, section in
                                    LegalSectionBody(number: index + 1, section: section)
                                }

                                LegalContactFooter(email: model.contactEmail, label: model.contactLabel)
                                    .padding(.top, Spacing.s4)
                                    .padding(.bottom, Spacing.s2)
                            }
                            // Beside the contents, or the list of documents, the text keeps the reading width, in the
                            // middle of its side.
                            .frame(maxWidth: contentsBeside || isOpenedBesideList ? readingWidth : .infinity, alignment: .leading)
                            .padding(.horizontal, Spacing.s5)
                            .padding(.top, 14)
                            .padding(.bottom, Spacing.s6)
                            .frame(maxWidth: .infinity)
                            .background(scrollOffsetReader)
                        }
                        .coordinateSpace(name: scrollSpace)
                        .background(Theme.Color.appSurface)

                        BackToTopFab(isVisible: showBackToTop) {
                            withAnimation(Motion.screenTransition) {
                                proxy.scrollTo(Self.topAnchorID, anchor: .top)
                            }
                        }
                        .padding(Spacing.s4)
                    }
                }
            }
        }
        // The width the reading column leaves the document (its side padding taken off), so the contents go beside
        // the text only where the document really has that room: an iPad window it widens on, not the open Duo's
        // 672 pt column.
        .onGeometryChange(for: CGFloat.self) { $0.size.width - $0.safeAreaInsets.leading - $0.safeAreaInsets.trailing } action: {
            width = $0
        }
        .background(Theme.Color.appSurface)
        // On an iPad window that holds two columns the document takes the window's whole width.
        .wideColumnsScreen()
        .accessibilityIdentifier(accessibilityID)
    }

    /// The contents' column beside the text.
    private static let contentsWidth: CGFloat = 300

    /// "Jump to section": a row per section scrolls the text to it.
    private func contents(_ proxy: ScrollViewProxy) -> some View {
        LegalTOCCard(
            items: model.sectionTitles,
            isOpen: tocOpen,
            onToggle: onToggleTOC
        ) { index in
            withAnimation(Motion.screenTransition) {
                proxy.scrollTo("sec-\(index + 1)", anchor: .top)
            }
        }
    }

    /// Top-bar Share, present only when there's a public page to share.
    private var shareAction: ContentDetailTopBarAction? {
        guard onShare != nil else { return nil }
        return ContentDetailTopBarAction(icon: .share, accessibilityLabel: "Share", dialogs: shareSheet) {
            Task { @MainActor in onShare?() }
        }
    }

    /// Reports the distance scrolled below the top of the content (positive =
    /// scrolled down) so the host can toggle the back-to-top fab.
    private var scrollOffsetReader: some View {
        GeometryReader { geo in
            Color.clear.preference(
                key: LegalScrollOffsetKey.self,
                value: -geo.frame(in: .named(scrollSpace)).minY
            )
        }
    }
}

private struct LegalScrollOffsetKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = nextValue()
    }
}

// MARK: - Section body + blocks

private struct LegalSectionBody: View {
    let number: Int
    let section: LegalDocSection

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            LegalSection(number: number, title: section.title)
            ForEach(Array(section.blocks.enumerated()), id: \.offset) { _, block in
                LegalBlockView(block: block)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct LegalBlockView: View {
    let block: LegalBlock

    var body: some View {
        switch block {
        case let .paragraph(text):
            Text(verbatim: text)
                .pantopusTextStyle(.small)
                .foregroundColor(Theme.Color.appText)
                .pantopusLineHeight(.small)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, Spacing.s3)
        case let .rich(runs):
            paragraphText(runs)
                .pantopusLineHeight(.small)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, Spacing.s3)
        case let .subheading(text):
            Text(verbatim: text)
                .pantopusTextStyle(.small)
                .fontWeight(.bold)
                .foregroundColor(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s1)
        case let .bullets(items):
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    LegalBulletRow(text: item)
                }
            }
            .padding(.bottom, Spacing.s3)
        }
    }

    /// Builds a single `Text` from the inline runs, emphasising defined terms
    /// in bold — the native mirror of the design's `<DT>` spans.
    private func paragraphText(_ runs: [LegalRun]) -> Text {
        runs.reduce(Text(verbatim: "")) { partial, run in
            let piece = Text(verbatim: run.text).pantopusTextStyle(.small)
            return partial + (run.bold ? piece.fontWeight(.bold) : piece)
        }
        .foregroundColor(Theme.Color.appText)
    }
}

private struct LegalBulletRow: View {
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Circle()
                .fill(Theme.Color.primary600)
                .frame(width: 5, height: 5)
                .padding(.top, 7)
            Text(verbatim: text)
                .pantopusTextStyle(.small)
                .foregroundColor(Theme.Color.appText)
                .pantopusLineHeight(.small)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

// MARK: - Contact footer

private struct LegalContactFooter: View {
    @Environment(\.openURL) private var openURL
    let email: String
    let label: String

    var body: some View {
        Button {
            if let url = URL(string: "mailto:\(email)") { openURL(url) }
        } label: {
            card
        }
        .buttonStyle(.plain)
        .pointerCardHover(cornerRadius: Radii.lg)
        .accessibilityIdentifier("legalContactFooter")
        .accessibilityLabel("\(label) \(email)")
    }

    private var card: some View {
        HStack(spacing: Spacing.s3) {
            Icon(.mail, size: 16, strokeWidth: 2, color: Theme.Color.primaryInk)
                .frame(width: 36, height: 36)
                .background(Circle().fill(Theme.Color.appSurface))
                .overlay(Circle().strokeBorder(Theme.Color.primary100, lineWidth: 1))
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: label)
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundColor(Theme.Color.appText)
                Text(verbatim: email)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundColor(Theme.Color.primaryInkStrong)
            }
            Spacer(minLength: Spacing.s2)
            Icon(.arrowUpRight, size: 16, strokeWidth: 2.2, color: Theme.Color.primaryInk)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, 14)
        .background(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(Theme.Color.primary50)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.primary100, lineWidth: 1)
        )
    }
}

// MARK: - Legacy flat renderer (Acceptable use / Cookies / Open-source)

/// The pre-A19 flat block renderer, retained for the three bundled docs that
/// aren't part of the A19 long-form design.
private struct LegacyLegalContentView: View {
    let document: LegalDocument
    let onBack: @MainActor () -> Void

    var body: some View {
        ContentDetailShell(
            title: document.title,
            onBack: onBack,
            header: { headerView },
            body: { documentBody }
        )
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("legalContent.\(document.rawValue)")
    }

    private var headerView: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(document.title)
                .pantopusTextStyle(.h2)
                .foregroundStyle(Theme.Color.appText)
            Text("Last updated: \(Self.lastUpdated)")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s2)
    }

    private var documentBody: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            ForEach(Array(blocks(for: document).enumerated()), id: \.offset) { _, block in
                switch block {
                case let .heading(text):
                    Text(text)
                        .pantopusTextStyle(.h3)
                        .foregroundStyle(Theme.Color.appText)
                case let .paragraph(text):
                    Text(text)
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                case let .bullet(text):
                    HStack(alignment: .top, spacing: Spacing.s2) {
                        Text("•")
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Text(text)
                            .pantopusTextStyle(.body)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s4)
    }

    private enum Block {
        case heading(String)
        case paragraph(String)
        case bullet(String)
    }

    private static let lastUpdated = "2026-05-01"

    private func blocks(for doc: LegalDocument) -> [Block] {
        switch doc {
        case .acceptableUse: Self.acceptableUse
        case .cookies: Self.cookies
        case .openSource: Self.openSource
        default: []
        }
    }

    private static let acceptableUse: [Block] = [
        .paragraph("Pantopus is built around real homes and real people. Help keep it kind, useful, and honest."),
        .heading("Not allowed"),
        .bullet("Harassment, threats, or hate speech."),
        .bullet("Spam, including unsolicited promotion of unrelated businesses."),
        .bullet("Impersonating another person or a business."),
        .bullet("Posting illegal content or coordinating illegal activity."),
        .heading("Enforcement"),
        .paragraph(
            "Violations may lead to content removal, account suspension, or permanent removal. " +
                "Repeated abuse can also be reported to the relevant authorities."
        )
    ]

    private static let cookies: [Block] = [
        .paragraph(
            "On the mobile app we use device storage for: session tokens, push-notification routing, " +
                "and a small cache of recently loaded content. We don't use third-party advertising cookies."
        ),
        .heading("Web"),
        .paragraph(
            "On the web, we use cookies to keep you signed in and to remember your light/dark mode preference. " +
                "We count page visits without cookies and without linking them to your account. Before you have an account, " +
                "a random number kept in your browser joins the steps of an address lookup or a card."
        ),
        .heading("How you use Pantopus"),
        .paragraph(
            "Linking how you use Pantopus to your account is off unless you turn it on in Settings → Visibility preferences. " +
                "Turning it off again unlinks what was linked."
        )
    ]

    private static let openSource: [Block] = [
        .paragraph(
            "Pantopus is built on shoulders of giants. We owe thanks to the maintainers of every library below. " +
                "Full license texts ship with each app build."
        ),
        .heading("iOS"),
        .bullet("SwiftUI — Apple"),
        .bullet("Lucide icons — Lucide contributors"),
        .heading("Android"),
        .bullet("Jetpack Compose — Google"),
        .bullet("Hilt — Google"),
        .bullet("Moshi — Square"),
        .heading("Backend"),
        .bullet("Express — OpenJS Foundation"),
        .bullet("Supabase — Supabase Inc."),
        .bullet("Stripe SDK — Stripe Inc.")
    ]
}

#Preview("Privacy — TOC expanded") {
    LegalScaffold(
        model: LegalDocs.privacy,
        title: "Privacy policy",
        accessibilityID: "legalContent.privacy",
        tocOpen: true,
        showBackToTop: false,
        onShare: {},
        onBack: {},
        onToggleTOC: {}
    )
}

#Preview("Terms — collapsed reading") {
    LegalScaffold(
        model: LegalDocs.terms,
        title: "Terms of service",
        accessibilityID: "legalContent.terms",
        tocOpen: false,
        showBackToTop: true,
        onShare: {},
        onBack: {},
        onToggleTOC: {}
    )
}
