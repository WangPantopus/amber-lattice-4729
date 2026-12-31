//
//  CrewDayPooled.swift
//  Pantopus
//
//  A crew's offer on a street that shares its offers (`backend/services/crewDay/pool.js`): how many homes say it works, never who
//  and never an exact number, and whether the crew can open its day now. Nobody is booked by that.
//

import SwiftUI

enum CrewDayPooledWords {
    /// One home alone is never told, so "nobody" would say too much.
    static let fewYet = "You read it here once several homes with a listed price say this works."
    static let opening = "Opening it books nobody: homes that said yes hear it now, and each one confirms the work and the total "
        + "for itself."
}

/// Where such an offer stands, on its own page.
struct CrewDayPooledState: View {
    let check: CrewDayCalendarCheckDTO

    private var offer: CrewDayProposalDTO {
        check.offer
    }

    private var words: String {
        [offer.worksText == nil ? CrewDayPooledWords.fewYet : nil, check.clash == nil ? offer.openText : nil]
            .compactMap { $0 }.joined(separator: " ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayStateCard(
                tone: offer.isEnough && check.clash == nil ? "good" : "info",
                title: offer.worksText ?? "Your offer is out",
                words: words,
                deadline: offer.expiresText
            )
            if check.clash != nil {
                CrewDayStateCard(
                    tone: "warn",
                    title: "You already have work then",
                    words: "You can't open this day over it. Offer another day, or take this one back."
                )
                .accessibilityIdentifier("crewDay.calendarCheck.clash")
            }
        }
    }
}
