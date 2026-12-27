//
//  MailSentWords.swift
//  Pantopus
//
//  What Sent says (launch key `mailbox`): who a card went to, where it is
//  now, the day groups on the sender's own clock, and its trail. Only what
//  a sender may know: when it arrives, never when it was opened. Their mail
//  comes at 7 a.m. where they live, so a card says "their 7 a.m. mail" and
//  never turns their 7 a.m. into this phone's time.
//

import Foundation

enum MailSentWords {
    /// "To Maya O. · Christmas card", or "To m***@example.com · by email".
    static func toLine(_ piece: MailSentPiece) -> String {
        if piece.byLink {
            return piece.status == .claimed ? "To \(piece.toName) · by link" : "To whoever opens your link"
        }
        let kind = piece.isLetter ? "Letter" : (piece.byEmail ? "by email" : HolidayCardWords.kindName(piece.card.thankYou))
        return "To \(piece.toName) · \(kind)"
    }

    /// Where it is now, as its row and its page say it.
    static func statusLine(_ piece: MailSentPiece, calendar: Calendar = .current) -> String {
        if piece.byLink, let line = linkStatusLine(piece) { return line }
        let day = HolidayCardWords.shortDay(piece.arrivesOn ?? piece.arrivesAt, calendar: calendar)
        switch piece.status {
        case .waiting:
            if piece.arrival == .christmasMorning { return "Arrives on Christmas morning" }
            return "Arrives with their 7 a.m. mail on \(day)" + (piece.sealed ? ", sealed until Christmas" : "")
        case .pickedUp:
            return "Arrives on Christmas morning"
        case .delivered:
            return piece.sealed ? "In their mailbox, sealed until Christmas" : "In their mailbox since \(day)"
        case .emailWaiting:
            if let trouble = piece.emailStatus { return emailStatusLine(trouble) }
            if let sendAt = piece.emailSendAt { return "Email goes \(HolidayCardWords.dayAndTime(sendAt, calendar: calendar))" }
            return piece.isLetter ? "Waiting for them to claim it" : "Waiting for them to save it to a mailbox"
        case .claimed:
            return piece.isLetter ? "They claimed your letter" : "They joined Pantopus and have it"
        case .expired:
            return piece.isLetter ? "The claim link expired" : "They didn’t save it to a mailbox in 90 days"
        case .notDelivered:
            // A block withdrew it (memories contract section 8): never why, nor when.
            return "Couldn’t be delivered"
        }
    }

    /// The day group a card was sent in, on this phone's clock: "Today",
    /// "Yesterday", a weekday within the week, else "Wednesday, December 2".
    static func dayTitle(_ sentAt: String?, now: Date = Date(), calendar: Calendar = .current) -> String {
        guard let date = MailDates.parse(sentAt) else { return "Earlier" }
        switch MailDates.daysBetween(date, now, calendar: calendar) {
        case ..<1: return "Today"
        case 1: return "Yesterday"
        case 2..<7: return format(date, "EEEE", calendar: calendar)
        default: return format(date, "EEEE, MMMM d", calendar: calendar)
        }
    }

    /// "Sent Wed, Dec 9 · In their mailbox since Thu, Dec 10".
    static func sentLine(_ piece: MailSentPiece, calendar: Calendar = .current) -> String {
        let sent = HolidayCardWords.shortDay(piece.sentAt, calendar: calendar)
        return (sent.isEmpty ? "" : "Sent \(sent) · ") + statusLine(piece, calendar: calendar)
    }

    /// A card by link, where it stands; nil when the usual words fit (taken back).
    static func linkStatusLine(_ piece: MailSentPiece) -> String? {
        switch piece.status {
        case .claimed: "\(recipientFirst(piece)) opened your link and has your card"
        case .expired: "Nobody saved it to a mailbox in 90 days"
        case .emailWaiting: "Waiting for someone to save it to a mailbox"
        default: nil
        }
    }

    // MARK: A card by email whose email didn't go out

    /// Its row's and its page's status line.
    static func emailStatusLine(_ trouble: MailSentPiece.EmailStatus) -> String {
        trouble == .failed ? "The email didn’t go out" : "The email didn’t go out yet. Trying again"
    }

    /// The heading of its box on the card's page.
    static func emailTroubleTitle(_ trouble: MailSentPiece.EmailStatus) -> String {
        trouble == .failed ? "The email didn’t go out" : "The email hasn’t gone out yet"
    }

    /// The box's words, with the address they typed; with digital stamps on
    /// (`postage`), a card given up on says its stamp comes back.
    static func emailTroubleBody(_ piece: MailSentPiece, trouble: MailSentPiece.EmailStatus, postage: Bool) -> String {
        let address = piece.emailTo ?? piece.toName
        if trouble == .retrying {
            return "We couldn’t reach \(address) yet. We’ll keep trying for an hour, or you can email it again now."
        }
        let words = "We couldn’t email \(address). If the address is right, email it again. "
            + "If it has a mistake, take the card back and send it to the right one."
        return postage ? "\(words) Your stamp comes back." : words
    }

    /// Until when it can be taken back.
    static func takeBackLine(_ piece: MailSentPiece, calendar: Calendar = .current) -> String {
        if piece.byLink { return "You can take it back until someone saves it to a mailbox." }
        // A reply (experience plan Part 3) says until when in its own fields.
        let untilISO = piece.cardReply?.takeBackUntil ?? piece.takeBackUntil
        guard !piece.byEmail, let until = MailDates.parse(untilISO) else {
            return "You can take it back until they save it to a mailbox."
        }
        let when = "\(MailDates.time(until, calendar: calendar)) \(HolidayCardWords.shortDay(untilISO, calendar: calendar))"
        return "It waits for the carrier until \(when) (your clock)."
    }

    /// The confirm's words: the card's own (by email, while its email waits
    /// for its time or didn't go out, nothing goes out: taking it back stops
    /// the tries), then its stamp coming back with digital stamps on
    /// (`postage`), else the day freed again only for a card sent today.
    static func takeBackConfirm(
        _ piece: MailSentPiece,
        postage: Bool = false,
        now: Date = Date(),
        calendar: Calendar = .current
    ) -> String {
        // A reply is free: nothing comes back but the slot to write again.
        if piece.cardReply != nil { return "It won’t go out with the morning mail." }
        let first = piece.byLink
            ? "Your link will say you took it back."
            : piece.emailSendAt != nil || piece.emailStatus != nil
            ? HolidayCardWords.notEmailedYet
            : piece.byEmail
            ? "The link in their email will say you took it back."
            : "It won’t go out with the morning mail."
        // By link it took no stamp, so none comes back, and it was never the day's card.
        if piece.noStamp { return first }
        if postage { return "\(first) \(HolidayCardWords.stampComesBack)" }
        let sentToday = MailDates.parse(piece.sentAt).map { calendar.isDate($0, inSameDayAs: now) } ?? false
        return sentToday ? "\(first) You can send a card again today." : first
    }

    // MARK: Its trail

    /// Who it went to, as "Maya’s" phrases name them: their first name, or a
    /// household whole ("their household").
    static func recipientFirst(_ piece: MailSentPiece) -> String {
        piece.toHousehold ? piece.toName : HolidayCardWords.firstName(piece.toName)
    }

    /// A card by link's own words for a step; nil where they're the usual ones.
    private static func linkTrailTitle(_ step: MailSentPiece.TrailStep, piece: MailSentPiece) -> String? {
        switch step.step {
        case "emailed": "Your link was ready"
        case "joined": step.done ? "\(recipientFirst(piece)) opened your link and has your card" : "Someone saves it to a mailbox"
        case "returned": "Nobody saved it to a mailbox in 90 days"
        default: nil
        }
    }

    /// A step with words of its own: a card withdrawn, or "Emailed" while the
    /// email hasn't gone out (it didn't go, or it waits for the time chosen); nil for the usual words.
    private static func ownTrailTitle(_ step: MailSentPiece.TrailStep, piece: MailSentPiece) -> String? {
        if step.step == "not_delivered" { return "Couldn’t be delivered" }
        guard step.step == "emailed", !step.done else { return nil }
        if let trouble = piece.emailStatus { return trouble == .failed ? "The email didn’t go out" : "Emailing them · trying again" }
        if let sendAt = piece.emailSendAt { return "Email goes \(HolidayCardWords.dayAndTime(sendAt))" }
        return nil
    }

    /// A step's words: "Sealed by you", "Delivered with Maya’s 7 a.m. mail" …
    static func trailTitle(_ step: MailSentPiece.TrailStep, piece: MailSentPiece) -> String {
        if let words = ownTrailTitle(step, piece: piece) { return words }
        if piece.byLink, let words = linkTrailTitle(step, piece: piece) { return step.done ? words : "\(words) · not yet" }
        let first = HolidayCardWords.possessive(recipientFirst(piece))
        let title = switch step.step {
        case "sealed": "Sealed by you"
        case "delivered": deliveredTitle(piece, possessive: first)
        case "picked_up": "Picked up by the carrier"
        case "opens": "Opens on Christmas morning"
        // Once claimed, the name is whoever joined, not the address it went to.
        case "emailed": "\(piece.isLetter ? "Sent" : "Emailed") to \(piece.status == .claimed ? "them" : piece.toName)"
        // Not yet: the drawing's words, as on the web and Android.
        case "joined" where !step.done: piece.isLetter ? "They claim your letter" : "They join Pantopus and have it"
        case "joined": piece.isLetter ? "They claimed your letter" : "They joined Pantopus and have it"
        case "returned": piece.isLetter ? "The claim link expired" : "They didn’t save it to a mailbox in 90 days"
        default: step.step.replacingOccurrences(of: "_", with: " ").capitalized
        }
        return step.done ? title : "\(title) · not yet"
    }

    /// The delivered step: with their 7 a.m. or Christmas morning mail, or right away (cards-next 3.3), which waited for
    /// no mail; its day stays beside it, as on the web and Android.
    private static func deliveredTitle(_ piece: MailSentPiece, possessive first: String) -> String {
        switch piece.arrival {
        case .christmasMorning: "Delivered with \(first) Christmas morning mail"
        case .now: "Delivered right away"
        default: "Delivered with \(first) 7 a.m. mail"
        }
    }

    /// "WED DEC 9 · 6:12 PM" for a moment (this phone's clock), "THU DEC 10"
    /// for a day (theirs); nil for a step not reached yet.
    static func trailDetail(_ step: MailSentPiece.TrailStep, calendar: Calendar = .current) -> String? {
        guard step.done else { return nil }
        if let at = MailDates.parse(step.at) {
            return format(at, "EEE MMM d · h:mm a", calendar: calendar, posix: true).uppercased()
        }
        if let on = step.on.flatMap(MailDates.parseDay) {
            return format(on, "EEE MMM d", calendar: calendar, posix: true).uppercased()
        }
        return nil
    }

    private static func format(_ date: Date, _ pattern: String, calendar: Calendar, posix: Bool = false) -> String {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.locale = Locale(identifier: posix ? "en_US_POSIX" : "en_US")
        formatter.dateFormat = pattern
        return formatter.string(from: date)
    }
}

extension MailPieceModel {
    /// A sent card's envelope as they got it: postmarked by their clock
    /// (none while it waits for the pickup), sealed while it's sealed, never
    /// torn open. Addressed to the name it went to, never an address.
    static func sent(_ piece: MailSentPiece, calendar: Calendar = .current) -> MailPieceModel {
        let posted = piece.envelope.postmarkedOn.flatMap(MailDates.parseDay)
        let design = HolidayCardDesign(
            id: piece.card.design,
            number: piece.card.number ?? 0,
            caption: piece.card.caption ?? "",
            paper: piece.card.paper ?? "",
            height: piece.card.height,
            slug: piece.card.slug,
            table: piece.card.table,
            verse: nil,
            mood: piece.card.mood
        )
        return MailPieceModel(
            id: piece.id,
            kind: .letter,
            isSpecialDelivery: false,
            trust: .neighbor,
            from: MailPieceModel.firstText(piece.envelope.from) ?? "You",
            fromLine: nil,
            to: piece.envelopeName,
            toLine: nil,
            note: nil,
            postmarkTown: nil,
            postmarkDate: posted.map { MailDates.postmarkDay($0, calendar: calendar) } ?? "",
            postmarkYear: piece
                .isLetter ? (posted.map { String(Calendar.current.component(.year, from: $0)) } ?? "") : String(piece.card.year),
            isOpened: false,
            isFaded: false,
            stamp: piece.card.number.map(MailStampArt.forCard(number:)) ?? MailStampArt.forPiece(piece.id),
            peekLine: nil,
            meta: MailPieceMeta(parts: [], due: nil, dueIsSettled: false),
            card: piece.isLetter ? nil : MailCard(
                design: design,
                year: piece.card.year,
                sealed: piece.sealed,
                thankYou: piece.card.thankYou,
                frontThumb: piece.card.frontThumb
            ),
            isPostmarked: posted != nil,
            cardIsWithThem: !piece.isLetter && !piece.sealed && (piece.status == .delivered || piece.status == .claimed)
        )
    }
}

extension MailSentPiece {
    /// The name on its envelope: by link, the name its sender wrote on it (cards-next 3.2) until someone opens it, else
    /// "Their name" as before; the server says "them" for a link with no name.
    var envelopeName: String {
        guard byLink, status != .claimed else { return toName }
        let written = toName.trimmingCharacters(in: .whitespacesAndNewlines)
        return written.isEmpty || written == "them" ? "Their name" : written
    }
}
