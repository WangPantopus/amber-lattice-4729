//
//  CrewDayGrowDTO.swift
//  Pantopus
//
//  What a crew can still do for its coming days (`GET /business/:id/grow`). Every number and every sentence is the server's; what
//  it leaves out isn't said here either.
//

import Foundation

struct CrewDayGrowDTO: Decodable, Hashable {
    /// What one more home would bring. Only for whoever may see money.
    struct OneMore: Decodable, Hashable {
        /// Over how many finished days it is worked out.
        struct Ground: Decodable, Hashable {
            @KeptPart var text: String?
        }

        @Kept var text: String
        @KeptPart var restsOn: Ground?
        /// What is in the sum besides the price.
        @Kept var counted: [String]
        /// What it takes for granted, and what isn't in it.
        @Kept var assumes: [String]

        private enum CodingKeys: String, CodingKey {
            case text, counted, assumes
            case restsOn = "rests_on"
        }

        /// Always beside the sum.
        var under: [String] {
            ([restsOn?.text].compactMap { $0 } + counted + assumes).filter { !$0.isEmpty }
        }
    }

    /// Something the crew can do by hand: the way to the page that has it.
    struct Step: Decodable, Hashable, Identifiable {
        /// `share`, `invite`, `add_place` or `be_found`.
        @Kept var key: String
        @Kept var label: String
        @KeptPart var text: String?

        var id: String {
            key
        }
    }

    struct Day: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var title: String
        @Kept var dateText: String
        @KeptPart var windowText: String?
        @Kept var placesText: String
        /// Nil when the crew never said how long a home takes.
        @KeptPart var freeText: String?
        /// Whether one more home fits in one stretch, in words.
        @KeptPart var fitsText: String?
        /// "5+ homes nearby said they want this work"; nil for one home alone or none.
        @KeptPart var interestText: String?
        @KeptPart var oneMore: OneMore?
        /// In the server's order, and only what this reader may do.
        @KeptList var actions: [Step]

        private enum CodingKeys: String, CodingKey {
            case id, title, actions
            case dateText = "date_text"
            case windowText = "window_text"
            case placesText = "places_text"
            case freeText = "free_text"
            case fitsText = "fits_text"
            case interestText = "interest_text"
            case oneMore = "one_more"
        }
    }

    @KeptList var days: [Day]
    @KeptPart var emptyText: String?
    /// "These are your next 12 days.", where there are more.
    @KeptPart var moreText: String?
    /// While nothing paid is taken nobody can reserve.
    @KeptPart var paidRoutes: CrewDayPaidRoutesDTO?

    private enum CodingKeys: String, CodingKey {
        case days
        case paidRoutes = "paid_routes"
        case emptyText = "empty_text"
        case moreText = "more_text"
    }
}
