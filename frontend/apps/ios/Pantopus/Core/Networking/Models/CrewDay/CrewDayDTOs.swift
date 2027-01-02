//
//  CrewDayDTOs.swift
//  Pantopus
//
//  Crew Day (docs/product/crew-day/README.md): the invitation, and a household's own visit
//  (`backend/services/crewDay/reads.js`). Every state, deadline, sentence and list of actions is the server's, written
//  once in `words.js`; amounts are whole cents, tax included, and are never added up here.
//

import Foundation

struct CrewDayActionDTO: Decodable, Hashable, Identifiable {
    @Kept var key: String
    @Kept var label: String
    /// `primary`, `secondary` or `quiet`.
    @Kept var style: String

    var id: String {
        key
    }
}

/// Where a visit stands, whose move it is and by when.
struct CrewDayStateDTO: Decodable, Hashable {
    @Kept var key: String
    @Kept var tone: String
    @Kept var title: String
    @Kept var body: String
    /// Whose move it is: `you`, `crew`, `household`, `pantopus`, or nobody's.
    @KeptPart var who: String?
    /// The whole line about the deadline, verb and all: "Reserve by Thu, Dec 31 at 8 AM".
    @KeptPart var deadlineLine: String?

    private enum CodingKeys: String, CodingKey {
        case key, tone, title, body, who
        case deadlineLine = "deadline_line"
    }
}

struct CrewDayCrewDTO: Decodable, Hashable {
    struct Rating: Decodable, Hashable {
        @Kept var average: Double
        @Kept var count: Int

        var isEmpty: Bool {
            count < 1
        }
    }

    @Kept var businessUserId: String
    @Kept var name: String
    @KeptPart var username: String?
    @KeptPart var avatarUrl: String?
    @Kept var verified: Bool
    @KeptPart var rating: Rating?

    private enum CodingKeys: String, CodingKey {
        case name, username, verified, rating
        case businessUserId = "business_user_id"
        case avatarUrl = "avatar_url"
    }
}

/// A kind of home, or an extra, with its price; none where the crew looks first.
struct CrewDayOptionDTO: Decodable, Hashable, Identifiable {
    @Kept var id: String
    @Kept var label: String
    @Kept var needsLook: Bool
    let package: String?
    let open: Bool?
    let minutes: Int?
    let workMinutes: Int?
    let between: Int?
    let can: [String: Bool]?
    let covered: Bool?
    @KeptPart var priceCents: Int?
    /// `tax_added`: `priceCents` is an estimate then, with the day's rate. Missing: the tax is inside.
    @KeptPart var priceConvention: String?
    /// Both ways' totals, while there is something to compare.
    @KeptPart var compare: CrewDayCompareDTO?
    /// For the crew alone: its catalog price for the same work, where the comparison stands, and what it said of a trip.
    @KeptPart var usualItemId: String?
    @KeptPart var usual: CrewDayUsualDTO?
    @KeptPart var trip: CrewDayTrip?

    private enum CodingKeys: String, CodingKey {
        case id, label, compare, usual, trip, package, open, minutes, between, can, covered
        case workMinutes = "work_minutes"
        case needsLook = "needs_look"
        case priceCents = "price_cents"
        case priceConvention = "price_convention"
        case usualItemId = "usual_item_id"
    }

    var addsTax: Bool {
        priceConvention == "tax_added"
    }
}

/// Whether new paid reservations are being taken, in the server's words while they aren't.
struct CrewDayPaidRoutesDTO: Decodable, Hashable {
    @Kept var open: Bool
    @KeptPart var text: String?

    /// What to say; nil while everything is open.
    var closedText: String? {
        open ? nil : text
    }
}

/// The backup date a crew offers with the day: each home chooses it, and nothing moves by itself.
struct CrewDayRainDTO: Decodable, Hashable {
    @Kept var date: String
    @Kept var windowStart: String
    @Kept var windowEnd: String
    @Kept var dateText: String
    @Kept var windowText: String
    /// The whole sentence a household reads.
    @Kept var text: String

    private enum CodingKeys: String, CodingKey {
        case date, text
        case windowStart = "window_start"
        case windowEnd = "window_end"
        case dateText = "date_text"
        case windowText = "window_text"
    }
}

/// Where a day stands, as homes and neighbors read it: "Gathering interest", "Goes ahead with 3 homes." It moves at two fixed
/// times a day, so nobody sees that somebody just joined or left. The words are the server's.
struct CrewDayStandingDTO: Decodable, Hashable {
    @Kept var label: String
    @Kept var text: String
}

/// The day as every household reads it.
struct CrewDayOfferDTO: Decodable, Hashable, Identifiable {
    @Kept var id: String
    @Kept var code: String
    @Kept var title: String
    @Kept var service: String
    @Kept var serviceLabel: String
    @Kept var streetLabel: String
    @Kept var city: String
    @Kept var region: String
    /// The street's own, for when its day ends.
    @KeptPart var timezone: String?
    @Kept var serviceDate: String
    @Kept var dateText: String
    @Kept var windowText: String
    @Kept var bookingClosesText: String
    @Kept var confirmed: Bool
    @KeptPart var minHomes: Int?
    @KeptPart var decideByText: String?
    @Kept var included: [String]
    @Kept var excluded: [String]
    @Kept var outsideOnly: Bool
    @KeptPart var prepNote: String?
    @Kept var taxIncluded: Bool
    @KeptPart var priceFrom: CrewDayOptionDTO?
    @KeptList var priceOptions: [CrewDayOptionDTO]
    @KeptList var addOns: [CrewDayOptionDTO]
    @KeptPart var crew: CrewDayCrewDTO?
    @KeptPart var card: CrewDayGoingDTO?
    /// None from a server that has no such status, and on a visit once its day is confirmed.
    @KeptPart var standing: CrewDayStandingDTO?
    @KeptPart var rainDate: CrewDayRainDTO?
    @Kept var shareUrl: String
    @Kept var canShare: Bool
    /// In a list of a crew's days: until when it may stand there. Then it is read again.
    @KeptPart var until: String?
    /// When a card is held for it: "Your card is held 24 hours before the visit, or right away if you book later."
    @KeptPart var holdText: String?

    private enum CodingKeys: String, CodingKey {
        case id, code, title, service, city, region, timezone, confirmed, included, excluded, crew, card, standing, until
        case serviceLabel = "service_label"
        case streetLabel = "street_label"
        case serviceDate = "service_date"
        case dateText = "date_text"
        case windowText = "window_text"
        case bookingClosesText = "booking_closes_text"
        case minHomes = "min_homes"
        case decideByText = "decide_by_text"
        case outsideOnly = "outside_only"
        case prepNote = "prep_note"
        case taxIncluded = "tax_included"
        case priceFrom = "price_from"
        case priceOptions = "price_options"
        case addOns = "add_ons"
        case rainDate = "rain_date"
        case shareUrl = "share_url"
        case canShare = "can_share"
        case holdText = "hold_text"
    }
}

/// Whether the day goes ahead, in the server's words. How many homes have joined is nobody's to read here.
struct CrewDayGoingDTO: Decodable, Hashable {
    @Kept var tone: String
    @Kept var title: String
    @Kept var body: String
}

/// `GET /public/:code`: the offer, whether it takes homes, and who is reading it.
struct CrewDayInvitationDTO: Decodable, Hashable {
    let credit: CrewDayCreditDTO?

    struct Viewer: Decodable, Hashable {
        /// `crew`, `household` or `none`.
        @Kept var role: String
        @KeptPart var bookingId: String?
        /// Every visit of this person on the day; empty from a server that allows one.
        @Kept var bookingIds: [String]
        /// Ask Pantopus can read this day for this person: not one only for people with the link.
        @Kept var mayAsk: Bool
        /// A visit of this person's own stands on the day. A question, a price and a waitlist place are none; false too
        /// from a server that doesn't say.
        @Kept var reserved: Bool

        private enum CodingKeys: String, CodingKey {
            case role, reserved
            case bookingId = "booking_id"
            case bookingIds = "booking_ids"
            case mayAsk = "may_ask"
        }
    }

    let offer: CrewDayOfferDTO
    /// `open`, `full`, `closed`, `cancelled`, `fell_through` or `done`.
    let availability: String
    let packages: CrewDayPackageQuestions?
    /// "Reserve by …" or "Book by …"; none once it is closed.
    let bookByLine: String?
    let viewer: Viewer?
    let paidRoutes: CrewDayPaidRoutesDTO?
    /// The crew is on the street and takes homes as they come.
    let today: CrewDayTodayDTO?
    /// The same work without the street.
    let byItself: CrewDayByItselfDTO?

    private enum CodingKeys: String, CodingKey {
        case availability, viewer, today, packages, credit
        case byItself = "by_itself"
        case bookByLine = "book_by_line"
        case paidRoutes = "paid_routes"
    }

    init(from decoder: any Decoder) throws {
        offer = try CrewDayOfferDTO(from: decoder)
        let container = try decoder.container(keyedBy: CodingKeys.self)
        packages = try container.decodeIfPresent(CrewDayPackageQuestions.self, forKey: .packages)
        availability = (try? container.decodeIfPresent(String.self, forKey: .availability)) ?? ""
        bookByLine = try? container.decodeIfPresent(String.self, forKey: .bookByLine)
        viewer = try? container.decodeIfPresent(Viewer.self, forKey: .viewer)
        credit = try? container.decodeIfPresent(CrewDayCreditDTO.self, forKey: .credit)
        paidRoutes = try? container.decodeIfPresent(CrewDayPaidRoutesDTO.self, forKey: .paidRoutes)
        byItself = try? container.decodeIfPresent(CrewDayByItselfDTO.self, forKey: .byItself)
        // Where nothing paid is taken nobody is told that a visit fits.
        today = paidRoutes?.closedText == nil ? try? container.decodeIfPresent(CrewDayTodayDTO.self, forKey: .today) : nil
    }
}

/// `POST /public/:code/quote`: the price for one home, and whether the day reaches it.
struct CrewDayPriceDTO: Decodable, Hashable {
    @Kept var inArea: Bool
    let fit: CrewDayPackageFit?
    @KeptPart var priceCents: Int?
    @Kept var taxCents: Int
    /// `tax_added`: nobody looked the address up yet, so the price is an estimate.
    @KeptPart var priceConvention: String?
    @KeptPart var message: String?

    var addsTax: Bool {
        priceConvention == "tax_added"
    }

    private enum CodingKeys: String, CodingKey {
        case message, fit
        case inArea = "in_area"
        case priceCents = "price_cents"
        case taxCents = "tax_cents"
        case priceConvention = "price_convention"
    }
}

struct CrewDayPhotoDTO: Decodable, Hashable, Identifiable {
    @Kept var path: String
    @Kept var url: String

    var id: String {
        path
    }
}

/// The photos of a sent report that this person may take out. Those in `only` are some report's only photo, so another one
/// has to take their place.
struct CrewDayPhotoOutDTO: Decodable, Hashable {
    let paths: [String]
    let only: [String]

    private enum CodingKeys: CodingKey { case paths, only }

    static func validPath(_ path: String) -> Bool {
        !path.isEmpty && path == path.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Missing rules aren't permission to leave a report without a photo. KeptPart drops just this offer.
    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        paths = try values.decode([String].self, forKey: .paths)
        only = try values.decode([String].self, forKey: .only)
        guard !paths.isEmpty, paths.allSatisfy(Self.validPath),
              Set(paths).count == paths.count, Set(only).count == only.count, Set(only).isSubset(of: paths),
              paths.count > 1 || only == paths else {
            throw DecodingError.dataCorruptedError(forKey: .only, in: values, debugDescription: "Incomplete photo rules")
        }
    }
}

struct CrewDayAddressDTO: Decodable, Hashable {
    @Kept var line: String
    @KeptPart var city: String?
    @KeptPart var state: String?
    @KeptPart var zip: String?
    @KeptPart var latitude: Double?
    @KeptPart var longitude: Double?

    /// "1420 Maple Street, Camas, WA, 98607".
    var whole: String {
        [line, city, state, zip].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// "1420 Maple Street, Camas".
    var short: String {
        [line, city].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// One line of the private conversation: a message, a quote as it was sent, extra work, or what happened.
struct CrewDayThreadItemDTO: Decodable, Hashable, Identifiable {
    struct Quote: Decodable, Hashable {
        @Kept var no: Int
        /// Nil while it isn't known: then no amount is shown, never $0.
        @KeptPart var totalCents: Int?
        @Kept var taxCents: Int
        @Kept var listed: Bool
        @KeptPart var acceptedAt: String?
        @Kept var current: Bool

        private enum CodingKeys: String, CodingKey {
            case no, listed, current
            case totalCents = "total_cents"
            case taxCents = "tax_cents"
            case acceptedAt = "accepted_at"
        }
    }

    struct Extra: Decodable, Hashable {
        @Kept var amountCents: Int

        private enum CodingKeys: String, CodingKey {
            case amountCents = "amount_cents"
        }
    }

    @Kept var id: String
    @Kept var at: String
    @Kept var from: String
    @Kept var kind: String
    @KeptPart var text: String?
    @KeptPart var quote: Quote?
    @KeptPart var extra: Extra?
}

struct CrewDayLineDTO: Decodable, Hashable {
    @Kept var kind: String
    @Kept var id: String
    @Kept var label: String
    @KeptPart var priceCents: Int?

    private enum CodingKeys: String, CodingKey {
        case kind, id, label
        case priceCents = "price_cents"
    }
}

/// New dates offered to a home, for it to answer.
struct CrewDayDatesDTO: Decodable, Hashable {
    struct Day: Decodable, Hashable, Identifiable {
        @Kept var date: String
        @Kept var dateText: String
        @Kept var windowText: String

        var id: String {
            date
        }

        private enum CodingKeys: String, CodingKey {
            case date
            case dateText = "date_text"
            case windowText = "window_text"
        }
    }

    @Kept var id: String
    @KeptPart var note: String?
    @Kept var deadlineText: String
    @KeptList var dates: [Day]
    /// What a pick does to the card: "We'll hold $217.60 on Visa ending 4242 again before the new date."
    @KeptPart var cardText: String?

    private enum CodingKeys: String, CodingKey {
        case id, note, dates
        case cardText = "card_text"
        case deadlineText = "deadline_text"
    }
}

/// A credit never changes the quoted or agreed price. Use only the notice written for this reader.
struct CrewDayCreditDTO: Decodable, Hashable {
    let text: String
    let note: String?
    let payerName: String?
    let crewCents: Int?

    private enum CodingKeys: String, CodingKey {
        case text, note
        case payerName = "payer_name"
        case crewCents = "crew_cents"
    }
}
