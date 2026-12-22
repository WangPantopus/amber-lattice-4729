//
//  StoryMediaHero.swift
//  Pantopus
//
//  A story's pictures (AYM contract §7b, founder 2026-12-03: "they need to
//  come back all of them everywhere"): each outlet's own picture from its own
//  address, never copied, always credited and linked. The lead card shows
//  the first with its credit in a chip; the Story Reader swipes through them,
//  and a picture or its credit opens the story it is from outside the app.
//

import SwiftUI

/// The outlets' pictures (AYM contract §7b), from each outlet's own address. In the reader: one at a time, swiped
/// through, each credited under it ("Photo: The Columbian · Shown from columbian.com ↗"), and the picture and its credit
/// open the story it is from outside the app. On a card: the first picture, its credit in a chip. A picture that can't
/// load leaves the carousel; with none left, the story's masthead takes their place at their height.
struct StoryMediaHero: View {
    let items: [AroundYouMediaDTO]
    let compact: Bool
    let ink: StoryHeroInk
    let fallback: AroundYouHeroDTO.Masthead?
    let onOpenLink: (@MainActor (URL) -> Void)?
    /// The picture on screen, by address.
    @State private var page: String
    /// Pictures that couldn't load, by address.
    @State private var failed: Set<String> = []

    init(
        items: [AroundYouMediaDTO],
        compact: Bool,
        ink: StoryHeroInk,
        fallback: AroundYouHeroDTO.Masthead?,
        onOpenLink: (@MainActor (URL) -> Void)?
    ) {
        self.items = items
        self.compact = compact
        self.ink = ink
        self.fallback = fallback
        self.onOpenLink = onOpenLink
        _page = State(initialValue: items.first?.url ?? "")
    }

    /// The pictures that can show: web addresses that haven't failed to load.
    private var shown: [AroundYouMediaDTO] {
        items.filter { ExternalLink.webURL($0.url) != nil && !failed.contains($0.url) }
    }

    private var height: CGFloat {
        compact ? 160 : 220
    }

    var body: some View {
        let shown = shown
        if shown.isEmpty {
            StoryMastheadHero(
                masthead: fallback ?? AroundYouHeroDTO.Masthead(eyebrow: "", callout: "", caption: nil),
                compact: compact,
                minHeight: height
            )
        } else if compact {
            cardPicture(shown[0])
        } else {
            carousel(shown)
        }
    }

    // MARK: - On a card

    private func cardPicture(_ item: AroundYouMediaDTO) -> some View {
        picture(item)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(alignment: .bottomLeading) {
                if let credit = item.creditText {
                    Text(credit)
                        .scaledFont(10, weight: .semibold, relativeTo: .caption2)
                        .foregroundStyle(ReaderMasthead.callout)
                        .lineLimit(1)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, 3)
                        .background(ReaderMasthead.mapLabelBackground, in: Capsule())
                        .padding(Spacing.s2)
                }
            }
            // The card reads the credit with the story.
            .accessibilityHidden(true)
    }

    // MARK: - In the reader

    private func carousel(_ shown: [AroundYouMediaDTO]) -> some View {
        let current = shown.first { $0.url == page } ?? shown[0]
        return VStack(alignment: .leading, spacing: Spacing.s1 + 2) {
            TabView(selection: $page) {
                ForEach(shown, id: \.url) { item in
                    readerPicture(item)
                        .tag(item.url)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: shown.count > 1 ? .automatic : .never))
            .frame(height: height)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .onChange(of: shown.map(\.url)) { _, urls in
                // The picture on screen couldn't load: the next one shows.
                if !urls.contains(page), let first = urls.first { page = first }
            }
            credit(current)
        }
    }

    private func readerPicture(_ item: AroundYouMediaDTO) -> some View {
        let link = linkURL(item)
        let words = [item.alt, item.creditText].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ". ")
        return picture(item)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .clipped()
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl, when: link != nil)
            .onTapGesture { if let link { onOpenLink?(link) } }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(words.isEmpty ? "Photo" : words)
            .accessibilityAddTraits(link == nil ? .isImage : [.isImage, .isLink])
            .accessibilityHint(link == nil ? "" : "Opens the story it is from.")
            .accessibilityAction { if let link { onOpenLink?(link) } }
            .accessibilityIdentifier(link == nil ? "storyReader.photo" : "storyReader.photoLink")
    }

    /// "Photo: The Columbian · Shown from columbian.com ↗": opens the story the picture is from, where it has one.
    @ViewBuilder
    private func credit(_ item: AroundYouMediaDTO) -> some View {
        let words = [item.creditText, item.license].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        if !words.isEmpty {
            if let link = linkURL(item) {
                Button { onOpenLink?(link) } label: {
                    Text("\(words) ↗")
                        .scaledFont(11, relativeTo: .caption2)
                        .foregroundStyle(ink.textSecondary)
                        .multilineTextAlignment(.leading)
                        .lineLimit(2)
                        .hitArea(vertical: Spacing.s3)
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityLabel(words)
                .accessibilityAddTraits(.isLink)
                .accessibilityHint("Opens the story it is from.")
                .accessibilityIdentifier("storyReader.photoCredit")
            } else {
                Text(words)
                    .scaledFont(11, relativeTo: .caption2)
                    .foregroundStyle(ink.textSecondary)
                    .lineLimit(2)
                    .accessibilityIdentifier("storyReader.photoCredit")
            }
        }
    }

    // MARK: - Both

    /// The picture from the outlet's own address: a plain box while it loads; one that can't load is dropped.
    private func picture(_ item: AroundYouMediaDTO) -> some View {
        CachedAsyncImage(url: ExternalLink.webURL(item.url), maxPixelSize: 1600) { phase in
            switch phase {
            case let .success(image):
                image.resizable().scaledToFill()
            case .failure:
                Rectangle().fill(ink.border.opacity(0.4))
                    .onAppear { failed.insert(item.url) }
            default:
                Rectangle().fill(ink.border.opacity(0.4))
            }
        }
    }

    /// The story the picture is from, when the reader can open it (a web address; never on a card).
    private func linkURL(_ item: AroundYouMediaDTO) -> URL? {
        guard onOpenLink != nil else { return nil }
        return ExternalLink.webURL(item.link)
    }
}
