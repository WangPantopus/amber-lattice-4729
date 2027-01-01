//
//  CrewDayGuestRatings.swift
//  Pantopus
//
//  What guests without an account said of this crew, for the crew alone (`backend/services/crewDay/guestRating.js`). The
//  server lets them through in groups, so that nobody can tell who said what: without a name, a day or an order that says
//  anything, and none is added here.
//

import SwiftUI

/// `GET /business/:id/guest-ratings`.
struct CrewDayGuestRatingsDTO: Decodable, Hashable {
    struct Rating: Decodable, Hashable {
        @Kept var stars: Int
        @KeptPart var comment: String?
    }

    @KeptList var ratings: [Rating]
    @Kept var text: String
    /// While there are none to show.
    @KeptPart var emptyText: String?

    private enum CodingKeys: String, CodingKey {
        case ratings, text
        case emptyText = "empty_text"
    }
}

struct CrewDayGuestRatings: View {
    let said: CrewDayGuestRatingsDTO

    var body: some View {
        CrewDayPanel(title: "Ratings from guests", identifier: "crewDay.results.guests") {
            CrewDayWords(text: said.ratings.isEmpty ? said.emptyText ?? said.text : said.text, isQuiet: true)
            ForEach(Array(said.ratings.enumerated()), id: \.offset) { _, one in
                Divider().overlay(Theme.Color.appBorderSubtle)
                rating(one)
            }
        }
    }

    private func rating(_ one: CrewDayGuestRatingsDTO.Rating) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            HStack(spacing: 2) {
                ForEach(0..<5, id: \.self) { index in
                    let isFull = index < one.stars
                    Icon(isFull ? .starFill : .star, size: 16, color: isFull ? Theme.Color.star : Theme.Color.appBorderStrong)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(one.stars) of 5 stars")
            if let comment = one.comment, !comment.isEmpty { CrewDayWords(text: "\u{201C}\(comment)\u{201D}") }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
