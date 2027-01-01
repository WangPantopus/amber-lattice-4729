//
//  AIComposerDraft.swift
//  Pantopus
//
//  A draft the assistant wrote for one of the app's own composers
//  (`docs/product/ai-assistant-everywhere-contract-2026-11-24.md`, sections 3,
//  4 and 7): a Moment, a letter or a Christmas card. The thread only shows it;
//  its button opens the composer with these values set (`RootTabView`), and the
//  person sends it there with that screen's own button.
//

import Foundation

/// What a draft card's button carries into the composer it opens.
public enum AIComposerDraft: Sendable, Hashable {
    case moment(AIMomentDraft)
    case letter(AILetterDraft)
    case christmasCard(AIChristmasCardDraft)

    /// The names this build adds to the chat's `cards` (contract section 3): each says the build opens that draft in
    /// its composer, so a build with letters or Christmas cards off never lists theirs.
    static var cardNames: [String] {
        var names = ["moment"]
        if LaunchFeatures.mailbox, LaunchFeatures.mailExtras { names.append("letter") }
        if LaunchFeatures.mailbox, LaunchFeatures.holidayCards { names.append("christmas_card") }
        return names
    }

    /// The draft types the app's own composers open: a card of one of these that can't be opened isn't shown.
    static let types: Set<String> = ["moment", "letter", "christmas_card"]

    /// A `moment`, `letter` or `christmas_card` draft's fields; nil when it can't be opened.
    static func read(type: String, draft: [String: Any]) -> AIComposerDraft? {
        switch type {
        case "moment": AIMomentDraft(draft).map { .moment($0) }
        case "letter": AILetterDraft(draft).map { .letter($0) }
        case "christmas_card": AIChristmasCardDraft(draft).map { .christmasCard($0) }
        default: nil
        }
    }
}

/// `moment`: a text card (its words and background), or a photo or video the person takes or picks in the composer.
public struct AIMomentDraft: Sendable, Hashable {
    /// The text card's words; nil for a photo or video, which opens the camera.
    public let text: String?
    /// `teal`, `sky`, `green`, `amber`, `rose` or `slate`.
    public let background: String?
    /// What goes under the photo or video.
    public let caption: String?
    /// 1, 6, 24 or 48.
    public let hours: Int?
    public let audience: MomentAudience?

    init?(_ draft: [String: Any]) {
        let isPhoto = draft.words("kind") == "photo"
        text = isPhoto ? nil : draft.words("text")
        guard isPhoto || text != nil else { return nil }
        background = draft.words("background")
        caption = isPhoto ? draft.words("caption") : nil
        hours = draft["hours"] as? Int
        audience = draft.words("audience").flatMap(MomentAudience.init(rawValue:))
    }

    /// How long it stays up and who sees it, in the Post sheet's words ("Shows for 6 hours · Everyone nearby").
    fileprivate var line: String? {
        let stays = hours.map { $0 == 1 ? "Shows for 1 hour" : "Shows for \($0) hours" }
        let sees: String? = switch audience {
        case .nearby: "Everyone nearby"
        case .connections: "My connections"
        case nil: nil
        }
        let parts = [stays, sees].compactMap(\.self)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// `letter`: who it is to (one row of the wizard's own recipient search), the kind of letter and the letter.
public struct AILetterDraft: Sendable, Hashable {
    public let recipient: MailRecipientDTO
    public let intent: CeremonialMailIntent?
    public let body: String

    init?(_ draft: [String: Any]) {
        guard let row = draft["recipient"] as? [String: Any], row.words("userId") != nil, JSONSerialization.isValidJSONObject(row),
              let data = try? JSONSerialization.data(withJSONObject: row),
              let recipient = try? JSONDecoder().decode(MailRecipientDTO.self, from: data),
              let body = draft.words("body") else { return nil }
        self.recipient = recipient
        self.body = body
        intent = draft.words("intent").flatMap(CeremonialMailIntent.init(rawValue:))
    }
}

/// `christmas_card`: the picture, who it is to (a person, or an address by email), the note and the arrival.
public struct AIChristmasCardDraft: Sendable, Hashable {
    /// The picture, by its id ("christmas-2026-16").
    public let design: String
    /// The words printed under the picture.
    public let caption: String?
    let to: HolidayCardRecipient
    public let message: String
    /// `next_morning`, `sealed_christmas`, `christmas_morning` or, by email, `now`.
    public let arrival: String?
    /// The arrival in words ("On Christmas morning").
    public let arrivalLabel: String?
    /// A sentence saying the arrival asked for has closed, when it has.
    public let arrivalChanged: String?

    init?(_ draft: [String: Any]) {
        let picture = draft["design"] as? [String: Any]
        let to = draft["to"] as? [String: Any]
        guard let design = picture?.words("id"), let message = draft.words("message") else { return nil }
        if let userId = to?.words("user_id") {
            self.to = .person(userId: userId, name: to?.words("name") ?? "")
        } else if let email = to?.words("email") {
            self.to = .email(email)
        } else {
            return nil
        }
        self.design = design
        caption = picture?.words("caption")
        self.message = message
        arrival = draft.words("arrival")
        arrivalLabel = draft.words("arrival_label")
        arrivalChanged = draft.words("arrival_changed")
    }

    /// The year printed on the card, from its id; this year when the id names none.
    var year: Int {
        design.split(separator: "-").lazy.compactMap { $0.count == 4 ? Int($0) : nil }.first
            ?? Calendar.current.component(.year, from: Date())
    }
}

extension ChatAIDraftCard {
    /// A composer's draft as the thread shows it (contract section 4): what it says, and under it how long and for whom,
    /// the kind of letter, or when the card arrives.
    init(type: String, valid: Bool, opens: AIComposerDraft) {
        let title: String
        var summary: String?
        let details: [String?]
        switch opens {
        case let .moment(moment):
            title = moment.text ?? moment.caption ?? "A photo or video"
            if moment.text == nil { summary = "You take or pick the photo or video in Moments." }
            details = [moment.line]
        case let .letter(letter):
            title = "To \(letter.recipient.name ?? letter.recipient.username ?? "your recipient")"
            summary = letter.body
            details = [letter.intent?.title]
        case let .christmasCard(card):
            title = "To \(card.to.name.isEmpty ? "your recipient" : card.to.name)"
            summary = card.message
            details = [card.arrivalLabel, card.arrivalChanged]
        }
        self.init(id: "\(type)_\(UUID().uuidString)", type: type, title: title, summary: summary, priceLabel: nil, valid: valid)
        self.opens = opens
        self.details = details.compactMap(\.self)
    }
}

private extension [String: Any] {
    /// A text field, or nil when it is missing or blank.
    func words(_ key: String) -> String? {
        let text = (self[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        return text?.isEmpty == false ? text : nil
    }
}
