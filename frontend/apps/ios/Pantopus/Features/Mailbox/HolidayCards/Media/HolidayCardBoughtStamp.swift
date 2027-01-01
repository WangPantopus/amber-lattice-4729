//
//  HolidayCardBoughtStamp.swift
//  Pantopus
//
//  A card's own photo or voice greeting goes only on a card sent with a bought stamp (founder, 2026-11-11; contract
//  `wave4-contract-notes` "Bought stamp only", server #3919). The server says what to do in `GET /api/mailbox/cards`
//  `media.bought_stamp.state`; with none left, "Add a photo" and "Record a greeting" open the stamp books, and a look
//  or seal the server refuses (402 `CARD_MEDIA_NEEDS_STAMP`) opens them too, keeping the card as it is.
//
//  A card by link takes no stamp, with a photo on it too (founder, 2026-12-23, "Yes, links free"; `link_free`). A voice
//  greeting on it does, by the rules above.
//

import Foundation

extension HolidayCardFlowViewModel {
    /// The stamp books, saying a photo or greeting goes only with a bought stamp.
    func openStampsForMedia() {
        stampsForMedia = true
        showsStampBooks = true
    }

    /// This card goes by link with no greeting on it, so it takes no stamp whatever is left.
    var goesFree: Bool {
        cards?.linkFree == true && recipient?.isLink == true && attachments.voice == nil && !attachments.recorder.recording
    }

    /// The stamps left, and "Buy stamps", don't stand over a card that takes none: once it goes by link, and while the
    /// link's envelope is being named.
    var hidesStamps: Bool {
        goesFree || (cards?.linkFree == true && step == .to && byLink)
    }

    /// A photo needs no stamp here: the card goes by link, or it isn't known yet who it's for. One we deliver with a
    /// photo on it says what it needs before it's sent.
    var photoGoesFree: Bool {
        cards?.linkFree == true && (recipient == nil || recipient?.isLink == true)
    }

    /// "Add a photo" shows.
    var takesPhoto: Bool {
        cards?.takesPhoto == true || (photoGoesFree && cards?.photoUsable == true)
    }

    /// What is free by link, under the photo and greeting: said for a link, and, when no free or bought stamp covers a
    /// photo, before it's known who the card is for. Nil: the lines from before.
    var linkMediaLine: String? {
        guard cards?.linkFree == true else { return nil }
        let needsBought = cards?.mediaStamp == .buy || mediaNeedsAnyStamp
        if recipient?.isLink == true {
            return "On a card by link your photo is free. A voice greeting \(needsBought ? "needs a bought stamp" : "takes a stamp")."
        }
        guard recipient == nil, needsBought else { return nil }
        return "By link, your photo is free. If we deliver the card, a photo or voice greeting needs a bought stamp."
    }

    /// The card carries a photo or greeting, so it spends a bought stamp (with `improved`, once the free ones are used).
    var carriesMedia: Bool {
        !mediaPick.isEmpty
    }

    /// The card's photo or greeting spends a bought stamp: always with the switch off; with it on (cards-next Wave 2)
    /// only once the server asks for one again (`media.bought_stamp` is left out while free photo cards are left).
    var mediaSpendsBoughtStamp: Bool {
        carriesMedia && !goesFree && (!improved || cards?.media?.boughtStamp != nil)
    }

    /// Of `count` cards on a list, those whose photo or greeting spends a bought stamp: with the switch on, the ones past
    /// the free photo cards left (free ones first, as the server counts them); 0 for cards without one.
    func mediaBoughtCards(_ count: Int) -> Int {
        guard carriesMedia else { return 0 }
        guard improved else { return count }
        return max(0, count - (cards?.media?.freeAllowance?.remaining ?? 0))
    }

    /// The card's photo or greeting needs a bought stamp and none is left: Look it over and the seal open the stamp
    /// books instead.
    var mediaNeedsBoughtStamp: Bool {
        mediaSpendsBoughtStamp && boughtStampsLeft == 0
    }

    /// Bought stamps left, from the stamp books' balance; nil before it's read.
    var boughtStampsLeft: Int? {
        stamps.balance.map { max(0, $0.paidRemaining) }
    }

    /// Stamps of any kind left (free and bought), from the stamp books' balance or the cards' read.
    private var stampsLeft: Int {
        stamps.balance?.available ?? cards?.stamps?.available ?? 0
    }

    /// With `improved`, free photo cards left but no stamp of any kind (fix 4): a card can't go without one, so the
    /// row says what it said before the free cards, and its buttons open the stamp books.
    var mediaNeedsAnyStamp: Bool {
        guard improved, cards?.postageEnabled == true, let free = cards?.media?.freeAllowance, free.remaining > 0 else {
            return false
        }
        return stampsLeft == 0
    }

    /// The line under "Add a photo" and "Record a greeting" when they open the stamp books.
    var mediaNeedsStampLine: String {
        if let linkMediaLine { return linkMediaLine }
        if improved, let free = cards?.media?.freeAllowance, free.limit > 0, free.remaining == 0 {
            return "You’ve used your \(free.limit) free photo or voice cards. Adding more uses a bought stamp."
        }
        return HolidayCardMediaRow.needsStampLine
    }

    /// With `improved` (cards-next Wave 2): one quiet line under the buttons while free photo cards are left, the
    /// sender has no bought stamp, and has at least one stamp of any kind (fix 4); nil otherwise.
    var freeMediaHint: String? {
        if let linkMediaLine { return linkMediaLine }
        guard improved, cards?.postageEnabled == true, let free = cards?.media?.freeAllowance, free.limit > 0,
              free.remaining > 0, stampsLeft > 0, (boughtStampsLeft ?? cards?.stamps?.paidRemaining ?? 0) == 0
        else { return nil }
        let count = recipient?.entries?.count ?? 1
        if count > free.remaining {
            let need = count - free.remaining
            let freePart = "You have \(free.remaining) free photo or voice \(free.remaining == 1 ? "card" : "cards") left."
            return "\(freePart) This list of \(count) will need \(need) bought \(need == 1 ? "stamp" : "stamps")."
        }
        if free.remaining == free.limit {
            return "Your first \(free.limit) cards with a photo or voice greeting are free."
        }
        let freeWord = free.remaining == 1 ? "card" : "cards"
        return "\(free.remaining) free photo or voice \(freeWord) left — after that, they use a bought stamp."
    }
}
