//
//  BusinessMapDeck.swift
//  Pantopus
//
//  The business map's peek deck (build contract §1: "At peek, one card per pin, swiped while the map glides", with the
//  numbers of the Pulse map's deck on the web, `MapDeck.tsx` and `pulse.css`: cards 300 pt wide at most, 112 high,
//  10 apart, 16 at the sides, the middle one chosen). Swiping to a card chooses its business and the map glides to it;
//  a pin chosen on the map brings its card to the middle; a tap on a card opens it in the sheet.
//

import SwiftUI

struct BusinessMapDeck: View {
    let map: BusinessMapModel
    let onOpen: (BusinessMapItem) -> Void
    @State private var centred: String?
    /// The map's businesses just changed: the deck lands on one of the new cards by itself, which nobody chose.
    @State private var settlesUntil = Date.distantPast

    static let height: CGFloat = 112

    var body: some View {
        let items = map.items
        GeometryReader { geo in
            let width = min(300, geo.size.width * 0.8)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 10) {
                    ForEach(items) { item in
                        card(item, width: width)
                            .id(item.id)
                    }
                }
                .scrollTargetLayout()
            }
            .contentMargins(.horizontal, (geo.size.width - width) / 2, for: .scrollContent)
            .scrollTargetBehavior(.viewAligned)
            .scrollPosition(id: $centred, anchor: .center)
        }
        .frame(height: Self.height)
        .onChange(of: items.map(\.id), initial: true) { _, _ in settlesUntil = Date().addingTimeInterval(0.5) }
        .onChange(of: centred) { _, id in
            // A card swiped to the middle chooses its business; the map glides to it (`BusinessMapView`). One the deck
            // landed on because the map moved doesn't: the map would leave where the person just took it.
            guard Date() >= settlesUntil, let id, id != map.chosen?.id, let item = items.first(where: { $0.id == id }) else { return }
            map.chosen = item
        }
        .onChange(of: map.chosen?.id, initial: true) { _, id in
            guard let id, id != centred else { return }
            withAnimation(.snappy(duration: 0.3)) { centred = id }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Businesses on the map")
        .accessibilityIdentifier("businessMap.deck")
    }

    private func card(_ item: BusinessMapItem, width: CGFloat) -> some View {
        let chosen = map.chosen?.id == item.id
        return Button {
            map.chosen = item
            onOpen(item)
        } label: {
            HStack(spacing: Spacing.s3) {
                thumb(item)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(item.name)
                        .pulseFont(sized: 15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                    Text([item.kind, map.distanceLine(to: item.coordinate)].compactMap { $0 }.joined(separator: " \u{00B7} "))
                        .pulseFont(sized: 13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                    Spacer(minLength: Spacing.s0)
                    HStack(spacing: 6) {
                        if item.isOnPantopus { tag("On Pantopus", strong: true) }
                        if item.hasLiveMoment { tag("Live Moment", strong: true) }
                        if item.openNow == true { tag("Open now", strong: false) }
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            .padding(10)
            .frame(width: width, height: Self.height)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Theme.Color.appBg))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(chosen ? Theme.Color.primarySolid : Theme.Color.appBorder, lineWidth: chosen ? 2 : 1)
            )
            .shadow(color: .black.opacity(0.14), radius: 6, y: 2)
            .pointerCardHover(cornerRadius: 18)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(item.spokenName)
        .accessibilityHint("Opens its card")
        .accessibilityIdentifier("businessMap.deck.\(item.id)")
    }

    private func thumb(_ item: BusinessMapItem) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(item.isOnPantopus ? Theme.Color.primarySolid : item.group.color)
            if item.isOnPantopus {
                Text(String(item.name.prefix(1)).uppercased())
                    .font(.system(size: 34, weight: .bold))
                    .foregroundStyle(.white)
            } else {
                Icon(item.group.icon, size: 30, strokeWidth: 2, color: .white)
            }
        }
        .frame(width: 90, height: 90)
        .accessibilityHidden(true)
    }

    private func tag(_ text: String, strong: Bool) -> some View {
        Text(text)
            .pulseFont(sized: 12, weight: .semibold)
            .foregroundStyle(strong ? Theme.Color.primaryInk : Theme.Color.success)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .background(Capsule().fill(strong ? Theme.Color.primary50 : Theme.Color.successBg))
            .lineLimit(1)
    }
}
