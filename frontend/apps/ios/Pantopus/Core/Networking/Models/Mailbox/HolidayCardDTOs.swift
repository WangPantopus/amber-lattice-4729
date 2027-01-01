//
//  HolidayCardDTOs.swift
//  Pantopus
//
//  Christmas cards (launch keys `holiday_cards` + `mailbox`; server
//  `backend/services/holidayCards.js`): the season's pictures, today's card,
//  sending one and taking it back, and the card a piece of mail carries.
//

// swiftlint:disable file_length

import Foundation

/// When a card comes: with the next morning's mail, the next morning sealed
/// until Christmas, on Christmas morning, or (by email) right away.
public enum HolidayCardArrival: String, Sendable, Hashable, CaseIterable {
    case nextMorning = "next_morning"
    case sealedChristmas = "sealed_christmas"
    case christmasMorning = "christmas_morning"
    case now
}

/// The digital stamps left, with `GET /api/mailbox/cards` while postage is on.
public struct HolidayCardStamps: Decodable, Sendable, Hashable {
    public let available: Int
    public let freeRemaining: Int
    public let paidRemaining: Int

    private enum CodingKeys: String, CodingKey {
        case available
        case freeRemaining = "free_remaining"
        case paidRemaining = "paid_remaining"
    }
}

/// `GET /api/mailbox/cards` — route `backend/routes/mailbox.js:1776`: whether
/// sending is open, the pictures and their collections, the arrivals open
/// now and today's card.
public struct HolidayCardsResponse: Decodable, Sendable, Hashable {
    public let postageEnabled: Bool
    /// A card by link takes no stamp, with its sender's own photo on it too; a voice greeting on it does (December 23,
    /// 2026). False from older servers and with digital stamps off: a link costs what any card does.
    public let linkFree: Bool
    /// Digital stamps left (postage on; nil when they couldn't be read).
    public let stamps: HolidayCardStamps?
    public let open: Bool
    /// The server's own `open`: Christmas cards can be sent now (`open` is also true while a thank-you card or the
    /// year-round photo card can be).
    public let christmasOpen: Bool
    public let holiday: String
    public let year: Int
    /// The last day cards can be sent (`YYYY-MM-DD`).
    public let closesOn: String?
    /// The most letters a note can have.
    public let messageLimit: Int
    /// Every picture, in number order.
    public let designs: [HolidayCardDesign]
    /// The pictures' collections in the order Pick a card shows them;
    /// empty from a server without collections (one grid of every picture).
    public let collections: [HolidayCardCollection]
    /// The arrivals open now for a person found by name, and by email.
    public let personArrivals: [HolidayCardArrival]
    public let emailArrivals: [HolidayCardArrival]
    /// Every arrival open now for a card to an email address (and a list of only addresses): the three a person
    /// has, its email going at the sender's 7 a.m. or on Christmas morning, and right away (`arrivals.email_all`).
    /// Nil from older servers: `emailArrivals` as before. A card by link keeps `emailArrivals`.
    public let emailAllArrivals: [HolidayCardArrival]?
    /// Every arrival open now for one person on Pantopus, right away (`now`) included (`arrivals.person_all`,
    /// cards-next 3.3, sent with `improved`). Nil from older servers and with the switch off: `personArrivals`.
    public let personAllArrivals: [HolidayCardArrival]?
    /// The next 7 a.m. round where the sender lives: the carrier's pickup.
    public let nextRoundAt: String?
    /// 7 a.m. on Christmas morning where the sender lives.
    public let christmasMorningAt: String?
    public let timeZone: String?
    /// The card sent today, if any (one a day).
    public let today: SentHolidayCard?
    /// How many one card can go to at once: 20 with digital stamps on (a
    /// list, `POST /api/mailbox/cards/batch`), else 1.
    public let maxRecipients: Int
    /// The server keeps a signature beside FROM (`card_table`, plan 8.2): its box and the most bytes it takes. Nil
    /// from older servers and with the key off: no signing, the typed first name as before.
    public let signature: HolidayCardSignatureSpec?
    /// Which of a card's own photo and voice can be added now (launch key `holiday_card_memories`); nil from older
    /// servers.
    public let media: HolidayCardMediaSpec?
    /// "Help me write it" can be used now (the server's launch key `card_note_help`); false from older servers and
    /// with the key off: no button.
    public let noteHelp: Bool
    /// The travelling card (server switch `card_travel`, travelling card plan Part 2): "Let it travel" shows only when
    /// this says it's on; nil from older servers and with the switch off.
    public let travel: HolidayCardsTravel?
    /// Pick a card shows the card shelves (server switch `card_shelves`, card shelves A5); false from older servers and
    /// with the switch off: one collection at a time behind a row of names.
    public let shelves: Bool
    /// The collections' ids in the order "One from each collection" draws them (card shelves E2); nil from older
    /// servers: the collections' own order.
    public let opening: [String]?
    /// The next round of card improvements is on (server switch `CARD_IMPROVEMENTS`, cards-next contract section 1):
    /// the flow draws the new experience only while this read says so; false (left out) keeps every card screen as it
    /// was. Never kept beyond this read.
    public let improved: Bool
    /// The welcome strip under the mantel (cards-next 4.1, only while `improved`): a new account that opened a card and
    /// has sent none. Nil: no strip.
    public let welcome: HolidayCardWelcome?
    /// "Make a photo card" (cards-next 4.2, only while `improved` and a photo can be added): the design, frames,
    /// caption limit and shapes. Nil: no pill.
    public let photoCard: HolidayCardPhotoCardSpec?
    /// Thank-you cards (cards-next Wave 5, only while `improved`): present while one can be sent now. Its collections
    /// and designs are folded into `collections` and `designs` (last, or alone once `only`), so Pick a card shows them.
    public let thankYou: HolidayCardThankYouSpec?
    /// The year-round photo card (G5.3, only while `improved`): present while one can be sent now, by the server's
    /// clock alone. Nil: nothing new is offered.
    public let photoCardEveryday: HolidayCardEverydayPhotoSpec?
    /// The sheet ("What's it for?"): every occasion there is a card for, by the person's own clock. Nil while the server
    /// has only Christmas cards.
    public let sheet: CardSheetList?

    private enum CodingKeys: String, CodingKey {
        case open, holiday, year, designs, collections, arrivals, today, stamps, signature, media, travel, shelves, opening
        case improved, welcome, sheet
        case photoCard = "photo_card"
        case photoCardEveryday = "photo_card_everyday"
        case thankYou = "thank_you"
        case noteHelp = "note_help"
        case maxRecipients = "max_recipients"
        case postageEnabled = "postage_enabled"
        case linkFree = "link_free"
        case closesOn = "closes_on"
        case messageLimit = "message_limit"
        case nextRoundAt = "next_round_at"
        case christmasMorningAt = "christmas_morning_at"
        case timeZone = "time_zone"
    }

    private struct Arrivals: Decodable {
        let person: [String]?
        let email: [String]?
        let emailAll: [String]?
        let personAll: [String]?

        private enum CodingKeys: String, CodingKey {
            case person, email
            case emailAll = "email_all"
            case personAll = "person_all"
        }
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        improved = (try? c.decodeIfPresent(Bool.self, forKey: .improved)) == true
        let thankYou = improved ? try? c.decodeIfPresent(HolidayCardThankYouSpec.self, forKey: .thankYou) : nil
        self.thankYou = thankYou
        let everyday = improved ? try? c.decodeIfPresent(HolidayCardEverydayPhotoSpec.self, forKey: .photoCardEveryday) : nil
        photoCardEveryday = everyday
        // Christmas cards are closed: a thank-you read says so, or the year-round photo card's does.
        let only = thankYou?.only == true || everyday?.only == true
        christmasOpen = try c.decode(Bool.self, forKey: .open)
        open = christmasOpen || thankYou != nil || everyday != nil
        postageEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .postageEnabled)) ?? false
        linkFree = (try? c.decodeIfPresent(Bool.self, forKey: .linkFree)) ?? false
        stamps = try? c.decodeIfPresent(HolidayCardStamps.self, forKey: .stamps)
        holiday = (try? c.decodeIfPresent(String.self, forKey: .holiday)) ?? "christmas"
        year = (try? c.decodeIfPresent(Int.self, forKey: .year)) ?? 2026
        closesOn = only ? thankYou?.closesOn : try? c.decodeIfPresent(String.self, forKey: .closesOn)
        messageLimit = (try? c.decodeIfPresent(Int.self, forKey: .messageLimit)) ?? 300
        designs = try c.decode([HolidayCardDesign].self, forKey: .designs) + (thankYou?.designs ?? [])
        let christmas = only ? [] : (try? c.decodeIfPresent([HolidayCardCollection].self, forKey: .collections)) ?? []
        collections = christmas + (thankYou?.collections ?? [])
        let arrivals = try? c.decodeIfPresent(Arrivals.self, forKey: .arrivals)
        personArrivals = (arrivals?.person ?? []).compactMap(HolidayCardArrival.init(rawValue:))
        emailArrivals = (arrivals?.email ?? []).compactMap(HolidayCardArrival.init(rawValue:))
        let emailAll = (arrivals?.emailAll ?? []).compactMap(HolidayCardArrival.init(rawValue:))
        emailAllArrivals = emailAll.isEmpty ? nil : emailAll
        let personAll = (arrivals?.personAll ?? []).compactMap(HolidayCardArrival.init(rawValue:))
        personAllArrivals = personAll.isEmpty ? nil : personAll
        nextRoundAt = try? c.decodeIfPresent(String.self, forKey: .nextRoundAt)
        christmasMorningAt = try? c.decodeIfPresent(String.self, forKey: .christmasMorningAt)
        timeZone = try? c.decodeIfPresent(String.self, forKey: .timeZone)
        today = try? c.decodeIfPresent(SentHolidayCard.self, forKey: .today)
        maxRecipients = max(1, (try? c.decodeIfPresent(Int.self, forKey: .maxRecipients)) ?? 1)
        signature = try? c.decodeIfPresent(HolidayCardSignatureSpec.self, forKey: .signature)
        media = try? c.decodeIfPresent(HolidayCardMediaSpec.self, forKey: .media)
        noteHelp = (try? c.decodeIfPresent(Bool.self, forKey: .noteHelp)) ?? false
        travel = try? c.decodeIfPresent(HolidayCardsTravel.self, forKey: .travel)
        shelves = (try? c.decodeIfPresent(Bool.self, forKey: .shelves)) ?? false
        opening = only ? nil : try? c.decodeIfPresent([String].self, forKey: .opening)
        welcome = improved ? try? c.decodeIfPresent(HolidayCardWelcome.self, forKey: .welcome) : nil
        photoCard = improved ? try? c.decodeIfPresent(HolidayCardPhotoCardSpec.self, forKey: .photoCard) : nil
        sheet = try? c.decodeIfPresent(CardSheetList.self, forKey: .sheet)
    }

    /// "Add a photo" shows (the server takes one now, and this build carries the memories), unless no bought stamp
    /// is left and none can be bought.
    var takesPhoto: Bool {
        photoUsable && mediaStamp != .unavailable
    }

    /// The server takes a photo now, whatever the stamps say: on a card by link it needs none (`linkFree`).
    var photoUsable: Bool {
        LaunchFeatures.holidayCardMemories && media?.photo?.usable == true
    }

    /// A Live Photo keeps its moving part (the server takes one now).
    var takesLivePhoto: Bool {
        photoUsable && media?.photo?.live?.usable == true
    }

    /// The most bytes a Live Photo's moving part can be.
    var livePhotoMaxBytes: Int {
        media?.photo?.live?.maxBytes ?? 15_728_640
    }

    /// "Record a greeting" shows.
    var takesVoice: Bool {
        LaunchFeatures.holidayCardMemories && media?.voice?.usable == true && mediaStamp != .unavailable
    }

    /// The server takes a photo or greeting now and this build carries them, whatever the stamps say: a send carries
    /// what's attached (the server refuses it, saying why, rather than the card going without it).
    var takesMemories: Bool {
        LaunchFeatures.holidayCardMemories && (media?.photo?.usable == true || media?.voice?.usable == true)
    }

    /// Whether a photo or greeting can go now: `ready` (or a server without the rule), `buy` (the buttons open the
    /// stamp books) or `unavailable`.
    var mediaStamp: HolidayCardMediaSpec.BoughtStamp.State {
        media?.boughtStamp?.state ?? .ready
    }
}

/// `thank_you` on `GET /api/mailbox/cards` (cards-next Wave 5, `server-wave5-fields.md` section 1): what to call a
/// thank-you card, what it prints under its picture, its envelope, and its open collections, designs and arrivals.
public struct HolidayCardThankYouSpec: Decodable, Sendable, Hashable {
    /// Christmas cards are closed: the entry reads `entry` and Pick a card shows these collections alone.
    public let only: Bool
    public let entry: String
    public let name: String
    public let plural: String
    public let strip: String
    public let envelope: String?
    public let closesOn: String?
    public let collections: [HolidayCardCollection]
    public let designs: [HolidayCardDesign]
    public let personArrivals: [HolidayCardArrival]
    public let emailArrivals: [HolidayCardArrival]
    public let linkArrivals: [HolidayCardArrival]

    private enum CodingKeys: String, CodingKey {
        case only, entry, name, plural, strip, envelope, collections, designs, arrivals
        case closesOn = "closes_on"
    }

    private struct Design: Decodable {
        let id: String
        let caption: String
        let paper: String?
        let height: Int?
        let slug: String?
        let table: String?
        let mood: String?
        let credit: String?
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        only = (try? c.decodeIfPresent(Bool.self, forKey: .only)) == true
        entry = (try? c.decodeIfPresent(String.self, forKey: .entry)) ?? "Send a thank-you card"
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? "thank-you card"
        plural = (try? c.decodeIfPresent(String.self, forKey: .plural)) ?? "thank-you cards"
        strip = try c.decode(String.self, forKey: .strip)
        envelope = try? c.decodeIfPresent(String.self, forKey: .envelope)
        closesOn = try? c.decodeIfPresent(String.self, forKey: .closesOn)
        collections = (try? c.decodeIfPresent([HolidayCardCollection].self, forKey: .collections)) ?? []
        // `number` is null on a thank-you design: held as 0, as the photo card's.
        designs = ((try? c.decodeIfPresent([Design].self, forKey: .designs)) ?? []).map {
            HolidayCardDesign(
                id: $0.id,
                number: 0,
                caption: $0.caption,
                paper: $0.paper ?? "#f7f0e2",
                height: $0.height,
                slug: $0.slug,
                table: $0.table,
                verse: nil,
                mood: $0.mood,
                credit: $0.credit
            )
        }
        let arrivals = try? c.decodeIfPresent([String: [String]].self, forKey: .arrivals)
        func choices(_ key: String) -> [HolidayCardArrival] {
            (arrivals?[key] ?? []).compactMap(HolidayCardArrival.init(rawValue:))
        }
        personArrivals = choices("person")
        emailArrivals = choices("email")
        linkArrivals = choices("link")
    }

    /// A design of these collections.
    public func holds(_ designId: String?) -> Bool {
        guard let designId else { return false }
        return designs.contains { $0.id == designId }
    }
}

/// The fields of a card that says its `kind` on any read that describes it (`"thank_you"`, Wave 5; `"photo"`, the
/// year-round photo card, G5.3): what to call it, what it prints under its picture and which envelope it lies on. A
/// kind this build doesn't know is held the same way (its name, strip and envelope; no mantel, no share video). Nil for
/// a Christmas card, which is drawn as before.
public struct CardThankYou: Decodable, Sendable, Hashable {
    public let kind: String
    public let name: String
    public let strip: String?
    public let envelope: String?

    private enum CodingKeys: String, CodingKey {
        case kind, name, strip, envelope
    }

    /// Nil unless the card says a `kind`.
    static func read(_ decoder: any Decoder) -> CardThankYou? {
        guard let c = try? decoder.container(keyedBy: CodingKeys.self),
              let kind = try? c.decodeIfPresent(String.self, forKey: .kind), !kind.isEmpty else { return nil }
        let fallback = switch kind {
        case "thank_you": "thank-you card"
        case "photo": "photo card"
        default: "card"
        }
        return CardThankYou(
            name: line(try? c.decodeIfPresent(String.self, forKey: .name)) ?? fallback,
            strip: line(try? c.decodeIfPresent(String.self, forKey: .strip)),
            envelope: try? c.decodeIfPresent(String.self, forKey: .envelope),
            kind: kind
        )
    }

    /// What any card's read says to print under its picture (`strip`, verbatim), whatever its kind, a Christmas card's
    /// included; nil when it says none: "CHRISTMAS, {year}" as before.
    static func strip(_ decoder: any Decoder) -> String? {
        guard let c = try? decoder.container(keyedBy: CodingKeys.self) else { return nil }
        return line(try? c.decodeIfPresent(String.self, forKey: .strip))
    }

    /// A line the server sent, or nil when it is missing or blank. Never changed.
    static func line(_ text: String?) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }

    public init(name: String, strip: String?, envelope: String?, kind: String = "thank_you") {
        self.kind = kind
        self.name = name
        self.strip = strip
        self.envelope = envelope
    }

    public init(from decoder: any Decoder) throws {
        guard let read = Self.read(decoder) else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "a card without a kind"))
        }
        self = read
    }

    /// It lies on the cream linen envelope.
    public var cream: Bool {
        envelope == "cream"
    }

    /// The year-round photo card.
    public var isPhoto: Bool {
        kind == "photo"
    }
}

/// `send_thank_you` on an opened Christmas card someone received (Wave 5): "Send a thank-you card" to its sender.
public struct CardSendThankYou: Decodable, Sendable, Hashable {
    public let label: String
    public let userId: String
    public let name: String

    private enum CodingKeys: String, CodingKey {
        case label, to
    }

    private struct Person: Decodable {
        let userId: String
        let name: String?

        private enum CodingKeys: String, CodingKey {
            case name
            case userId = "user_id"
        }
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        label = (try? c.decodeIfPresent(String.self, forKey: .label)) ?? "Send a thank-you card"
        let to = try c.decode(Person.self, forKey: .to)
        userId = to.userId
        name = to.name ?? ""
    }
}

/// `photo_card` on `GET /api/mailbox/cards` (cards-next 4.2): the photo card's design (never on Pick a card's shelves), its
/// three frames, the decorated styles in studio order (photo styles, 2026-11-30), the caption's limit and the shapes a
/// photo is cropped to on the phone.
public struct HolidayCardPhotoCardSpec: Decodable, Sendable, Hashable {
    public struct Shape: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let width: Int
        public let height: Int

        private enum CodingKeys: String, CodingKey {
            case id
            case width = "w"
            case height = "h"
        }

        /// Width over height.
        public var aspect: Double {
            Double(width) / Double(max(1, height))
        }
    }

    public let design: String
    public let frames: [String]
    /// The decorated styles' ids, in studio order; empty from a server without them.
    public let styles: [String]
    public let defaultFrame: String
    public let captionLimit: Int
    public let shapes: [Shape]

    private enum CodingKeys: String, CodingKey {
        case design, frames, styles, shapes
        case defaultFrame = "default_frame"
        case captionLimit = "caption_limit"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        design = try c.decode(String.self, forKey: .design)
        frames = (try? c.decodeIfPresent([String].self, forKey: .frames)) ?? []
        styles = (try? c.decodeIfPresent([String].self, forKey: .styles)) ?? []
        defaultFrame = (try? c.decodeIfPresent(String.self, forKey: .defaultFrame)) ?? frames.first ?? "heirloom"
        captionLimit = (try? c.decodeIfPresent(Int.self, forKey: .captionLimit)) ?? 42
        shapes = (try? c.decodeIfPresent([Shape].self, forKey: .shapes)) ?? []
    }

    private init(copying spec: HolidayCardPhotoCardSpec, styles: [String]) {
        design = spec.design
        frames = spec.frames
        self.styles = styles
        defaultFrame = spec.defaultFrame
        captionLimit = spec.captionLimit
        shapes = spec.shapes
    }

    /// The same card with the three frames alone (the year-round photo card has no decorated style).
    func withoutStyles() -> HolidayCardPhotoCardSpec {
        HolidayCardPhotoCardSpec(copying: self, styles: [])
    }
}

/// `photo_card_everyday` on `GET /api/mailbox/cards` (G5.3, `server-everyday-photo-fields.md` section 1): the
/// year-round photo card. Its studio facts are the Christmas photo card's in shape (`photo`, with no decorated
/// styles); the rest is what to call it, what it prints under the photo, its envelope, table and arrivals.
public struct HolidayCardEverydayPhotoSpec: Decodable, Sendable, Hashable {
    /// Christmas cards are closed: this card and the thank-you cards are all there is to send.
    public let only: Bool
    public let entry: String
    public let name: String
    public let plural: String
    /// What a card sent now prints under the photo, verbatim.
    public let strip: String?
    public let envelope: String?
    public let caption: String
    public let paper: String
    public let height: Int?
    public let table: String?
    public let mood: String?
    /// The design, the three frames, the caption's limit and the shapes; `styles` is always empty.
    public let photo: HolidayCardPhotoCardSpec
    public let personArrivals: [HolidayCardArrival]
    public let emailArrivals: [HolidayCardArrival]
    public let linkArrivals: [HolidayCardArrival]

    private enum CodingKeys: String, CodingKey {
        case only, entry, name, plural, strip, envelope, caption, paper, height, table, mood, arrivals
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        photo = try HolidayCardPhotoCardSpec(from: decoder).withoutStyles()
        only = (try? c.decodeIfPresent(Bool.self, forKey: .only)) == true
        entry = (try? c.decodeIfPresent(String.self, forKey: .entry)) ?? "Send a photo card"
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? "photo card"
        plural = (try? c.decodeIfPresent(String.self, forKey: .plural)) ?? "photo cards"
        strip = CardThankYou.line(try? c.decodeIfPresent(String.self, forKey: .strip))
        envelope = try? c.decodeIfPresent(String.self, forKey: .envelope)
        caption = (try? c.decodeIfPresent(String.self, forKey: .caption)) ?? "A note for you"
        paper = (try? c.decodeIfPresent(String.self, forKey: .paper)) ?? "#f7f0e2"
        height = try? c.decodeIfPresent(Int.self, forKey: .height)
        table = try? c.decodeIfPresent(String.self, forKey: .table)
        mood = try? c.decodeIfPresent(String.self, forKey: .mood)
        let arrivals = try? c.decodeIfPresent([String: [String]].self, forKey: .arrivals)
        func choices(_ key: String) -> [HolidayCardArrival] {
            (arrivals?[key] ?? []).compactMap(HolidayCardArrival.init(rawValue:))
        }
        personArrivals = choices("person")
        emailArrivals = choices("email")
        linkArrivals = choices("link")
    }

    /// The card as a design the flow can hold (it is never in `designs`): the server's stock fields.
    public var design: HolidayCardDesign {
        HolidayCardDesign(
            id: photo.design,
            number: 0,
            caption: caption,
            paper: paper,
            height: height ?? 1056,
            slug: nil,
            table: table,
            verse: nil,
            mood: mood
        )
    }
}

/// A photo card's front (cards-next 4.2): its frame (`heirloom`, `midnight` or `arch`) and the sender's line under the
/// photo; with a decorated style (photo styles, 2026-11-30), its `style` id, the frame then being that style's fallback
/// and the line its family line. On a read piece, Sent's page and Look it over; nil for every other card and while a
/// photo card is sealed.
public struct CardFront: Codable, Sendable, Hashable {
    public let frame: String
    public let caption: String?
    /// The decorated style's id; nil for a frame only (and from a server or card without styles).
    public let style: String?

    public init(frame: String, caption: String?, style: String? = nil) {
        self.frame = frame
        self.caption = caption
        self.style = style
    }
}

/// A photo card's front as a list, the mantel and a Sent row draw it (`front_thumb`, only while the card round is on;
/// the founder's review of November 29): its frame and caption, and when shown its photo's size and `url`, the small
/// copy's address on this API (`…/card-media/<file>?size=small`). Covered: a stranger's photo the reader hasn't
/// uncovered on the table, which carries no photo. Absent for every other card, while sealed, and with the round off.
public struct CardFrontThumb: Decodable, Sendable, Hashable {
    public let frame: String
    public let caption: String?
    /// The decorated style's id, when the card has one.
    public let style: String?
    public let covered: Bool
    public let fileId: String?
    public let width: Int?
    public let height: Int?
    public let url: String?

    /// The photo can be drawn: not covered, and its small copy's address given.
    public var shown: Bool {
        !covered && url != nil
    }

    /// The photo's shape (width over height), 4:3 when the server didn't say.
    public var aspect: CGFloat {
        guard let width, let height, width > 0, height > 0 else { return 4 / 3 }
        return CGFloat(width) / CGFloat(height)
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        frame = (try? c.decodeIfPresent(String.self, forKey: .frame)) ?? "heirloom"
        caption = try? c.decodeIfPresent(String.self, forKey: .caption)
        style = try? c.decodeIfPresent(String.self, forKey: .style)
        url = try? c.decodeIfPresent(String.self, forKey: .url)
        // Only a front that says it is shown and carries its address is drawn.
        covered = (try? c.decodeIfPresent(Bool.self, forKey: .covered)) ?? true
        fileId = try? c.decodeIfPresent(String.self, forKey: .fileId)
        width = try? c.decodeIfPresent(Int.self, forKey: .width)
        height = try? c.decodeIfPresent(Int.self, forKey: .height)
    }

    private enum CodingKeys: String, CodingKey {
        case frame, caption, style, covered, width, height, url
        case fileId = "file_id"
    }
}

public extension HolidayCardDesign {
    /// The photo card as a design the flow can hold (it is never in `designs`): the server's stock fields, so lists,
    /// envelopes and older builds draw its stock picture at this id.
    static func photoCard(id: String) -> HolidayCardDesign {
        HolidayCardDesign(
            id: id,
            number: 0,
            caption: "Merry Christmas",
            paper: "#f7f0e2",
            height: 1056,
            slug: nil,
            table: "#1c2233",
            verse: nil,
            mood: "nostalgia"
        )
    }
}

/// `welcome` on `GET /api/mailbox/cards` (cards-next 4.1): the card a new account opened, and what the strip offers.
public struct HolidayCardWelcome: Decodable, Sendable, Hashable {
    /// The opened card "Write back" answers.
    public let cardId: String
    /// The first word of its sender's name as the Mailbox names them ("Someone" when it can't be read).
    public let fromFirstName: String
    /// A reply can be written to that card now.
    public let canWriteBack: Bool
    /// Stamps they can send with now; nil when the balance couldn't be read.
    public let stamps: Int?

    private enum CodingKeys: String, CodingKey {
        case stamps
        case cardId = "card_id"
        case fromFirstName = "from_first_name"
        case canWriteBack = "can_write_back"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        cardId = try c.decode(String.self, forKey: .cardId)
        fromFirstName = MailPieceModel.firstText(try? c.decodeIfPresent(String.self, forKey: .fromFirstName)) ?? "Someone"
        canWriteBack = (try? c.decodeIfPresent(Bool.self, forKey: .canWriteBack)) == true
        stamps = try? c.decodeIfPresent(Int.self, forKey: .stamps)
    }
}

/// `signature` on `GET /api/mailbox/cards`: the box a signature is drawn in (400 × 100) and the most bytes it can take
/// as compact JSON (2048). `saves`: the account can keep one signature for the next cards (founder, 2026-11-16;
/// `PUT`/`DELETE /api/mailbox/cards/signature`), and `saved` is the one it keeps (nil: none, or an older server).
public struct HolidayCardSignatureSpec: Decodable, Sendable, Hashable {
    public let width: Int
    public let height: Int
    public let maxBytes: Int
    public let saves: Bool
    public let saved: CardSignature?

    private enum CodingKeys: String, CodingKey {
        case width = "w"
        case height = "h"
        case maxBytes = "max_bytes"
        case saves, saved
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        width = try c.decode(Int.self, forKey: .width)
        height = try c.decode(Int.self, forKey: .height)
        maxBytes = try c.decode(Int.self, forKey: .maxBytes)
        saves = (try? c.decodeIfPresent(Bool.self, forKey: .saves)) == true
        // A saved signature this app can't read leaves the card unsigned, never the signing itself.
        saved = try? c.decodeIfPresent(CardSignature.self, forKey: .saved)
    }
}

/// `PUT /api/mailbox/cards/signature`: the signature to keep, and back as kept.
/// `PUT /api/mailbox/cards/:id/public`: the sender lets anyone with the link read their card, or makes it private again.
public struct CardPublicBody: Codable, Sendable, Hashable {
    public let `public`: Bool

    public init(isPublic: Bool) {
        self.public = isPublic
    }
}

/// The card's public link id after `PUT /cards/:id/public`; nil while private.
public struct CardPublicResponse: Decodable, Sendable, Hashable {
    public let publicId: String?
    /// Whether the link shows the card's words yet (`shows_now`): false while the card hasn't arrived or is still
    /// sealed, when the link shows the plain card page. Nil from a server that doesn't say.
    public let showsNow: Bool?

    private enum CodingKeys: String, CodingKey {
        case publicId = "public_id"
        case showsNow = "shows_now"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        publicId = try c.decodeIfPresent(String.self, forKey: .publicId)
        showsNow = try? c.decodeIfPresent(Bool.self, forKey: .showsNow)
    }
}

public struct CardSignatureBody: Codable, Sendable, Hashable {
    public let signature: CardSignature

    public init(signature: CardSignature) {
        self.signature = signature
    }
}

/// The sender's own signature beside FROM (`card_table`, plan 8.2): 1 to 40 pen strokes in a `width` × `height`
/// (400 × 100) box, each a flat list of whole-number x, y pairs. Sent with the card, kept with its note (never on
/// the Mail row), and back as `card.signature` on the opened card, Look it over and Sent's detail; nil while sealed
/// for the reader and when unsigned. The sender's own data: never logged, never in a share picture's file name.
public struct CardSignature: Codable, Sendable, Hashable {
    public let width: Int
    public let height: Int
    public let strokes: [[Int]]

    private enum CodingKeys: String, CodingKey {
        case width = "w"
        case height = "h"
        case strokes
    }

    public init(width: Int, height: Int, strokes: [[Int]]) {
        self.width = width
        self.height = height
        self.strokes = strokes
    }
}

/// `GET /api/mailbox/cards/waiting` — route `backend/routes/mailbox.js:2314`:
/// the Christmas card a new account joined for, or none.
public struct HolidayCardWaitingResponse: Decodable, Sendable, Hashable {
    public let card: Card?

    public struct Card: Decodable, Sendable, Hashable {
        /// Opens as a tap on it in the Mailbox does (`GET /api/mailbox/:id`).
        public let mailId: String
        /// The first word of the name on the envelope.
        public let fromFirstName: String?
        /// It can't be opened until Christmas morning.
        public let sealed: Bool

        private enum CodingKeys: String, CodingKey {
            case mailId = "mail_id"
            case fromFirstName = "from_first_name"
            case sealed
        }
    }
}

/// `GET /api/mailbox/cards/arrivals?to=` — route
/// `backend/routes/mailbox.js:1809`: when a card to one person can come, by
/// their clock rather than this phone's.
public struct HolidayCardArrivalsFor: Decodable, Sendable, Hashable {
    /// The arrivals open to them now.
    public let arrivals: [HolidayCardArrival]
    /// The same with right away (`now`) among them (`arrivals_all`, cards-next 3.3); nil from older servers and with
    /// the switch off.
    public let arrivalsAll: [HolidayCardArrival]?
    /// The day of their next 7 a.m. mail where they live (`YYYY-MM-DD`).
    public let nextRoundOn: String?

    private enum CodingKeys: String, CodingKey {
        case arrivals
        case arrivalsAll = "arrivals_all"
        case nextRoundOn = "next_round_on"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        arrivals = ((try? c.decodeIfPresent([String].self, forKey: .arrivals)) ?? [])
            .compactMap(HolidayCardArrival.init(rawValue:))
        let all = ((try? c.decodeIfPresent([String].self, forKey: .arrivalsAll)) ?? [])
            .compactMap(HolidayCardArrival.init(rawValue:))
        arrivalsAll = all.isEmpty ? nil : all
        nextRoundOn = try? c.decodeIfPresent(String.self, forKey: .nextRoundOn)
    }
}

/// One of the season's pictures: the app carries the first 17 itself
/// (`Assets.xcassets/HolidayCards/<id>`) and loads any other from the
/// website (`HolidayCardPicture`); this is its caption, the colour of its
/// paper and its height.
public struct HolidayCardDesign: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let number: Int
    public let caption: String
    /// The picture's own border colour, `#rrggbb`.
    public let paper: String
    /// The picture's height at 960 wide: its shape while it loads.
    public let height: Int?
    /// Its public page's name, and the colour of its table (`card_table`); older servers don't send them.
    public let slug: String?
    public let table: String?
    /// A Christmas with Jesus Christ picture's whole verse, in the KJV words its caption names ("For unto us a child
    /// is born…"); nil for every other picture and from older servers (`card_table`, plan 6.2).
    public let verse: String?
    /// The table it opens on, named by the server (card shelves A4): `reverence`, `santa` or `nostalgia`; nil from
    /// older servers, where `CardTableMood` goes by the number.
    public let mood: String?
    /// A museum painting's artist, date and museum in one line ("Gerard van Honthorst, 1622 · Wallraf-Richartz-Museum");
    /// shown quietly beside the card, never printed on it. Nil for every other picture.
    public var credit: String?
}

/// A collection of the season's pictures ("Christmas with Santa"): who
/// it's for, and its pictures in grid order. A picture can move between
/// collections; its number never changes.
public struct HolidayCardCollection: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    /// Who it's for: "For the friends who feel like family."
    public let line: String
    /// Its pictures' ids, in grid order.
    public let designs: [String]
    /// The card shelves' facts (card shelves A3); nil or empty from older servers. `short`: the name in a row of
    /// names ("Santa"); `slug`: its public name in a link; `pick`: the design id of its large card in "One from each
    /// collection"; `parts`: Christmas with Jesus Christ's parts in story order.
    public let short: String?
    public let slug: String?
    public let pick: String?
    public let parts: [HolidayCardCollectionPart]

    private enum CodingKeys: String, CodingKey {
        case id, name, line, designs, short, slug, pick, parts
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        line = (try? c.decodeIfPresent(String.self, forKey: .line)) ?? ""
        designs = (try? c.decodeIfPresent([String].self, forKey: .designs)) ?? []
        short = try? c.decodeIfPresent(String.self, forKey: .short)
        slug = try? c.decodeIfPresent(String.self, forKey: .slug)
        pick = try? c.decodeIfPresent(String.self, forKey: .pick)
        // A part this app can't read is left out, never the collection.
        parts = ((try? c.decodeIfPresent([CardTravelLenient<HolidayCardCollectionPart>].self, forKey: .parts)) ?? [])
            .compactMap(\.value)
    }
}

/// One part of a collection, in story order ("The first Christmas"): its name and its pictures' ids.
public struct HolidayCardCollectionPart: Decodable, Sendable, Hashable, Identifiable {
    public let name: String
    public let designs: [String]

    public var id: String {
        name
    }
}

/// A card as its sender sees it: today's card, or the answer to sending it.
public struct SentHolidayCard: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let design: String?
    /// The person's name, or the email address masked.
    public let toName: String?
    public let byEmail: Bool
    /// By link, not to an address (`by_email` is true too, for older apps).
    public let byLink: Bool
    /// It took no digital stamp (a card by link, `HolidayCardsResponse.linkFree`), so none comes back with it.
    public let noStamp: Bool
    public let arrival: HolidayCardArrival?
    /// When it goes into their mailbox (nil by email).
    public let arrivesAt: String?
    /// The day it goes into their mailbox by their clock (`YYYY-MM-DD`; nil
    /// by email).
    public let arrivesOn: String?
    /// Sealed until (Christmas morning where they live), or nil.
    public let opensAt: String?
    /// Until when it can be taken back (the carrier's pickup; nil by email).
    public let takeBackUntil: String?
    public let canTakeBack: Bool
    /// `waiting`, `delivered`, `claimed`, `expired` or `withdrawn`.
    public let status: String
    public let sentAt: String?
    /// By email, set to go at the sender's 7 a.m. or on Christmas morning: when (ISO); nil once it went, or when it
    /// goes as it's sealed.
    public let emailSendAt: String?

    private enum CodingKeys: String, CodingKey {
        case id, design, arrival, status
        case toName = "to_name"
        case byEmail = "by_email"
        case byLink = "by_link"
        case noStamp = "no_stamp"
        case arrivesAt = "arrives_at"
        case arrivesOn = "arrives_on"
        case opensAt = "opens_at"
        case takeBackUntil = "take_back_until"
        case canTakeBack = "can_take_back"
        case sentAt = "sent_at"
        case emailSendAt = "email_send_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        design = try? c.decodeIfPresent(String.self, forKey: .design)
        toName = try? c.decodeIfPresent(String.self, forKey: .toName)
        byEmail = (try? c.decodeIfPresent(Bool.self, forKey: .byEmail)) ?? false
        byLink = (try? c.decodeIfPresent(Bool.self, forKey: .byLink)) ?? false
        noStamp = (try? c.decodeIfPresent(Bool.self, forKey: .noStamp)) ?? false
        arrival = (try? c.decodeIfPresent(String.self, forKey: .arrival)).flatMap(HolidayCardArrival.init(rawValue:))
        arrivesAt = try? c.decodeIfPresent(String.self, forKey: .arrivesAt)
        arrivesOn = try? c.decodeIfPresent(String.self, forKey: .arrivesOn)
        opensAt = try? c.decodeIfPresent(String.self, forKey: .opensAt)
        takeBackUntil = try? c.decodeIfPresent(String.self, forKey: .takeBackUntil)
        canTakeBack = (try? c.decodeIfPresent(Bool.self, forKey: .canTakeBack)) ?? false
        status = (try? c.decodeIfPresent(String.self, forKey: .status)) ?? "waiting"
        sentAt = try? c.decodeIfPresent(String.self, forKey: .sentAt)
        emailSendAt = try? c.decodeIfPresent(String.self, forKey: .emailSendAt)
    }
}

/// `POST /api/mailbox/cards` body — route `backend/routes/mailbox.js:1837`:
/// the picture, the note, when it comes, and to whom (a person found by name,
/// or an email address for someone not on Pantopus).
/// One share of a card's picture, counted so the founder can see whether sharing works (`card_table`).
public struct HolidayCardSharedBody: Encodable, Sendable {
    public let design: String
    /// `instagram`, `facebook`, `email`, `link`, `save` or `more`.
    public let kind: String
    /// `story`, `post`, `link` or `video`.
    public let format: String
    public let withNote: Bool

    private enum CodingKeys: String, CodingKey {
        case design, kind, format
        case withNote = "with_note"
    }
}

/// `GET /api/mailbox/cards/share-video/:design`: where the picture's share video is (public storage), and its size.
public struct HolidayCardShareVideo: Decodable, Sendable, Hashable {
    public let url: String
    public let width: Int?
    public let height: Int?
}

public struct SendHolidayCardBody: Encodable, Sendable {
    public let design: String
    public let message: String
    public let arrival: String
    public let to: Recipient
    /// One per card draft, sent with every look and retry of it: the server
    /// answers a repeat with the card it stored, never a second one.
    public let requestId: String?
    public let useStamp: Bool?
    /// Signed beside FROM (plan 8.2); left out when they keep their typed name.
    public let signature: CardSignature?
    /// The card's own photo and voice greeting (file ids from `POST /cards/media`) and the photo's description; a
    /// send with either must carry `request_id`.
    public let photo: String?
    public let photoAlt: String?
    public let voice: String?
    /// The photo's moving part when it goes as a Live Photo; left out for a still.
    public let photoLive: String?
    /// "Let it travel" left on (travelling card plan Part 2): true starts a journey; left out for an ordinary card.
    public var travel: Bool?
    /// A photo card's frame and line (cards-next 4.2); left out for every other card.
    public var front: CardFront?

    private enum CodingKeys: String, CodingKey {
        case design, message, arrival, to, signature, photo, voice, travel, front
        case requestId = "request_id"
        case useStamp = "use_stamp"
        case photoAlt = "photo_alt"
        case photoLive = "photo_live"
    }

    public enum Recipient: Encodable, Sendable {
        case person(userId: String)
        case email(String)
        /// One link, one person: the first to open it keeps the card (`card_table`).
        case link
        /// By link with a name on its envelope ("Mom"; cards-next 3.2, only while `improved`).
        case namedLink(String)

        private enum CodingKeys: String, CodingKey {
            case userId = "user_id"
            case email
            case link
            case name
        }

        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            switch self {
            case let .person(userId): try c.encode(userId, forKey: .userId)
            case let .email(address): try c.encode(address, forKey: .email)
            case .link: try c.encode(true, forKey: .link)
            case let .namedLink(name):
                try c.encode(true, forKey: .link)
                try c.encode(name, forKey: .name)
            }
        }
    }

    public init(
        design: String,
        message: String,
        arrival: HolidayCardArrival,
        to: Recipient,
        requestId: String? = nil,
        useStamp: Bool? = nil,
        signature: CardSignature? = nil,
        media: HolidayCardMediaPick = .none
    ) {
        self.design = design
        self.message = message
        self.arrival = arrival.rawValue
        self.to = to
        self.requestId = requestId
        self.useStamp = useStamp
        self.signature = signature
        photo = media.photo
        photoAlt = media.photo == nil ? nil : media.photoAlt
        voice = media.voice
        photoLive = media.photo == nil ? nil : media.photoLive
    }
}

/// `POST /api/mailbox/cards/batch` (and its look) body: one card to a list
/// of people and addresses (digital stamps on), each its own card under its
/// own request ID, kept for every look and retry of the list. One choice of
/// arrival: an address reads the morning mail as right away and Christmas
/// morning as sealed until Christmas.
public struct SendHolidayCardListBody: Encodable, Sendable {
    public let design: String
    public let message: String
    public let arrival: String
    public let useStamp = true
    public let recipients: [Recipient]
    /// One signature for the whole list, as one note (plan 8.2).
    public let signature: CardSignature?
    /// The photo, its description, its Live Photo clip and the voice greeting every card on the list carries (cards-next
    /// Wave 2, only while `improved`); nil (left out) otherwise.
    public let photo: String?
    public let photoAlt: String?
    public let voice: String?
    public let photoLive: String?
    /// True when the app words every choice by email (`arrivals.email_all`): each address keeps the list's choice,
    /// its email going at the sender's 7 a.m. or on Christmas morning. Nil (left out) keeps the older mapping.
    public let emailsKeepArrival: Bool?
    /// "Let it travel" left on: each card of the list starts a journey of its own; left out otherwise.
    public var travel: Bool?
    /// A photo card's frame and line (cards-next 4.2), the same on every card of the list.
    public var front: CardFront?

    public struct Recipient: Encodable, Sendable {
        public let to: SendHolidayCardBody.Recipient
        public let requestId: String

        private enum CodingKeys: String, CodingKey {
            case to
            case requestId = "request_id"
        }
    }

    private enum CodingKeys: String, CodingKey {
        case design, message, arrival, recipients, signature, photo, voice, travel, front
        case useStamp = "use_stamp"
        case photoAlt = "photo_alt"
        case photoLive = "photo_live"
        case emailsKeepArrival = "emails_keep_arrival"
    }

    public init(
        design: String,
        message: String,
        arrival: HolidayCardArrival,
        recipients: [Recipient],
        signature: CardSignature? = nil,
        media: HolidayCardMediaPick = .none,
        emailsKeepArrival: Bool? = nil
    ) {
        self.design = design
        self.message = message
        self.arrival = arrival.rawValue
        self.recipients = recipients
        self.signature = signature
        photo = media.photo
        photoAlt = media.photo == nil ? nil : media.photoAlt
        voice = media.voice
        photoLive = media.photo == nil ? nil : media.photoLive
        self.emailsKeepArrival = emailsKeepArrival
    }
}

/// One card on a list's look: ready to go (and when it comes), sent by an
/// earlier try of the list, or refused (and why, in the server's words).
public struct HolidayCardListLine: Decodable, Sendable, Hashable {
    public let requestId: String
    /// `ready`, `already_sent` or `refused`.
    public let status: String
    public let toName: String?
    public let byEmail: Bool
    public let arrival: HolidayCardArrival?
    /// The day it goes into their mailbox by their clock (`YYYY-MM-DD`).
    public let arrivesOn: String?
    /// By email, when its email goes (ISO) if not right away.
    public let emailSendAt: String?
    public let card: SentHolidayCard?
    public let error: String?
    public let code: String?

    private enum CodingKeys: String, CodingKey {
        case status, arrival, card, error, code
        case requestId = "request_id"
        case toName = "to_name"
        case byEmail = "by_email"
        case arrivesOn = "arrives_on"
        case emailSendAt = "email_send_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        requestId = try c.decode(String.self, forKey: .requestId)
        status = try c.decode(String.self, forKey: .status)
        toName = try? c.decodeIfPresent(String.self, forKey: .toName)
        byEmail = (try? c.decodeIfPresent(Bool.self, forKey: .byEmail)) ?? false
        arrival = (try? c.decodeIfPresent(String.self, forKey: .arrival)).flatMap(HolidayCardArrival.init(rawValue:))
        arrivesOn = try? c.decodeIfPresent(String.self, forKey: .arrivesOn)
        emailSendAt = try? c.decodeIfPresent(String.self, forKey: .emailSendAt)
        card = try? c.decodeIfPresent(SentHolidayCard.self, forKey: .card)
        error = try? c.decodeIfPresent(String.self, forKey: .error)
        code = try? c.decodeIfPresent(String.self, forKey: .code)
    }
}

/// `POST /api/mailbox/cards/batch/preview` → 200: the first card that can go
/// as its person will see it (the fields of `HolidayCardPreview`; none when
/// nobody can get it), every card's line, the stamps left and the stamps the
/// ready cards take.
public struct HolidayCardListPreview: Decodable, Sendable, Hashable {
    public let look: HolidayCardPreview?
    public let recipients: [HolidayCardListLine]
    public let stamps: HolidayCardStamps?
    public let needed: Int

    private enum CodingKeys: String, CodingKey {
        case recipients, stamps, needed
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        look = try? HolidayCardPreview(from: decoder)
        recipients = try c.decode([HolidayCardListLine].self, forKey: .recipients)
        stamps = try? c.decodeIfPresent(HolidayCardStamps.self, forKey: .stamps)
        needed = (try? c.decodeIfPresent(Int.self, forKey: .needed)) ?? 0
    }
}

/// One card in a list's answer: sent now, sent by an earlier try, or not sent
/// and why. A card that didn't go used no stamp.
public struct HolidayCardListResult: Decodable, Sendable, Hashable {
    public let requestId: String
    /// `sent`, `already_sent` or `not_sent`.
    public let status: String
    public let card: SentHolidayCard?
    public let error: String?
    public let code: String?

    private enum CodingKeys: String, CodingKey {
        case status, card, error, code
        case requestId = "request_id"
    }
}

/// `POST /api/mailbox/cards/batch` → 200 (402 `STAMPS_REQUIRED` with
/// `needed` and `available` when the cards need more stamps than are left;
/// nothing is sent then).
public struct SendHolidayCardListResponse: Decodable, Sendable, Hashable {
    public let results: [HolidayCardListResult]
}

/// `POST /api/mailbox/cards` → 201.
public struct SendHolidayCardResponse: Decodable, Sendable, Hashable {
    public let card: SentHolidayCard
    /// The link to send, for a card by link.
    public let link: String?
}

/// `GET /api/mailbox/cards/:id/link`: the link again while it waits.
public struct HolidayCardLinkResponse: Decodable, Sendable, Hashable {
    public let link: String
}

/// `POST /api/mailbox/cards/:id/take-back` → 200.
public struct TakeBackHolidayCardResponse: Decodable, Sendable, Hashable {
    public let takenBack: Bool

    private enum CodingKeys: String, CodingKey {
        case takenBack = "taken_back"
    }
}

/// `POST /api/mailbox/cards/:id/email-again` → 200.
public struct EmailAgainHolidayCardResponse: Decodable, Sendable, Hashable {
    public let emailed: Bool
}

/// `POST /api/mailbox/cards/preview` → 200: what the other person will see,
/// before anything is stored or sent. The card as their Mailbox will show
/// it, when it comes and opens by their clock, and for an email address the
/// email they get and the page its link opens. Never their time zone,
/// address or ids.
public struct HolidayCardPreview: Decodable, Sendable, Hashable {
    /// The card as a Mailbox row (`id` "preview"): the name it will really
    /// carry, the postmark by their clock, the note and the card.
    public let piece: DrawerItemsResponse.DrawerMail
    /// The day it goes into their mailbox by their clock (`YYYY-MM-DD`; nil by email).
    public let arrivesOn: String?
    /// The day a sealed card opens (`YYYY-MM-DD`), or nil.
    public let opensOn: String?
    /// Days from its arrival to the morning a sealed card opens, or nil.
    public let sealedDays: Int?
    /// Until when it could be taken back (the carrier's pickup; nil by email).
    public let takeBackUntil: String?
    /// The email an address gets; nil for a person on Pantopus.
    public let email: Email?
    /// When that email goes (ISO), set for the sender's 7 a.m. or Christmas morning; nil when it goes right away.
    public let emailSendAt: String?
    /// The page the email's link opens; nil for a person on Pantopus.
    public let linkPage: LinkPage?

    /// The email's words and picture, from the strings the real email uses.
    public struct Email: Decodable, Sendable, Hashable {
        /// The picture at the top of the email (launch key `card_table` on the server): the card's front lying on its
        /// open envelope, or the sealed envelope for a card sealed until Christmas. Nil from a server without it.
        public let picture: URL?
        public let subject: String
        public let heading: String
        public let lines: [String]
        public let button: String
        public let footnote: String
        /// The email's footer lines.
        public let footer: [String]

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            picture = (try? c.decodeIfPresent(String.self, forKey: .picture)).flatMap { $0 }.flatMap(URL.init(string:))
            subject = try c.decode(String.self, forKey: .subject)
            heading = try c.decode(String.self, forKey: .heading)
            lines = (try? c.decodeIfPresent([String].self, forKey: .lines)) ?? []
            button = try c.decode(String.self, forKey: .button)
            footnote = (try? c.decodeIfPresent(String.self, forKey: .footnote)) ?? ""
            let footer = (try? c.decodeIfPresent([String].self, forKey: .footer)) ?? []
            self.footer = footer.isEmpty
                ? ["Pantopus — Your household, organized.", "If you don’t know the sender, you can safely ignore this email."]
                : footer
        }

        private enum CodingKeys: String, CodingKey {
            case picture, subject, heading, lines, button, footnote, footer
        }
    }

    /// What the link's page says: who it's from, sealed or not, and the
    /// address it was sent to, masked ("d***@example.com").
    public struct LinkPage: Decodable, Sendable, Hashable {
        public let senderName: String
        public let senderVerified: Bool
        public let sealed: Bool
        public let sentTo: String
        public let sentOn: String?
        /// They can open and read it before joining (`guest_open`, sent only while the card round's switch is on).
        public let guestOpen: Bool

        private enum CodingKeys: String, CodingKey {
            case sealed
            case guestOpen = "guest_open"
            case senderName = "sender_name"
            case senderVerified = "sender_verified"
            case sentTo = "sent_to"
            case sentOn = "sent_on"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            senderName = try c.decode(String.self, forKey: .senderName)
            senderVerified = (try? c.decodeIfPresent(Bool.self, forKey: .senderVerified)) ?? false
            sealed = (try? c.decodeIfPresent(Bool.self, forKey: .sealed)) ?? false
            sentTo = try c.decode(String.self, forKey: .sentTo)
            sentOn = try? c.decodeIfPresent(String.self, forKey: .sentOn)
            guestOpen = (try? c.decodeIfPresent(Bool.self, forKey: .guestOpen)) == true
        }
    }

    private enum CodingKeys: String, CodingKey {
        case piece, email
        case arrivesOn = "arrives_on"
        case opensOn = "opens_on"
        case sealedDays = "sealed_days"
        case takeBackUntil = "take_back_until"
        case linkPage = "link_page"
        case emailSendAt = "email_send_at"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        piece = try Self.piece(in: c)
        arrivesOn = try? c.decodeIfPresent(String.self, forKey: .arrivesOn)
        opensOn = try? c.decodeIfPresent(String.self, forKey: .opensOn)
        sealedDays = try? c.decodeIfPresent(Int.self, forKey: .sealedDays)
        takeBackUntil = try? c.decodeIfPresent(String.self, forKey: .takeBackUntil)
        email = try? c.decodeIfPresent(Email.self, forKey: .email)
        emailSendAt = try? c.decodeIfPresent(String.self, forKey: .emailSendAt)
        linkPage = try? c.decodeIfPresent(LinkPage.self, forKey: .linkPage)
    }

    /// The piece read as any Mailbox row is. One without the stored `type`
    /// reads as the letter a card is.
    private static func piece(in c: KeyedDecodingContainer<CodingKeys>) throws -> DrawerItemsResponse.DrawerMail {
        if let row = try? c.decode(DrawerItemsResponse.DrawerMail.self, forKey: .piece) { return row }
        guard case var .object(fields) = try c.decode(JSONValue.self, forKey: .piece) else {
            throw DecodingError.dataCorruptedError(forKey: .piece, in: c, debugDescription: "The preview's piece isn't an object.")
        }
        if fields["type"]?.stringValue == nil { fields["type"] = .string("letter") }
        let data = try JSONEncoder().encode(JSONValue.object(fields))
        return try JSONDecoder().decode(DrawerItemsResponse.DrawerMail.self, from: data)
    }
}

/// The card a piece of mail carries (`card` on every piece; nil for anything
/// else): its picture, caption, paper and year, and whether it's still sealed
/// until Christmas morning (its note stays on the server until then).
public struct MailCard: Decodable, Sendable, Hashable {
    public let design: String
    public let number: Int?
    public let caption: String?
    public let paper: String?
    /// The picture's height at 960 wide: its shape while it loads (nil for
    /// a picture the server doesn't know).
    public let height: Int?
    public let holiday: String?
    public let year: Int
    public let arrival: String?
    public let sealedUntil: String?
    public let sealed: Bool
    /// Its public page's name, and the colour of its table (`card_table`).
    public let slug: String?
    public let table: String?
    /// A Christmas with Jesus Christ picture's whole verse ("Read the verse", plan 6.2); none while it's sealed, nor
    /// from older servers.
    public let verse: String?
    /// The sender's signature beside FROM (plan 8.2); nil while sealed, unsigned, and from older servers.
    public let signature: CardSignature?
    /// The card's own photo and voice greeting (`holiday_card_memories`); nil while sealed, without them, and from
    /// older servers.
    public let photo: CardPhoto?
    public let voice: CardVoice?
    /// A card that travels (server switch `card_travel`, travelling card plan): its postmarks, miles and places for its
    /// reader; nil for every other card, the switch off, and older servers.
    public let travel: CardTravel?
    /// The table it opens on, named by the server (card shelves A4); nil from older servers.
    public let mood: String?
    /// The reader joined Pantopus for this card (cards-next 4.1, `joined_for`): while it's on screen no guidance card
    /// and no daily briefings notice show. False from older servers and with the switch off.
    public let joinedFor: Bool
    /// A photo card's frame and line (cards-next 4.2): `photo` is drawn in this frame as the card's front. Nil for every
    /// other card, while sealed, and with the switch off.
    public let front: CardFront?
    /// A thank-you card's or year-round photo card's own words and envelope (its `kind`); nil for a Christmas card.
    public let thankYou: CardThankYou?
    /// What the read says to print under the picture and in the back's footer, verbatim, whatever the card's kind;
    /// nil prints "CHRISTMAS, {year}" as before.
    public let strip: String?
    /// "Send a thank-you card" on an opened Christmas card someone received (Wave 5); nil otherwise.
    public let sendThankYou: CardSendThankYou?
    /// A museum painting's credit line (`HolidayCardDesign.credit`), for the card's info; nil for every other card.
    public let credit: String?
    /// A photo card's front as its row and the mantel draw it (`front_thumb`, the card round's switch on); nil for every
    /// other card, while sealed, and with the switch off.
    public let frontThumb: CardFrontThumb?

    /// What the card's front says, in words: a photo card's own caption (none if it has none), else the design's.
    public var ownCaption: String? {
        guard let frontThumb else { return caption }
        let own = frontThumb.caption?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return own.isEmpty ? nil : own
    }

    private enum CodingKeys: String, CodingKey {
        case design, number, caption, paper, height, holiday, year, arrival, sealed, slug, table, verse, signature
        case photo, voice, travel, mood, front, credit
        case frontThumb = "front_thumb"
        case sendThankYou = "send_thank_you"
        case sealedUntil = "sealed_until"
        case joinedFor = "joined_for"
    }

    /// The card a reply answers (experience plan Part 3), drawn with that card's picture in the reply's row.
    init(reply: CardReplyCard) {
        design = reply.design
        number = reply.number
        caption = reply.caption
        paper = reply.paper
        height = reply.height
        holiday = "christmas"
        year = reply.year
        arrival = nil
        sealedUntil = nil
        sealed = false
        slug = reply.slug
        table = reply.table
        verse = nil
        signature = reply.signature
        photo = nil
        voice = nil
        travel = nil
        mood = reply.mood
        joinedFor = false
        front = nil
        thankYou = reply.thankYou
        strip = reply.thankYou?.strip
        sendThankYou = nil
        credit = nil
        frontThumb = nil
    }

    /// A card not sent yet, as its envelope is drawn while it's being sealed (a thank-you card's on the cream one).
    /// `frontThumb`: a photo card's own front in its sender's Sent row (the round on).
    init(design: HolidayCardDesign, year: Int, sealed: Bool, thankYou: CardThankYou? = nil, frontThumb: CardFrontThumb? = nil) {
        self.design = design.id
        number = design.number
        caption = design.caption
        paper = design.paper
        height = design.height
        holiday = "christmas"
        self.year = year
        arrival = nil
        sealedUntil = nil
        self.sealed = sealed
        slug = design.slug
        table = design.table
        verse = sealed ? nil : design.verse
        signature = nil
        photo = nil
        voice = nil
        travel = nil
        mood = design.mood
        joinedFor = false
        front = nil
        self.thankYou = thankYou
        strip = thankYou?.strip
        sendThankYou = nil
        credit = design.credit
        self.frontThumb = frontThumb
    }

    private init(copying card: MailCard, sealed: Bool) {
        design = card.design
        number = card.number
        caption = card.caption
        paper = card.paper
        height = card.height
        holiday = card.holiday
        year = card.year
        arrival = card.arrival
        sealedUntil = card.sealedUntil
        self.sealed = sealed
        slug = card.slug
        table = card.table
        verse = card.verse
        signature = card.signature
        photo = card.photo
        voice = card.voice
        travel = card.travel
        mood = card.mood
        joinedFor = card.joinedFor
        front = card.front
        thankYou = card.thankYou
        strip = card.strip
        sendThankYou = card.sendThankYou
        credit = card.credit
        frontThumb = card.frontThumb
    }

    /// The same card on the morning its seal lifts.
    func unsealed() -> MailCard {
        MailCard(copying: self, sealed: false)
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        design = try c.decode(String.self, forKey: .design)
        number = try? c.decodeIfPresent(Int.self, forKey: .number)
        caption = try? c.decodeIfPresent(String.self, forKey: .caption)
        paper = try? c.decodeIfPresent(String.self, forKey: .paper)
        height = try? c.decodeIfPresent(Int.self, forKey: .height)
        holiday = try? c.decodeIfPresent(String.self, forKey: .holiday)
        year = (try? c.decodeIfPresent(Int.self, forKey: .year)) ?? 2026
        arrival = try? c.decodeIfPresent(String.self, forKey: .arrival)
        sealedUntil = try? c.decodeIfPresent(String.self, forKey: .sealedUntil)
        sealed = (try? c.decodeIfPresent(Bool.self, forKey: .sealed)) ?? false
        slug = try? c.decodeIfPresent(String.self, forKey: .slug)
        table = try? c.decodeIfPresent(String.self, forKey: .table)
        verse = try? c.decodeIfPresent(String.self, forKey: .verse)
        signature = try? c.decodeIfPresent(CardSignature.self, forKey: .signature)
        photo = sealed ? nil : try? c.decodeIfPresent(CardPhoto.self, forKey: .photo)
        voice = sealed ? nil : try? c.decodeIfPresent(CardVoice.self, forKey: .voice)
        travel = try? c.decodeIfPresent(CardTravel.self, forKey: .travel)
        mood = try? c.decodeIfPresent(String.self, forKey: .mood)
        joinedFor = (try? c.decodeIfPresent(Bool.self, forKey: .joinedFor)) == true
        front = sealed ? nil : try? c.decodeIfPresent(CardFront.self, forKey: .front)
        thankYou = CardThankYou.read(decoder)
        strip = CardThankYou.strip(decoder)
        sendThankYou = try? c.decodeIfPresent(CardSendThankYou.self, forKey: .sendThankYou)
        credit = try? c.decodeIfPresent(String.self, forKey: .credit)
        frontThumb = sealed ? nil : try? c.decodeIfPresent(CardFrontThumb.self, forKey: .frontThumb)
    }
}

// MARK: - "Help me write it"

/// One note "Help me write it" offers: a way of saying it (`heartfelt`, `light` or `brief`) and the words, within the
/// card's letter limit.
public struct HolidayCardNoteIdea: Decodable, Sendable, Hashable, Identifiable {
    public let tone: String
    public let text: String

    public var id: String {
        tone
    }
}

/// The answer of `POST /api/ai/draft/card-note`: up to three notes to pick from.
public struct HolidayCardNoteIdeasResponse: Decodable, Sendable, Hashable {
    public let notes: [HolidayCardNoteIdea]
}

/// The body of `POST /api/ai/draft/card-note`.
public struct HolidayCardNoteHelpBody: Encodable, Sendable {
    /// The picture they picked.
    public let design: String
    /// The first names the card is to, as the screen shows them (none for an address or a link).
    public let to: [String]
    /// How many people the card goes to: from two on, the note names no one.
    public let count: Int
    /// "Anything to mention?"
    public let hint: String?
    /// What's on the card so far.
    public let note: String?
    /// The notes already shown ("Try again"), so the next ones differ.
    public let passedOver: [String]?

    public init(design: String, to: [String], count: Int, hint: String?, note: String?, passedOver: [String]?) {
        self.design = design
        self.to = to
        self.count = count
        self.hint = hint
        self.note = note
        self.passedOver = passedOver
    }

    private enum CodingKeys: String, CodingKey {
        case design, to, count, hint, note
        case passedOver = "passed_over"
    }
}
