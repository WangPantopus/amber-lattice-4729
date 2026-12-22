//
//  MomentsFieldGuide.swift
//  Pantopus
//
//  The reader's own field guide ("Pulse, reinvented" phase 2; CONTRACT 7f): the field cards they collected, newest
//  first, 30 a page. Only the card's words are kept (no picture), so a card stays after the post ends. It is private
//  to its owner: nobody else sees who collected what. Opened from a collected card in the viewer. Step decks saved
//  with "Save the steps" (CONTRACT 7g) are listed first: only their words, each step's caption and voice tip.
//

import SwiftUI

struct MomentsFieldGuide: View {
    let onClose: () -> Void
    @Environment(\.openURL) private var openURL
    @State private var entries: [FieldGuidePageDTO.Entry] = []
    @State private var decks: [SavedDeckDTO] = []
    @State private var next: String?
    @State private var reading = true
    @State private var failed = false
    /// The sheet's width, for the cards side by side; read before the list is in, so it never opens one across first.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// Two across where the sheet holds two phone-wide columns (the page sheet from My Atlas on an iPad); one across
    /// everywhere else, as on a phone.
    private var across: Int {
        let columns = width - 2 * Spacing.s4 + 2 * WideLayout.margin
        return WideLayout.splits(width: columns, dynamicTypeSize: dynamicTypeSize) ? 2 : 1
    }

    var body: some View {
        // No NavigationStack: shown as a sheet from inside the viewer, a guide with one was shown again about once a
        // second; a plain header with Done holds still.
        VStack(spacing: 0) {
            ZStack {
                Text("Your field guide")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                HStack {
                    Spacer()
                    Button("Done", action: onClose)
                        .font(.system(size: 17, weight: .semibold))
                        .accessibilityIdentifier("moments.fieldGuide.done")
                }
            }
            .padding(.horizontal, Spacing.s4)
            .frame(height: 52)
            Group {
                if reading, entries.isEmpty, decks.isEmpty {
                    ProgressView()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .accessibilityLabel("Loading your field guide")
                } else if failed, entries.isEmpty, decks.isEmpty {
                    EmptyState(
                        icon: .bookmark,
                        headline: "Your field guide couldn't load",
                        subcopy: "Check your connection and try again.",
                        cta: EmptyState.CTA(title: "Try again") { await load(reset: true) }
                    )
                } else if entries.isEmpty, decks.isEmpty {
                    EmptyState(
                        icon: .bookmark,
                        headline: "Nothing here yet",
                        subcopy: "Tap a dot on a thing in someone's photo, then Collect its card."
                    )
                } else {
                    list
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        }
        .background(Theme.Color.appBg.ignoresSafeArea())
        .task { await load(reset: true) }
        .accessibilityIdentifier("moments.fieldGuide")
    }

    private var list: some View {
        List {
            if !decks.isEmpty {
                Section("Steps you saved") {
                    ForEach(sideBySide(decks)) { row in
                        FieldGuideRow(row: row) { deck, alone in
                            MomentsSavedDeckRow(deck: deck, swipes: alone) { Task { await letGo(deck) } }
                        }
                    }
                }
            }
            Section {
                ForEach(sideBySide(entries)) { row in
                    FieldGuideRow(row: row) { entry, alone in card(entry, swipes: alone) }
                }
                if next != nil {
                    Button("Show more") { Task { await load(reset: false) } }
                        .disabled(reading)
                        .accessibilityIdentifier("moments.fieldGuide.more")
                }
            } footer: {
                Text("Only you see your field guide. Cards stay here after the post ends.")
            }
        }
    }

    /// The items a row of the list holds, in their order: `across` of them.
    private func sideBySide<Item: Identifiable>(_ items: [Item]) -> [FieldGuideRowItems<Item>] {
        let across = across
        return stride(from: 0, to: items.count, by: across).map { start in
            FieldGuideRowItems(items: Array(items[start..<min(start + across, items.count)]), across: across)
        }
    }

    /// `swipes`: "Let it go" as a swipe too, on a card that has its row to itself.
    private func card(_ entry: FieldGuidePageDTO.Entry, swipes: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            (Text("Likely \(entry.card.name ?? "something")").bold() + Text(entry.card.scientific.map { "  \($0)" } ?? "").italic())
                .font(.system(size: 16))
                .foregroundStyle(Theme.Color.appText)
            Text(entry.card.why)
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let caution = entry.card.caution {
                Text(caution)
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(Theme.Color.warningStrong)
            }
            if let source = entry.card.source, let url = MomentDotCard.openable(source.url) {
                Button(source.title) { openURL(url) }
                    .font(.system(size: 13.5, weight: .semibold))
                    .buttonStyle(.borderless)
            }
            // Also as a swipe; here so it can be found.
            Button("Let it go", role: .destructive) { Task { await letGo(entry) } }
                .font(.system(size: 13.5, weight: .semibold))
                .buttonStyle(.borderless)
                .accessibilityIdentifier("moments.fieldGuide.letGo")
        }
        .padding(.vertical, 4)
        .swipeActions {
            if swipes { Button("Let it go", role: .destructive) { Task { await letGo(entry) } } }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.fieldGuide.card")
    }

    private func load(reset: Bool) async {
        reading = true
        failed = false
        defer { reading = false }
        do {
            let page = try await StudioPlayAPI.send(StudioPlayEndpoints.fieldGuide(cursor: reset ? nil : next), as: FieldGuidePageDTO.self)
            entries = reset ? page.cards : entries + page.cards.filter { card in !entries.contains { $0.id == card.id } }
            decks = reset ? page.decks : decks + page.decks.filter { deck in !decks.contains { $0.id == deck.id } }
            next = page.nextCursor
        } catch {
            failed = true
        }
    }

    private func letGo(_ deck: SavedDeckDTO) async {
        do {
            try await StudioPlayAPI.send(StudioPlayEndpoints.saveSteps(momentId: deck.firstMomentId, keep: false))
            decks.removeAll { $0.id == deck.id }
            if let deckId = deck.deckId { MomentDeckSaves.shared.saved.remove(deckId) }
        } catch {
            failed = entries.isEmpty && decks.isEmpty
        }
    }

    private func letGo(_ entry: FieldGuidePageDTO.Entry) async {
        do {
            try await StudioPlayAPI.send(StudioPlayEndpoints.collect(postId: entry.postId, dot: entry.dotId, keep: false))
            entries.removeAll { $0.id == entry.id }
        } catch {
            failed = entries.isEmpty
        }
    }
}

/// A row of the guide: one card, or two side by side.
private struct FieldGuideRowItems<Item: Identifiable>: Identifiable {
    let items: [Item]
    let across: Int

    /// The first item's: a row keeps its place as cards are let go or added under it.
    var id: Item.ID {
        items[0].id
    }
}

/// Draws a row of the guide. One across, the card alone, exactly the phone's row; two across, the cards from the top with
/// a line between them, and the last one alone keeps its half.
private struct FieldGuideRow<Item: Identifiable, Card: View>: View {
    let row: FieldGuideRowItems<Item>
    /// The card, and whether it has the row to itself.
    @ViewBuilder let card: (Item, Bool) -> Card

    var body: some View {
        if row.across < 2, let item = row.items.first {
            card(item, true)
        } else {
            HStack(alignment: .top, spacing: Spacing.s4) {
                ForEach(row.items) { item in
                    if item.id != row.id { Divider() }
                    card(item, false)
                        .frame(maxWidth: .infinity, alignment: .topLeading)
                }
                if row.items.count < row.across {
                    Divider().hidden()
                    Color.clear.frame(maxWidth: .infinity, maxHeight: 1)
                }
            }
        }
    }
}

extension MomentsFieldGuide {
    /// How tall the guide opens over the viewer. Shown from inside the viewer, a sheet at full height closed by itself
    /// right after it opened (the new Pulse shows the viewer from inside its tab's navigation stack; the Pulse track
    /// moves it out). Until then it opens at half height and can be pulled up to nearly the whole screen.
    static let overViewerDetents: Set<PresentationDetent> = [.medium, .fraction(0.92)]
}

extension View {
    /// The field guide's sheet over the viewer (`MomentsFieldGuide.overViewerDetents`).
    func overViewerSheet() -> some View {
        frame(idealHeight: MomentsSheetHeight.list)
            .presentationDetentsFittingContentOnIPad(MomentsFieldGuide.overViewerDetents, dragIndicator: .visible)
    }
}

/// How tall a sheet that is a list opens as a card on an iPad (`presentationDetentsFittingContentOnIPad` sizes a card
/// to its content, and a list has no height of its own). Phones size the sheet by its detents and never read it.
enum MomentsSheetHeight {
    static let list: CGFloat = 560
}
