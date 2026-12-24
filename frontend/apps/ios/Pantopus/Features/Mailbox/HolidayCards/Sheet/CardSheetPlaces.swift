//
//  CardSheetPlaces.swift
//  Pantopus
//
//  The sheet with nothing typed: real cards first (the days that are near,
//  Birthday and one's own picture; the founder's pick of December 23, 2026),
//  then a stamp for every other occasion. With only a few occasions the
//  stamps stand together; with many they stand in groups, and the near days
//  above are copies.
//

import SwiftUI

struct CardSheetPlaces: View {
    let sheet: CardSheetList
    let today: String
    /// The screen's, to know what fits beside what.
    let width: CGFloat
    let columns: Int
    let onOpen: (CardSheetList.Kind, CardGoing) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private static let gap: CGFloat = 12
    private static let between: CGFloat = 28
    private static let widest: CGFloat = 200

    private var isWide: Bool {
        width >= CardSheetView.wide
    }

    /// A few occasions on an iPad: everything about the middle, the real cards in one row.
    private var isCentred: Bool {
        isWide && sheet.isFew
    }

    var body: some View {
        let soon = sheet.comingUp(today: today)
        let anyDay = (sheet.birthday == nil ? 0 : 1) + (sheet.ownPicturePage == nil ? 0 : 1)
        let row = isCentred
            ? AnyLayout(HStackLayout(alignment: .top, spacing: Self.between))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s4))
        row {
            if !soon.isEmpty {
                part("Coming up", id: "sheetSoon") {
                    cards(soon.count, of: soon.count + anyDay) { ForEach(soon) { near($0) } }
                }
            }
            if anyDay > 0 {
                part("Any day", id: "sheetGroup.any") {
                    cards(anyDay, of: soon.count + anyDay) {
                        birthday
                        ownPicture
                    }
                    if !sheet.isFew { stamps(others(than: []).filter { $0.group == "any" }) }
                }
            }
        }
        .frame(maxWidth: isCentred ? .infinity : nil)
        if sheet.isFew {
            let left = others(than: soon)
            let more = left.filter { $0.quiet != true }
            if !more.isEmpty {
                part("More cards", id: "sheetGroup.more", isMiddle: isCentred) { stamps(more) }
            }
            // A hard day's card stands apart from the glad ones; "With care" is its group once there are many.
            ForEach(left.filter { $0.quiet == true }) { kind in
                CardSheetOwnRow(kind: kind, foot: nil, title: kind.name, line: kind.line, isCalm: true) { onOpen(kind, CardGoing()) }
                    .accessibilityIdentifier("sheet.\(kind.slug)")
                    .frame(maxWidth: isCentred ? .infinity : nil)
                    .besideFold()
            }
        } else {
            ForEach(sheet.groups.filter { $0.id != "any" }) { group in
                let kinds = others(than: []).filter { $0.group == group.id }
                if !kinds.isEmpty { place(group, kinds) }
            }
            if let own = sheet.ownWords {
                CardSheetOwnRow(kind: own, title: "Not here?", line: "Put your own words on a card.") { onOpen(own, CardGoing()) }
                    .accessibilityIdentifier("sheetNotHere")
            }
        }
    }

    /// Every occasion but Birthday, which has a real card, and these.
    private func others(than above: [CardSheetList.Kind]) -> [CardSheetList.Kind] {
        sheet.up.filter { $0 != sheet.birthday && !above.contains($0) }
    }

    // MARK: Real cards

    private func near(_ kind: CardSheetList.Kind) -> some View {
        let when = kind.whenWords(today: today)
        let isAlone = sheet.comingUp(today: today).count == 1
        return CardSheetRealCard(
            front: .picture(kind),
            name: kind.name,
            line: when.isEmpty ? "This season" : when,
            isDay: true,
            isAcross: isAcross(alone: isAlone),
            isWhole: isWide,
            id: "sheetSoon.\(kind.slug)"
        ) { onOpen(kind, CardGoing(picture: kind.picture?.design)) }
    }

    @ViewBuilder private var birthday: some View {
        if let kind = sheet.birthday {
            CardSheetRealCard(
                front: .picture(kind),
                name: kind.name,
                line: kind.line ?? "",
                isAcross: isAcross(alone: sheet.ownPicturePage == nil),
                isWhole: isWide,
                id: "sheet.\(kind.slug)"
            ) { onOpen(kind, CardGoing(picture: kind.picture?.design)) }
        }
    }

    @ViewBuilder private var ownPicture: some View {
        if let own = sheet.ownPicture, let kind = sheet.ownPicturePage {
            CardSheetRealCard(
                front: .frame,
                name: own.name,
                line: own.line,
                isAcross: isAcross(alone: sheet.birthday == nil),
                isWhole: isWide,
                id: "sheet.yours"
            ) { onOpen(kind, CardGoing(picture: CardGoing.yours)) }
        }
    }

    /// One alone on a phone lies across its row, and so does every one with very large type.
    private func isAcross(alone: Bool) -> Bool {
        typeSize.isAccessibilitySize || (alone && !isWide)
    }

    /// This many side by side, of all the real cards there are.
    private func cards(_ count: Int, of all: Int, @ViewBuilder content: () -> some View) -> some View {
        let across = typeSize.isAccessibilitySize ? 1 : count
        let gap = count > 2 && !isWide ? Spacing.s2 : Self.gap
        // Beside each other they share the screen; under each other each row has all of it.
        let beside = CGFloat(isCentred ? all : count)
        let gaps = Self.gap * (beside - 1) + (isCentred ? Self.between : 0)
        let room = (min(width, CardSheetView.widest) - Spacing.s4 * 2 - gaps) / max(1, beside)
        let most = min(Self.widest, room) * CGFloat(across) + gap * CGFloat(across - 1)
        return CardSheetGrid(columns: across, spacing: CGSize(width: gap, height: gap)) { content() }
            .frame(maxWidth: isWide && !typeSize.isAccessibilitySize ? most : .infinity)
    }

    // MARK: Stamps

    private func stamps(_ kinds: [CardSheetList.Kind]) -> some View {
        let across = isCentred && !typeSize.isAccessibilitySize ? min(max(1, kinds.count), 8) : columns
        return CardSheetGrid(columns: across) {
            ForEach(kinds) { kind in
                CardSheetTile(kind: kind, when: kind.dayLabel(today: today)) { onOpen(kind, CardGoing()) }
            }
        }
        .frame(maxWidth: isCentred ? 112 * CGFloat(across) : .infinity)
    }

    private func place(_ group: CardSheetList.Group, _ kinds: [CardSheetList.Kind]) -> some View {
        let isCare = group.id == "care"
        return part(group.name, id: "sheetGroup.\(group.id)") { stamps(kinds) }
            // With care: a calm row of its own.
            .padding(isCare ? Spacing.s2 : Spacing.s0)
            .background(isCare ? MailPaper.counter : .clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    /// A part of the sheet under its name, or about the middle.
    private func part(_ title: String, id: String, isMiddle: Bool = false, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: isMiddle ? .center : .leading, spacing: Spacing.s2) {
            CardSheetHeading(title)
            content()
        }
        .frame(maxWidth: isMiddle ? .infinity : nil)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(id)
    }
}
