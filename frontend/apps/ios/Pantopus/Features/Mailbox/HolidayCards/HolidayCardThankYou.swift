//
//  HolidayCardThankYou.swift
//  Pantopus
//
//  Thank-you cards (cards-next Wave 5, only while `improved`): their shelf comes last on Pick a card, or alone once
//  `thank_you.only`; a card of theirs goes with the server's words (`name`, `strip`) on the cream envelope, never sealed,
//  never travelling, with no share video and no place on the mantel. Every date and word comes from the server's read.
//

import Foundation

extension HolidayCardFlowViewModel {
    /// The server takes thank-you cards now.
    var thankYouSpec: HolidayCardThankYouSpec? {
        improved ? cards?.thankYou : nil
    }

    /// This card is a thank-you card.
    var isThankYou: Bool {
        thankYouSpec?.holds(designId) == true
    }

    /// What it is called in the flow's words: "thank-you card", the year-round "photo card", else "Christmas card".
    var cardName: String {
        if isEverydayPhotoCard, let name = everydayPhotoSpec?.name { return name }
        return isThankYou ? thankYouSpec?.name ?? "thank-you card" : "Christmas card"
    }

    /// A thank-you card's or the year-round photo card's own fields for the table and its fronts; nil for a Christmas
    /// card.
    var cardThankYou: CardThankYou? {
        if isEverydayPhotoCard, let spec = everydayPhotoSpec {
            return CardThankYou(name: spec.name, strip: spec.strip, envelope: spec.envelope, kind: "photo")
        }
        guard isThankYou, let spec = thankYouSpec else { return nil }
        return CardThankYou(name: spec.name, strip: spec.strip, envelope: spec.envelope)
    }

    /// What the card being made prints under its picture, as the server says it will (verbatim); nil for a Christmas
    /// card: "CHRISTMAS, {year}".
    var cardStrip: String? {
        cardThankYou?.strip
    }

    /// A thank-you card's or the year-round photo card's choices of when it comes: the server's, never sealed (they
    /// keep the order of `christmas`).
    func thankYouArrivals(_ christmas: [HolidayCardArrival]) -> [HolidayCardArrival] {
        guard let recipient else { return christmas }
        let allowed: [HolidayCardArrival]
        if isEverydayPhotoCard, let spec = everydayPhotoSpec {
            allowed = recipient.isLink ? spec.linkArrivals : recipient.isEmail ? spec.emailArrivals : spec.personArrivals
        } else if isThankYou, let spec = thankYouSpec {
            allowed = recipient.isLink ? spec.linkArrivals : recipient.isEmail ? spec.emailArrivals : spec.personArrivals
        } else {
            return christmas
        }
        let kept = christmas.filter(allowed.contains)
        return kept.isEmpty ? allowed : kept
    }
}

extension CardThankYou {
    /// "THANK-YOU CARD" on its envelope.
    var envelopeLabel: String {
        name.uppercased()
    }

    /// "A thank-you card", with its article.
    var withArticle: String {
        HolidayCardWords.withArticle(name)
    }
}

extension HolidayCardWords {
    /// A card back's last line: "PANTOPUS POST · CHRISTMAS 2026", or a thank-you card's strip without its comma
    /// ("PANTOPUS POST · THANK YOU 2026"), as the web's and Android's backs print it.
    static func backFoot(strip: String?, year: Int) -> String {
        guard let strip, !strip.isEmpty else { return "PANTOPUS POST · CHRISTMAS \(String(year))" }
        let footer = strip.replacingOccurrences(of: #",\s*"#, with: " ", options: .regularExpression)
        return "PANTOPUS POST · \(footer)"
    }

    /// "a thank-you card", "an …" before a vowel.
    static func withArticle(_ name: String) -> String {
        let first = name.lowercased().first.map(String.init) ?? ""
        return ("aeiou".contains(first) ? "An " : "A ") + name
    }
}

extension HolidayCardWords {
    /// What a card is called with a capital: "Christmas card", or the name a card of another kind carries
    /// ("Thank-you card", "Photo card").
    static func kindName(_ thankYou: CardThankYou?) -> String {
        guard let name = thankYou?.name, let first = name.first else { return "Christmas card" }
        return first.uppercased() + name.dropFirst()
    }

    /// "A Christmas card", or "A thank-you card".
    static func kindWithArticle(_ thankYou: CardThankYou?) -> String {
        thankYou?.withArticle ?? "A Christmas card"
    }
}

extension HolidayCardsResponse {
    /// Only thank-you cards can be sent now (Wave 5, `thank_you.only`).
    var onlyThankYou: HolidayCardThankYouSpec? {
        thankYou?.only == true ? thankYou : nil
    }

    /// The year-round photo card (G5.3), while the server offers it and Christmas cards are closed (`only`, or its own
    /// `open` false): then it is the photo card to make, in place of the Christmas one. While a Christmas season is
    /// open the Christmas photo card stays, as before.
    var everydayPhoto: HolidayCardEverydayPhotoSpec? {
        guard let spec = photoCardEveryday, spec.only || !christmasOpen else { return nil }
        return spec
    }

    /// Christmas cards are closed while something else can be sent: a thank-you read says so, or the year-round photo
    /// card's does.
    var christmasClosed: Bool {
        onlyThankYou != nil || photoCardEveryday?.only == true
    }

    /// Only the year-round photo card can be sent now (no thank-you cards with it): the way in leads straight to its
    /// studio.
    var onlyEverydayPhoto: HolidayCardEverydayPhotoSpec? {
        thankYou == nil && christmasClosed ? everydayPhoto : nil
    }

    /// This picture can be sent now: once Christmas cards are closed, a thank-you design alone (`designs` still
    /// names the Christmas ones, for drawing cards already sent). The photo cards are never among them.
    func sendsNow(_ designId: String) -> Bool {
        if christmasClosed { return thankYou?.holds(designId) == true }
        return designs.contains { $0.id == designId }
    }

    /// The way in: "Send a Christmas card", or the server's `entry` once only thank-you cards are open (they keep the
    /// entry while the year-round photo card is offered beside them), or only the year-round photo card is.
    var entryTitle: String {
        onlyThankYou?.entry ?? onlyEverydayPhoto?.entry ?? "Send a Christmas card"
    }

    /// What the cards open now are called together, once Christmas cards are closed: "thank-you cards", "photo cards".
    var onlyPlural: String? {
        onlyThankYou?.plural ?? onlyEverydayPhoto?.plural
    }
}

/// "Send a thank-you card" on an opened Christmas card (Wave 5, `send_thank_you`): the send flow opens with its sender
/// chosen and the thank-you shelf's first card picked. Kept for the flow to take as it loads, and only by a flow that
/// opens for that person within moments of the tap: one that never opened leaves nothing behind for the next.
@MainActor
enum HolidayCardThankYouIntent {
    private static var pending: (userId: String, at: Date)?
    /// The table closes and the Mail tab opens the flow well within this.
    private static let takenWithin: TimeInterval = 30

    /// The table's quiet action for it, in place of "Send {first name} a card".
    static func item(_ thanks: CardSendThankYou, send: @escaping @MainActor () -> Void) -> CardTableMenuItem {
        CardTableMenuItem(title: thanks.label, identifier: "cardTableSendThankYou", short: "Thank-you card") {
            pending = (thanks.userId, Date())
            send()
        }
    }

    /// Whether the flow opening now, for `userId`, came from it; asked once by every flow that opens, which clears it.
    static func take(for userId: String?) -> Bool {
        defer { pending = nil }
        guard let pending, let userId, pending.userId == userId else { return false }
        return Date().timeIntervalSince(pending.at) < takenWithin
    }
}

extension HolidayCardsResponse {
    /// What a design prints under its picture when it is a thank-you design (Wave 5); nil for every other design.
    func thankYouStrip(for designId: String) -> String? {
        thankYou?.holds(designId) == true ? thankYou?.strip : nil
    }
}

/// The stamp books' and the Stamps screen's words while a thank-you card can be sent (the founder's words of
/// 2026-11-28 evening, `CONTRACT-wave5.md`): only while the read says `improved` and carries `thank_you`; nil keeps
/// every word as it was. Every date comes from the read.
struct StampSeasonWords: Equatable {
    let title: String
    let lede: String
    let finePrint: String
    /// The Stamps screen's book.
    let series: String
    /// "Cards until Jan 15"; nil when the thank-you cards have no last day (the year-round collection).
    let validity: String?

    init?(_ cards: HolidayCardsResponse?) {
        guard let cards, cards.improved, let thanks = cards.thankYou else { return nil }
        let rest = "unused stamps stay in your account. Receiving cards and replying are always free."
        let thanksDay = thanks.closesOn.map { HolidayCardWords.monthDay($0) }.flatMap { $0.isEmpty ? nil : $0 }
        title = "Stamp books"
        series = "Stamps"
        if thanks.only {
            lede = "One stamp sends one card to one person."
            finePrint = thanksDay.map { "Digital delivery only. Thank-you cards can be sent until \($0); \(rest)" }
                ?? "Digital delivery only. Unused stamps stay in your account. Receiving cards and replying are always free."
            validity = thanks.closesOn.map { "Cards until \(HolidayCardWords.shortMonthDay($0))" }
        } else {
            // December 26 to 31: both kinds can be sent.
            let christmasDay = MailPieceModel.firstText(HolidayCardWords.monthDay(cards.closesOn)) ?? "December 31"
            lede = "Send a little Christmas joy to everyone on your list. One stamp sends one card to one person."
            finePrint = thanksDay.map {
                "Digital delivery only. Christmas cards can be sent until \(christmasDay) and thank-you cards until \($0); \(rest)"
            } ?? "Digital delivery only. Christmas cards can be sent until \(christmasDay); \(rest)"
            validity = (thanks.closesOn ?? cards.closesOn).map { "Cards until \(HolidayCardWords.shortMonthDay($0))" }
        }
    }
}
