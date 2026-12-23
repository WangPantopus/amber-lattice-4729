//
//  CardPageView.swift
//  Pantopus
//
//  A card's own page on the website (`/cards/<kind>`), shown inside the app.
//  Every card but Christmas is written, sealed and handed on by its link
//  there, exactly as on pantopus.com, so a new occasion needs no new build.
//  The app adds its own bar, and hands the page what goes along from the
//  sheet or a search: who it's for and what it says, on this phone only and
//  never in the address.
//

import QuickLook
import SwiftUI
import WebKit

/// What goes along to a card's page: for the card for any occasion, what to write under its picture and whether it's for a
/// hard day; for any card, the name for the envelope ("Mom") and which picture it opens on.
public struct CardGoing: Sendable, Hashable {
    var words = ""
    var quiet = false
    var to: String?
    /// One of its page's pictures, or `yours` for an empty frame.
    var picture: String?

    static let yours = "yours"
}

extension CardGoing {
    /// With the words a search ended on.
    init(own found: CardSheetSearch.Found) {
        self.init(words: found.own?.says ?? "", quiet: found.own?.quiet ?? false, to: found.person?.name)
    }
}

/// Which page to show.
public struct CardPage: Sendable, Hashable {
    /// The last part of its address.
    let slug: String
    var going = CardGoing()

    /// The cards made on this phone, each with its link and the way to take it back.
    static let made = CardPage(slug: "made")

    var url: URL? {
        guard Self.isName(slug) else { return nil }
        let picture = going.picture.flatMap { Self.isName($0) ? "?picture=\($0)" : nil } ?? ""
        return URL(string: InviteLinks.publicPageURLString(path: "/cards/\(slug)") + picture)
    }

    private static func isName(_ text: String) -> Bool {
        text.range(of: "^[a-z0-9][a-z0-9-]{0,63}$", options: .regularExpression) != nil
    }
}

struct CardPageView: View {
    /// To the sheet, from a page that leads to all the cards.
    let onSheet: @MainActor () -> Void
    let onBack: @MainActor () -> Void
    /// Kept by the stack while an iPad's window changes size or a Duo folds, so a card half made stays: its photo, its
    /// signature, the link just sealed.
    @State private var model: CardPageModel

    init(
        model: CardPageModel,
        onSheet: @escaping @MainActor () -> Void,
        onBack: @escaping @MainActor () -> Void
    ) {
        _model = State(initialValue: model)
        self.onSheet = onSheet
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            ZStack {
                if model.phase == .failed {
                    ErrorState(headline: "Couldn’t open this card", message: "Check your connection and try again.") { model.load() }
                } else {
                    CardPageWeb(model: model)
                        // The page keeps clear of the Home indicator and the keyboard itself.
                        .ignoresSafeArea(edges: .bottom)
                        .accessibilityIdentifier("cardPage.web")
                }
                if model.phase == .loading {
                    ProgressView().tint(MailPaper.tableCream)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(model.tint.ignoresSafeArea())
        // The page is a table in the evening whatever the phone's setting, and so is what the app draws around it.
        .environment(\.colorScheme, .dark)
        .toolbar(.hidden, for: .navigationBar)
        .hidesTabBar()
        // The table runs across the whole window, as on the web; on a half folded Duo it takes the page beside the fold.
        .readableColumnWidens(from: 0)
        .readableColumnBesideFold()
        .quickLookPreview($model.file)
        .onAppear { model.onSheet = onSheet }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("cardPage")
    }

    private var header: some View {
        HStack(spacing: Spacing.s1) {
            Button {
                if model.webView.canGoBack { model.webView.goBack() } else { onBack() }
            } label: {
                Icon(.chevronLeft, size: 24, color: MailPaper.tableCream)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("cardPageBack")
            Text(title)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(MailPaper.tableCream)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
        }
        .padding(.horizontal, Spacing.s1)
        .padding(.top, Spacing.s2)
        .topBarSpansWindow()
    }

    /// Its name on the sheet; the one for any occasion says what to do, which fits a hard day too.
    private var title: String {
        if model.page.slug == CardPage.made.slug { return "Cards you made" }
        let kind = HolidayCardDoors.shared.sheet?.sheet.kinds.first { $0.slug == model.page.slug }
        guard let kind, kind.kind != CardSheetList.anyOccasion else { return "Write a card" }
        return kind.name
    }
}

/// The page is the model's and outlives this view. When the window goes from one column to two halves or back, the new view
/// comes up before the old one goes, so each has a frame of its own, and the last one on screen holds the page.
private struct CardPageWeb: UIViewRepresentable {
    let model: CardPageModel

    func makeUIView(context _: Context) -> CardPageFrame {
        if model.webView.url == nil { model.load() }
        return CardPageFrame(holding: model.webView)
    }

    func updateUIView(_: CardPageFrame, context _: Context) {}
}

private final class CardPageFrame: UIView {
    private let web: WKWebView

    init(holding web: WKWebView) {
        self.web = web
        super.init(frame: .zero)
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) {
        nil
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil, web.superview !== self { addSubview(web) }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if web.superview === self, !bounds.isEmpty { web.frame = bounds }
    }
}
