//
//  CardSheetAnswers.swift
//  Pantopus
//
//  What the sheet's box found (`CardSheetSearch`): the answer large, one tap
//  from its card, then what comes close. What there is no card for yet goes
//  on the card for any occasion, in its sender's own words.
//

import SwiftUI

struct CardSheetAnswers: View {
    let found: CardSheetSearch.Found
    let sheet: CardSheetList
    let today: String
    let columns: Int
    let onOpen: (CardSheetList.Kind, CardGoing) -> Void
    @Environment(\.colorScheme) private var scheme

    /// The card that is the answer; nil when the one for any occasion is.
    static func best(_ found: CardSheetSearch.Found) -> CardSheetList.Kind? {
        found.ownFirst ? nil : found.kinds.first
    }

    /// The first answer's card, for the keyboard's search key.
    static func first(_ found: CardSheetSearch.Found, in sheet: CardSheetList) -> (CardSheetList.Kind, CardGoing)? {
        if let best = best(found) { return (best, CardGoing(to: found.person?.name)) }
        if found.own != nil, let own = sheet.ownWords { return (own, CardGoing(own: found)) }
        return found.kinds.first.map { ($0, CardGoing(to: found.person?.name)) }
    }

    private var forWho: String {
        found.person.map { "For \($0.said)" } ?? ""
    }

    var body: some View {
        let best = Self.best(found)
        let more = best == nil ? Array(found.kinds.prefix(8)) : Array(found.kinds.dropFirst().prefix(7))
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if let best { answer(best) } else { ownAnswer }
            if !more.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    CardSheetHeading(found.person.map { "Also for \($0.said)" } ?? "Or one of these")
                    CardSheetGrid(columns: columns) {
                        ForEach(more) { kind in
                            CardSheetTile(kind: kind, when: kind.answerWords(today: today)) {
                                onOpen(kind, CardGoing(to: found.person?.name))
                            }
                        }
                    }
                }
            }
            if best != nil { ownBelow }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("sheetFound")
    }

    private func answer(_ kind: CardSheetList.Kind) -> some View {
        let when = kind.answerWords(today: today)
        let line = [forWho, when].filter { !$0.isEmpty }.joined(separator: " · ")
        return large(
            title: kind.name,
            line: line.isEmpty ? kind.line ?? "" : line,
            action: kind.open ? "Write this card" : "Have a look",
            onOpen: { onOpen(kind, CardGoing(to: found.person?.name)) },
            picture: { CardStamp(file: kind.stamp) }
        )
        .accessibilityIdentifier("sheetBest.\(kind.slug)")
    }

    /// The card for any occasion, as the answer.
    @ViewBuilder private var ownAnswer: some View {
        if let own = found.own, let kind = sheet.ownWords {
            let isHard = own.quiet && own.says.isEmpty
            let isTheirs = own.name == own.says
            let title = own.name.isEmpty ? kind.name : isHard || !isTheirs ? own.name : "“\(own.says)”"
            let line = if isHard {
                "A quiet picture, and room for your own words."
            } else if own.name.isEmpty {
                kind.line ?? ""
            } else if isTheirs {
                "Your words go under the picture."
            } else {
                "It says “\(own.says)” under the picture. You can change that."
            }
            large(
                title: title,
                line: [forWho, line].filter { !$0.isEmpty }.joined(separator: ". "),
                action: "Write this card",
                onOpen: { onOpen(kind, CardGoing(own: found)) },
                picture: { ownPicture(kind, own, isHard: isHard) }
            )
            .accessibilityIdentifier("sheetOwn")
        }
    }

    @ViewBuilder
    private func ownPicture(_ kind: CardSheetList.Kind, _ own: CardSheetSearch.Found.Own, isHard: Bool) -> some View {
        if isHard {
            HolidayCardPictureView(design: CardSheetList.quietDesign, thumb: true)
                .shadow(color: MailPaper.cardShadow.opacity(0.28), radius: 4, y: 2)
        } else {
            CardStamp(file: kind.stamp, words: own.name.isEmpty ? "Your words" : own.name)
        }
    }

    private func large(
        title: String,
        line: String,
        action: String,
        onOpen: @escaping () -> Void,
        @ViewBuilder picture: () -> some View
    ) -> some View {
        Button(action: onOpen) {
            HStack(spacing: 14) {
                picture().frame(width: 96)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(title)
                        .scaledFont(24, design: .serif)
                        .foregroundStyle(MailPaper.cardText)
                    Text(line)
                        .scaledFont(14)
                        .foregroundStyle(MailPaper.cardTextSoft)
                    Text(action)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(MailPaper.waxText)
                        .padding(.horizontal, 15)
                        .padding(.vertical, 9)
                        .background(MailPaper.wax, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                        .padding(.top, 6)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            }
            .padding(14)
            .frame(maxWidth: 560, alignment: .leading)
            .cardSheetPaper(edge: MailPaper.wax.opacity(0.62))
        }
        .buttonStyle(MailPieceButtonStyle())
        .accessibilityElement(children: .combine)
    }

    /// Under a card that is the answer: their own words can go on one too.
    @ViewBuilder private var ownBelow: some View {
        if let own = found.own, !own.says.isEmpty, let kind = sheet.ownWords {
            CardSheetOwnRow(kind: kind, foot: own.name, title: "Or a card that says “\(own.says)”") {
                onOpen(kind, CardGoing(own: found))
            }
            .accessibilityIdentifier("sheetOwn")
        }
    }
}

/// A quiet way to the card for any occasion: under an answer, or after all the stamps. `isCalm`: a hard day's own card,
/// apart from the glad ones.
struct CardSheetOwnRow: View {
    let kind: CardSheetList.Kind
    var foot: String? = "Your words"
    let title: String
    var line: String?
    var isCalm = false
    let onOpen: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        Button(action: onOpen) {
            HStack(spacing: Spacing.s3) {
                CardStamp(file: kind.stamp, words: foot).frame(width: 56)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .scaledFont(17, design: .serif)
                        .foregroundStyle(HolidayCardDesk.text(scheme))
                    if let line {
                        Text(line)
                            .scaledFont(14)
                            .foregroundStyle(HolidayCardDesk.soft(scheme))
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: 560, alignment: .leading)
            .background(isCalm ? MailPaper.counter : .clear, in: shape)
            .overlay(shape.strokeBorder(isCalm ? .clear : MailPaper.cardFieldEdge, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4])))
            .contentShape(shape)
        }
        .buttonStyle(MailPieceButtonStyle())
        .accessibilityElement(children: .combine)
    }
}

/// The name of a part of the sheet.
struct CardSheetHeading: View {
    let title: String
    @Environment(\.colorScheme) private var scheme

    init(_ title: String) {
        self.title = title
    }

    var body: some View {
        Text(title)
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(HolidayCardDesk.soft(scheme))
            .accessibilityAddTraits(.isHeader)
    }
}
