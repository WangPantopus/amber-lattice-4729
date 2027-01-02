//
//  CrewDayRequestDTOs.swift
//  Pantopus
//
//  A day a home asked for, the homes near it that want the same, and what crews offer
//  (`backend/services/crewDay/requests.js`, `interest.js`, `offers.js`). Nobody is told who asked, which house, or how many
//  exactly: the counts are the server's words.
//

import Foundation

/// A day this person asked for, or joined.
struct CrewDayRequestDTO: Decodable, Hashable, Identifiable {
    struct Opened: Decodable, Hashable {
        @Kept var code: String
        /// This home's own visit on that day; nil until it has reserved.
        @KeptPart var bookingId: String?

        private enum CodingKeys: String, CodingKey {
            case code
            case bookingId = "booking_id"
        }
    }

    /// What this reader may do with it now.
    struct Can: Decodable, Hashable {
        @Kept var askOthers: Bool
        @Kept var stillRight: Bool
        @Kept var renew: Bool
        @Kept var showNeighbors: Bool
        @Kept var withdraw: Bool
        @Kept var leave: Bool

        private enum CodingKeys: String, CodingKey {
            case renew, withdraw, leave
            case askOthers = "ask_others"
            case stillRight = "still_right"
            case showNeighbors = "show_neighbors"
        }
    }

    /// The last crew that was chosen and said no, or never answered.
    struct LastNo: Decodable, Hashable {
        @Kept var text: String
        @KeptPart var note: String?
    }

    /// What else a home can do while no offer fits it.
    struct Alternative: Decodable, Hashable {
        /// `day`, `months`, `neighbors` or `ask_others`.
        @Kept var key: String
        @Kept var title: String
        @Kept var text: String
        /// The open day's, where it is one.
        @KeptPart var code: String?
    }

    /// By when it hears again, in the server's words. No app works out such a time.
    struct NextWord: Decodable, Hashable {
        @Kept var text: String
    }

    /// This home's reservation, for the card on the page; its own page has the rest.
    struct Reservation: Decodable, Hashable {
        @Kept var id: String
        /// `open`, `assigned`, `visit` or `ended`.
        @Kept var status: String
        @Kept var title: String
        @KeptPart var text: String?
        @KeptPart var homeId: String?
        @KeptPart var bookingId: String?
        /// The offers it stands for, but those that are over.
        @KeptList var offerIds: [String]

        private enum CodingKeys: String, CodingKey {
            case id, status, title, text
            case homeId = "home_id"
            case bookingId = "booking_id"
            case offerIds = "offer_ids"
        }

        /// Reserved, and no crew has said yes.
        var isWaiting: Bool {
            ["open", "assigned"].contains(status)
        }
    }

    /// A street that shares its offers: nobody chooses for the others, and it isn't over when one day opens.
    struct Pool: Decodable, Hashable {
        @Kept var text: String
    }

    @Kept var id: String
    @Kept var service: String
    @Kept var serviceLabel: String
    @Kept var streetLabel: String
    @Kept var status: String
    @Kept var statusText: String
    /// Nil wherever a request works as it always did.
    @KeptPart var pool: Pool?
    @KeptPart var reservation: Reservation?
    @KeptPart var lastNo: LastNo?
    /// The best first; empty when there is nothing, or an offer fits.
    @KeptList var alternatives: [Alternative]
    @KeptPart var nextWord: NextWord?
    @KeptPart var answerNote: String?
    @KeptPart var crew: CrewDayCrewDTO?
    /// The day that answers it, once it is open.
    @KeptPart var offer: Opened?
    @Kept var months: [String]
    @KeptPart var monthsText: String?
    @KeptPart var fit: CrewDayFit?
    @Kept var neighbors: Bool
    @KeptPart var homesText: String?
    @KeptPart var endsText: String?
    @KeptList var offers: [CrewDayProposalDTO]
    /// Nil with fewer than two offers that still run.
    @KeptPart var beside: CrewDayBesideDTO?
    /// Nil with fewer than two offers that still run, and while the server has it switched off.
    @KeptPart var fitOrder: CrewDayFitDTO?
    @KeptList var steps: [CrewDayStepDTO]
    @Kept var joined: Bool
    /// Nil from a server that has no page for a request.
    @KeptPart var can: Can?

    private enum CodingKeys: String, CodingKey {
        case id, service, status, crew, offer, months, fit, neighbors, offers, steps, joined, can, alternatives, pool, beside, reservation
        case fitOrder = "fit_order"
        case nextWord = "next_word"
        case serviceLabel = "service_label"
        case streetLabel = "street_label"
        case statusText = "status_text"
        case answerNote = "answer_note"
        case monthsText = "months_text"
        case homesText = "homes_text"
        case endsText = "ends_text"
        case lastNo = "last_no"
    }
}

extension CrewDayRequestDTO {
    /// The offers whose crew opened its day; only a street that shares its offers has them here.
    var openDays: [CrewDayProposalDTO] {
        offers.filter { $0.openDay != nil }
    }

    /// This home's own visit on one of them.
    var reservedVisit: String? {
        openDays.lazy.compactMap { $0.openDay?.bookingId }.first
    }

    /// The way to a day this home can still reserve.
    var openDaysTitle: String? {
        guard !openDays.isEmpty, reservedVisit == nil else { return nil }
        return openDays.count == 1 ? "See the day that opened" : "See the days that opened"
    }
}

/// What a crew offers a street: a day, its hours, prices and terms. Choosing it opens nothing.
struct CrewDayProposalDTO: Decodable, Hashable, Identifiable {
    struct Price: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var label: String
        @Kept var needsLook: Bool
        @KeptPart var priceCents: Int?
        /// `tax_added`: an estimate. Looked at before `tax_included`, which is true for such an offer too.
        @KeptPart var priceConvention: String?

        private enum CodingKeys: String, CodingKey {
            case id, label
            case needsLook = "needs_look"
            case priceCents = "price_cents"
            case priceConvention = "price_convention"
        }

        var addsTax: Bool {
            priceConvention == "tax_added"
        }

        var priceText: String? {
            priceCents.map { addsTax ? CrewDayEstimate.text($0) : CrewDayMoney.text($0) }
        }
    }

    struct Rain: Decodable, Hashable {
        @Kept var dateText: String
        @Kept var windowText: String

        private enum CodingKeys: String, CodingKey {
            case dateText = "date_text"
            case windowText = "window_text"
        }
    }

    /// This home's own yes to an offer. It books nothing.
    struct Works: Decodable, Hashable {
        @Kept var isFirst: Bool
        /// `listed`, or `asked` where this crew prices homes like it in private.
        @Kept var priceState: String
        @KeptPart var optionLabel: String?
        @Kept var text: String

        private enum CodingKeys: String, CodingKey {
            case text
            case isFirst = "first"
            case priceState = "price_state"
            case optionLabel = "option_label"
        }
    }

    struct PriceForMe: Decodable, Hashable {
        @KeptPart var label: String?
    }

    /// The crew opened its day: now each home can confirm for itself.
    struct OpenDay: Decodable, Hashable {
        @Kept var code: String
        @Kept var title: String
        /// This home has reserved there already.
        @KeptPart var bookingId: String?

        private enum CodingKeys: String, CodingKey {
            case code, title
            case bookingId = "booking_id"
        }
    }

    /// A home's: works, reserve, choose, recommend, change_mind, ask_again. A crew's: withdraw, confirm, decline.
    struct Can: Decodable, Hashable {
        @Kept var works: Bool
        @Kept var reserve: Bool
        @Kept var choose: Bool
        @Kept var recommend: Bool
        @Kept var changeMind: Bool
        @Kept var askAgain: Bool
        @Kept var withdraw: Bool
        @Kept var confirm: Bool
        @Kept var decline: Bool

        private enum CodingKeys: String, CodingKey {
            case works, reserve, choose, recommend, withdraw, confirm, decline
            case changeMind = "change_mind"
            case askAgain = "ask_again"
        }
    }

    @Kept var id: String
    @Kept var status: String
    @KeptPart var crew: CrewDayCrewDTO?
    @Kept var dateText: String
    @Kept var windowText: String
    @Kept var needsText: String
    @Kept var taxIncluded: Bool
    /// The crew's own word that this work isn't taxed; nil from a server that doesn't say, and then nobody knows here.
    @KeptPart var notTaxed: Bool?
    @KeptList var priceOptions: [Price]
    @KeptList var addOns: [Price]
    @Kept var included: [String]
    @Kept var excluded: [String]
    @Kept var outsideOnly: Bool
    @KeptPart var prepNote: String?
    @KeptPart var note: String?
    @KeptPart var rainDate: Rain?
    @KeptPart var expiresText: String?
    @KeptPart var confirmByText: String?
    /// Chosen, but Pantopus still looks for somebody on duty that day: the crew's time to answer hasn't begun.
    @Kept var waitsForPantopus: Bool
    /// What it costs this home, in the server's words, tax said: "Private quote" where no listed price is for it.
    @KeptPart var priceText: String?
    /// The listed price that is for a home like this one; nil where the crew prices it in private.
    @KeptPart var priceForMe: PriceForMe?
    /// "5+ homes fit this offer", for the crew that made it.
    @KeptPart var fitsText: String?
    @Kept var fitsMyHome: Bool
    @KeptPart var recommendedText: String?
    @Kept var recommendedByMe: Bool
    /// From when a home that joined may choose; nil once it may, or won't.
    @KeptPart var chooseText: String?
    @Kept var askedAgain: Bool
    @KeptPart var can: Can?
    @KeptPart var works: Works?
    /// Whether this crew can be booked at all yet, and what is said where it can't.
    @KeptPart var bookingOpen: Bool?
    @KeptPart var bookingText: String?
    @KeptPart var openDay: OpenDay?
    /// Which of the crew's teams the offer is for; only the crew reads it, and its name is on the crew's teams page.
    @KeptPart var teamId: String?
    /// To its own crew, in a street that shares its offers: "5+ homes say this works", and whether it can open its day now.
    @Kept var isPooled: Bool
    @KeptPart var worksText: String?
    /// Enough homes said so for its own minimum.
    @Kept var isEnough: Bool
    /// "2+ homes have reserved", and the group that is with this crew now.
    var reserved: CrewDayReservedDTO
    @KeptPart var group: CrewDayGroupDTO?
    @Kept var canOpen: Bool
    @KeptPart var openText: String?
    /// To its own crew: where it stands, and the day it became.
    @KeptPart var title: String?
    @KeptPart var text: String?
    @KeptPart var crewDayId: String?

    private enum CodingKeys: String, CodingKey {
        case id, status, crew, included, excluded, note, can, title, text, works, group
        case bookingOpen = "booking_open"
        case reserved = "reserved_text"
        case bookingText = "booking_text"
        case openDay = "open_day"
        case isPooled = "pooled"
        case worksText = "works_text"
        case canOpen = "can_open"
        case isEnough = "enough"
        case openText = "open_text"
        case dateText = "date_text"
        case windowText = "window_text"
        case needsText = "needs_text"
        case taxIncluded = "tax_included"
        case notTaxed = "not_taxed"
        case priceOptions = "price_options"
        case addOns = "add_ons"
        case outsideOnly = "outside_only"
        case prepNote = "prep_note"
        case rainDate = "rain_date"
        case expiresText = "expires_text"
        case confirmByText = "confirm_by_text"
        case waitsForPantopus = "waits_for_pantopus"
        case priceText = "price_text"
        case priceForMe = "price_for_me"
        case fitsText = "fits_text"
        case fitsMyHome = "fits_my_home"
        case recommendedText = "recommended_text"
        case recommendedByMe = "recommended_by_me"
        case chooseText = "choose_text"
        case askedAgain = "asked_again"
        case crewDayId = "crew_day_id"
        case teamId = "team_id"
    }
}

extension CrewDayListDTO {
    /// A street that shares its offers, to a crew: how many days an offer may stand there.
    struct Pool: Decodable, Hashable {
        struct Days: Decodable, Hashable {
            @Kept var least: Int
            @Kept var usual: Int
        }

        static let usualDays = 14
        @KeptPart var days: Days?

        /// The longest first, within what the server takes.
        var choices: [Int] {
            let (least, usual) = (days?.least ?? 3, days?.usual ?? Self.usualDays)
            return Set([usual, 10, 7, 5, least]).filter { $0 >= least && $0 <= usual }.sorted(by: >)
        }
    }
}

/// What this home says to an offer. `isFirst` nil leaves its first choice as it is.
struct CrewDayWorksBody: Encodable {
    let isOn: Bool
    var isFirst: Bool?

    private enum CodingKeys: String, CodingKey {
        case isOn = "on"
        case isFirst = "first"
    }
}

/// What homes near this person's own want, where the home that asked lets neighbors see it.
struct CrewDayNearbyRequestDTO: Decodable, Hashable, Identifiable {
    struct Home: Decodable, Hashable, Identifiable {
        @Kept var id: String
        @Kept var line: String
        @Kept var joined: Bool
    }

    @Kept var id: String
    @Kept var service: String
    @Kept var serviceLabel: String
    @Kept var areaText: String
    @Kept var title: String
    @Kept var line: String
    @Kept var joined: Bool
    @KeptPart var joinedText: String?
    @KeptList var myHomes: [Home]

    private enum CodingKeys: String, CodingKey {
        case id, service, title, line, joined
        case serviceLabel = "service_label"
        case areaText = "area_text"
        case joinedText = "joined_text"
        case myHomes = "my_homes"
    }
}

/// `GET /requests/:id`: the same address for the home that asked, one that joined, and a neighbor.
struct CrewDayRequestPageDTO: Decodable, Hashable {
    enum Page: Hashable {
        case mine(CrewDayRequestDTO)
        case nearby(CrewDayNearbyRequestDTO)
    }

    /// `starter`, `joined` or `nearby`.
    let role: String
    let page: Page
    let paidRoutes: CrewDayPaidRoutesDTO?

    private enum CodingKeys: String, CodingKey {
        case role, request
        case paidRoutes = "paid_routes"
    }

    init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        role = try box.decode(String.self, forKey: .role)
        paidRoutes = try? box.decode(CrewDayPaidRoutesDTO.self, forKey: .paidRoutes)
        page = try role == "nearby"
            ? .nearby(box.decode(CrewDayNearbyRequestDTO.self, forKey: .request))
            : .mine(box.decode(CrewDayRequestDTO.self, forKey: .request))
    }
}

// MARK: - What a household sends

struct CrewDayAskBody: Encodable {
    let service: String
    let businessId: String?
    let homeId: String
    let months: [String]
    let note: String?
    /// Homes nearby may see that somebody wants this, never who. Off unless they say so.
    let neighbors: Bool
    let fit: CrewDayFit

    private enum CodingKeys: String, CodingKey {
        case service, months, note, neighbors, fit
        case businessId = "business_id"
        case homeId = "home_id"
    }
}

/// "Count me in", for one home, with what it says about itself.
struct CrewDayInterestBody: Encodable, Hashable {
    let homeId: String
    let fit: CrewDayFit

    private enum CodingKeys: String, CodingKey {
        case fit
        case homeId = "home_id"
    }
}

/// One change to a request that waits; only what is named changes.
struct CrewDayRequestChange: Encodable, Hashable {
    var neighbors: Bool?
    var months: [String]?
    var fit: CrewDayFit?
    var stillRight: Bool?
    var renew: Bool?
    var askOthers: Bool?

    private enum CodingKeys: String, CodingKey {
        case neighbors, months, fit, renew
        case stillRight = "still_right"
        case askOthers = "ask_others"
    }
}
