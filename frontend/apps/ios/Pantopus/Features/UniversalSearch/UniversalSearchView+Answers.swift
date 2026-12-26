//
//  UniversalSearchView+Answers.swift
//  Pantopus
//
//  What stands over whatever else the words find: the card they ask for, and the screens of Pantopus they ask for. And,
//  last of all, asking Pantopus AI when they ask for neither.
//

import SwiftUI

extension UniversalSearchView {
    /// The card these words ask for, matched on this phone; "gift card" and "birthday cake" ask for none.
    var card: CardSearchAnswer.Answer? {
        guard onOpenCard != nil, viewModel.activeTab == .all else { return nil }
        return CardSearchAnswer.Answer(viewModel.query, in: HolidayCardDoors.shared.sheet)
    }

    /// The screens they ask for, on "All".
    var goToPlaces: [GoToPlace] {
        // This is where people are found: "find people" asks for no other screen here.
        onGoTo != nil && viewModel.activeTab == .all ? goTo.places.filter { $0.key != "find_people" } : []
    }

    /// There while the rest is still being looked for, and when it finds nothing.
    var hasAnswer: Bool {
        card != nil || !goToPlaces.isEmpty
    }

    @ViewBuilder var answers: some View {
        if let card, let onOpenCard {
            CardSearchAnswer(
                answer: card,
                onOpen: { kind, going in
                    fieldFocused = false
                    onOpenCard(kind, going)
                },
                onAll: {
                    fieldFocused = false
                    onOpenCard(nil, CardGoing())
                }
            )
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
        }
        if let onGoTo, !goToPlaces.isEmpty {
            GoToRows(places: goToPlaces) { place in
                fieldFocused = false
                viewModel.keepSearch()
                onGoTo(place)
            }
            // On one side of the half-folded Duo's crease.
            .besideFold()
            // The margin inside the reading width: its card ends where a result's does.
            .padding(.horizontal, Spacing.s4)
            .readableWidth()
            .frame(maxWidth: .infinity)
            .padding(.top, Spacing.s3)
        }
    }

    /// The words found these and nothing else: one short line under them, and the page scrolls, so on a small phone with the
    /// keyboard up every row can be reached.
    var onlyAnswers: some View {
        ScrollView {
            answers
            Text("Nothing else found for these words.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .padding(.vertical, Spacing.s6)
                .frame(maxWidth: .infinity)
                .besideFold()
                .padding(.horizontal, Spacing.s4)
                .readableWidth()
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("universalSearchEmpty")
    }

    /// Once the words are known to ask for no screen of ours.
    @ViewBuilder var askPantopus: some View {
        if let onAsk, viewModel.activeTab == .all, !hasAnswer, goTo.answered == viewModel.trimmedQuery {
            SearchAsksPantopusRow(words: viewModel.trimmedQuery) { words in
                fieldFocused = false
                onAsk(words)
            }
            .besideFold()
            .readableWidth()
            .frame(maxWidth: .infinity)
        }
    }
}
