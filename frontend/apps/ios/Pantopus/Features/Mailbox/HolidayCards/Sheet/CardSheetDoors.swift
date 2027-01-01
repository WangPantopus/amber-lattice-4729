//
//  CardSheetDoors.swift
//  Pantopus
//
//  The ways to a card from elsewhere in the app, each one tap from the card
//  itself: four stamps in Mail, and the card a search across Pantopus asks
//  for ("birthday card", "a card for mom"). The website has the same two
//  (`SendCardRow.tsx`, `CardAnswer.tsx`).
//

import SwiftUI

// MARK: - Mail

/// The other days' cards in Mail: the days that are near, then what people send most, and the pencil; and the way to all
/// of them. Christmas has the row above it.
struct CardStampsRow: View {
    let sheet: CardSheetList
    let onOpen: (CardSheetList.Kind) -> Void
    let onAll: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    private let today = CardSheetDay.today()

    /// After the days that are near: what people send most, all year.
    private static let often = ["birthday", "thanks", "moved"]

    private var near: [CardSheetList.Kind] {
        Array(sheet.comingUp(today: today).filter { $0.kind != CardSheetList.christmas }.prefix(2))
    }

    private var stamps: [CardSheetList.Kind] {
        let often = Self.often.compactMap { id in sheet.kinds.first { $0.kind == id && $0.open && !near.contains($0) } }
        let own = sheet.ownWords.map { [$0] } ?? []
        return Array((near + often).prefix(4 - own.count)) + own
    }

    private var line: String {
        guard let first = near.first else { return "Free, by link." }
        let when = first.whenWords(today: today)
        let day = ["Today", "Tomorrow"].contains(when) ? when.lowercased() : when
        return day.isEmpty ? "Free, by link." : "\(first.name) is \(day). Free, by link."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                Text("Cards for any day")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(MailPaper.wax)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                Button(action: onAll) {
                    Text("See all")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(MailPaper.wax)
                        .hitArea(horizontal: 12, vertical: 14)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("See all the cards")
                .accessibilityIdentifier("mailStampsAll")
            }
            Text(line)
                .scaledFont(13)
                .foregroundStyle(MailPaper.cardTextMuted)
                .fixedSize(horizontal: false, vertical: true)
            // Two a row with large text: a name never breaks inside a word.
            let perRow = typeSize.isAccessibilitySize ? 2 : 4
            ForEach(Array(stride(from: 0, to: stamps.count, by: perRow)), id: \.self) { first in
                HStack(alignment: .top, spacing: 6) {
                    ForEach(stamps[first..<min(first + perRow, stamps.count)]) { kind in
                        Button { onOpen(kind) } label: {
                            VStack(spacing: 2) {
                                CardStamp(file: kind.stamp, words: kind.kind == CardSheetList.anyOccasion ? "Your words" : nil)
                                    .frame(width: 56)
                                Text(kind.name)
                                    .scaledFont(12, weight: .semibold)
                                    .foregroundStyle(MailPaper.cardText)
                                    .multilineTextAlignment(.center)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .frame(maxWidth: .infinity, alignment: .top)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(MailPieceButtonStyle())
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("mailStamps.\(kind.slug)")
                    }
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .background(MailPaper.cardNote, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(MailPaper.cardRowLine, lineWidth: 1))
        .task { loadStampsAhead(sheet.kinds) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailStamps")
    }
}

// MARK: - Search

/// The card a search asks for, over whatever else its words find.
struct CardSearchAnswer: View {
    let answer: Answer
    let onOpen: (CardSheetList.Kind, CardGoing) -> Void
    let onAll: () -> Void

    /// `kind`: the card's own row on the sheet, or nil for all of them. `foot`: words for the pencil's foot.
    struct Answer {
        var kind: CardSheetList.Kind?
        let stamp: String
        var foot: String?
        let title: String
        var line = ""
        var going = CardGoing()

        /// Nil when the words ask for no card.
        init?(_ words: String, in search: CardSheetSearch?, today: String = CardSheetDay.today()) {
            guard let search, words.trimmingCharacters(in: .whitespaces).count > 2 else { return nil }
            guard let asked = search.asked(words, today: today), let first = search.sheet.kinds.first else { return nil }
            guard case let .found(found) = asked, let (kind, going) = CardSheetAnswers.first(found, in: search.sheet) else {
                stamp = first.stamp
                title = "Send a card"
                line = "Birthday, thank you, or your own words"
                return
            }
            let forWho = found.person.map { "For \($0.said)" } ?? ""
            self.kind = kind
            self.going = going
            stamp = kind.stamp
            if let own = found.own, kind.kind == CardSheetList.anyOccasion {
                foot = own.name.isEmpty ? "Your words" : own.name
                if own.says.isEmpty {
                    title = "A card in your own words"
                    line = own.quiet ? "With a quiet picture" : ""
                } else {
                    title = own.name == own.says ? "A card that says “\(own.says)”" : "\(own.name) card"
                    line = forWho.isEmpty ? "In your own words" : forWho
                }
            } else {
                let when = kind.whenWords(today: today)
                title = "\(kind.name) card"
                line = !forWho.isEmpty ? forWho : !kind.open ? "Have a look" : when.isEmpty ? kind.line ?? "" : when
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Button {
                if let kind = answer.kind { onOpen(kind, answer.going) } else { onAll() }
            } label: {
                HStack(spacing: Spacing.s3) {
                    picture
                    VStack(alignment: .leading, spacing: 2) {
                        Text(answer.title)
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(MailPaper.wax)
                        Text([answer.line, "Free, by link"].filter { !$0.isEmpty }.joined(separator: " · "))
                            .scaledFont(13)
                            .foregroundStyle(MailPaper.cardTextMuted)
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.chevronRight, size: 20, color: MailPaper.cardFooter)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .cardSheetPaper()
            }
            .buttonStyle(MailPieceButtonStyle())
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("searchCard.\(answer.kind?.slug ?? "all")")
            if answer.kind != nil {
                Button(action: onAll) {
                    Text("All the cards")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.primary600)
                        .frame(minHeight: 36)
                        .hitArea(horizontal: 8, vertical: 4)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("searchCard.others")
            }
        }
    }

    @ViewBuilder private var picture: some View {
        if answer.going.quiet, answer.going.words.isEmpty {
            HolidayCardPictureView(design: CardSheetList.quietDesign, thumb: true)
                .frame(width: 46)
                .shadow(color: MailPaper.cardShadow.opacity(0.28), radius: 3, y: 2)
        } else {
            CardStamp(file: answer.stamp, words: answer.foot).frame(width: 46)
        }
    }
}
