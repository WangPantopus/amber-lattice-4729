//
//  CrewDayReservationDTOs.swift
//  Pantopus
//
//  Reserving before a crew has said yes: what a home can pick, the exact words it agrees to, and where its reservation stands.
//  Nothing is held or charged by it. Off on the server until it says otherwise; an unknown state shows its title and text.
//

import Foundation

struct CrewDayReservationAnswer: Decodable, Hashable {
    let reservation: CrewDayReservationPageDTO
    /// What became of the tap, where it had a number.
    @KeptPart var attempt: CrewDayTryDTO?

    private enum CodingKeys: String, CodingKey {
        case reservation
        case attempt = "try"
    }
}

struct CrewDayReservationPageDTO: Decodable, Hashable {
    struct Can: Decodable, Hashable {
        @Kept var reserve: Bool
        /// Two offers at least that this home can reserve.
        @Kept var match: Bool
    }

    struct Home: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var label: String

        private enum CodingKeys: String, CodingKey {
            case label
            case id = "home_id"
        }
    }

    struct Option: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var label: String
        @Kept var priceCents: Int
        @KeptPart var priceConvention: String?
        @Kept var isSuggested: Bool

        private enum CodingKeys: String, CodingKey {
            case label
            case id = "option_id"
            case priceCents = "price_cents"
            case priceConvention = "price_convention"
            case isSuggested = "suggested"
        }

        /// "$217.60", or "About $217.60 with tax" where the tax comes on top.
        var priceText: String {
            addsTax ? CrewDayEstimate.text(priceCents) : CrewDayMoney.text(priceCents)
        }

        var addsTax: Bool {
            priceConvention == "tax_added"
        }
    }

    struct AddOn: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var label: String
        @Kept var priceCents: Int

        private enum CodingKeys: String, CodingKey {
            case id, label
            case priceCents = "price_cents"
        }
    }

    struct Offer: Decodable, Hashable, Identifiable {
        struct Can: Decodable, Hashable {
            @Kept var reserve: Bool
        }

        @Kept var id: String
        @KeptPart var crew: CrewDayCrewDTO?
        @Kept var dateText: String
        @Kept var windowText: String
        @Kept var needsText: String
        /// The day a crew may offer if it rains: chosen then, never agreed to here.
        @KeptPart var rainText: String?
        @KeptList var options: [Option]
        @KeptList var addOns: [AddOn]
        @KeptPart var works: CrewDayProposalDTO.Works?
        @KeptPart var can: Can?
        @KeptPart var why: String?

        private enum CodingKeys: String, CodingKey {
            case crew, options, works, can, why
            case id = "offer_id"
            case dateText = "date_text"
            case windowText = "window_text"
            case needsText = "needs_text"
            case rainText = "rain_text"
            case addOns = "add_ons"
        }

        /// All prices of one offer are of the same kind.
        var addsTax: Bool {
            options.contains(where: \.addsTax)
        }
    }

    @KeptPart var can: Can?
    @KeptPart var why: String?
    @Kept var most: Int
    @KeptPart var homeId: String?
    @KeptList var homes: [Home]
    @KeptList var offers: [Offer]
    @KeptPart var mine: CrewDayReservationDTO?
    /// The taps that take a number here: `make`, `change`. Nil from a server without numbers.
    @KeptPart var tries: [String]?

    private enum CodingKeys: String, CodingKey {
        case can, why, most, homes, offers, mine, tries
        case homeId = "home_id"
    }
}

/// This home's own reservation. A home never reads how many others there are.
struct CrewDayReservationDTO: Decodable, Hashable {
    struct Card: Decodable, Hashable {
        @Kept var label: String
    }

    struct Alternative: Decodable, Hashable, Identifiable, CrewDayPriced {
        @Kept var id: String
        @Kept var crewName: String
        @Kept var whenText: String
        @Kept var workText: String
        @Kept var priceCents: Int
        @KeptPart var knownTotalCents: Int?
        @KeptPart var knownTaxCents: Int?
        @KeptPart var beforeTaxCents: Int?
        @KeptPart var priceConvention: String?
        @Kept var isFirst: Bool
        /// `possible`, `chosen`, `kept` or `over`.
        @Kept var state: String
        @KeptPart var stateText: String?
        @KeptPart var rainText: String?
        /// The words this home agreed to for it, as they are kept.
        @KeptPart var consentText: String?
        /// Nil where the server doesn't say what was picked.
        @KeptPart var optionId: String?
        @KeptPart var addOnIds: [String]?

        private enum CodingKeys: String, CodingKey {
            case state
            case id = "offer_id"
            case crewName = "crew_name"
            case whenText = "when_text"
            case workText = "work_text"
            case priceCents = "price_cents"
            case knownTotalCents = "total_cents"
            case knownTaxCents = "tax_cents"
            case beforeTaxCents = "price_before_tax_cents"
            case priceConvention = "price_convention"
            case isFirst = "first"
            case stateText = "state_text"
            case rainText = "rain_text"
            case consentText = "consent_text"
            case optionId = "option_id"
            case addOnIds = "add_on_ids"
        }
    }

    struct Can: Decodable, Hashable {
        @Kept var change: Bool
        @Kept var leave: Bool
        /// It ends soon by itself: agreeing once more keeps it.
        @Kept var renew: Bool
    }

    @Kept var id: String
    @Kept var mode: String
    /// `open`, `assigned`, `visit` or `ended`.
    @Kept var status: String
    /// `good`, `warn` or `info`; nil from a server that doesn't say.
    @KeptPart var tone: String?
    @Kept var title: String
    @KeptPart var text: String?
    /// What happened last: "Cedar Gutters can't come on Thursday, Jan 14."
    @KeptPart var lastText: String?
    @KeptPart var homeId: String?
    @KeptPart var card: Card?
    @KeptList var alternatives: [Alternative]
    @KeptPart var answerByText: String?
    @KeptPart var endsText: String?
    @KeptPart var bookingId: String?
    @KeptPart var can: Can?
    @KeptPart var leaveText: String?

    private enum CodingKeys: String, CodingKey {
        case id, mode, status, tone, title, text, card, alternatives, can
        case lastText = "last_text"
        case homeId = "home_id"
        case answerByText = "answer_by_text"
        case endsText = "ends_text"
        case bookingId = "booking_id"
        case leaveText = "leave_text"
    }
}

extension CrewDayReservationDTO {
    /// Certain only until a crew said yes: a visit can have its hold by then.
    static func isUntouched(_ mine: Self?) -> Bool {
        ["open", "assigned"].contains(mine?.status ?? "")
    }

    /// What is said once a yes has arrived, by where the reservation stands then.
    static func doneText(_ mine: Self?) -> String {
        if isUntouched(mine) { return "Reserved." }
        return mine?.status == "visit" ? "Your visit is booked." : "That went through. Look at your request to see where it stands."
    }
}

/// The words a home agrees to, exactly as they are kept with its visit.
struct CrewDayReservationPreviewDTO: Decodable, Hashable {
    struct Line: Decodable, Hashable {
        @Kept var label: String
        @Kept var priceCents: Int

        private enum CodingKeys: String, CodingKey {
            case label
            case priceCents = "price_cents"
        }
    }

    struct Alternative: Decodable, Hashable, Identifiable, CrewDayPriced {
        let id: String
        let consentText: String
        @Kept var crewName: String
        @Kept var whenText: String
        @KeptList var lines: [Line]
        @Kept var priceCents: Int
        @KeptPart var knownTotalCents: Int?
        @KeptPart var knownTaxCents: Int?
        @KeptPart var beforeTaxCents: Int?
        @KeptPart var priceConvention: String?
        @Kept var isFirst: Bool
        @KeptPart var rainText: String?

        private enum CodingKeys: String, CodingKey {
            case id = "offer_id"
            case rainText = "rain_text"
            case crewName = "crew_name"
            case whenText = "when_text"
            case lines = "line_items"
            case priceCents = "price_cents"
            case knownTotalCents = "total_cents"
            case knownTaxCents = "tax_cents"
            case beforeTaxCents = "price_before_tax_cents"
            case priceConvention = "price_convention"
            case consentText = "consent_text"
            case isFirst = "first"
        }
    }

    let version: String
    let consentText: String
    let alternatives: [Alternative]

    private enum CodingKeys: String, CodingKey {
        case version, alternatives
        case consentText = "consent_text"
    }

    /// Nobody agrees to a day whose total isn't known.
    var isExact: Bool {
        alternatives.allSatisfy(\.isExact)
    }
}

struct CrewDayReservationPreviewAnswer: Decodable, Hashable {
    let preview: CrewDayReservationPreviewDTO
}

struct CrewDayReservationBody: Encodable {
    struct Option: Encodable {
        let offerId: String
        let optionId: String
        let addOnIds: [String]
        let isFirst: Bool

        private enum CodingKeys: String, CodingKey {
            case offerId = "offer_id"
            case optionId = "option_id"
            case addOnIds = "add_on_ids"
            case isFirst = "first"
        }
    }

    let mode: String
    let homeId: String?
    let options: [Option]
    /// Only with the yes: the version of the words that were shown.
    var version: String?
    var consent: Bool?
    var setupIntentId: String?
    /// The tap's own number, where the server takes one.
    var number: String?

    private enum CodingKeys: String, CodingKey {
        case mode, options, version, consent
        case homeId = "home_id"
        case setupIntentId = "setup_intent_id"
        case number = "try_id"
    }
}
