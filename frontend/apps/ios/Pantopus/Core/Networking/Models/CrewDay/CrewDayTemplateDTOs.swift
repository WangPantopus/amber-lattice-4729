//
//  CrewDayTemplateDTOs.swift
//  Pantopus
//
//  A crew's usual terms for one kind of work, and its own calendar beside an offer somebody chose
//  (`backend/services/crewDay/days.js`, `offers.js`). A template holds prices and terms: never a street, a date or a home.
//

import Foundation

struct CrewDayTemplateDTO: Decodable, Hashable {
    @KeptPart var worth: CrewDayTripTerms?
    @KeptPart var worthText: [String]?
    @KeptPart var updatedAt: String?
    @Kept var service: String
    @KeptList var priceOptions: [CrewDayOptionDTO]
    @KeptList var addOns: [CrewDayOptionDTO]
    @Kept var included: [String]
    @Kept var excluded: [String]
    @Kept var outsideOnly: Bool
    @KeptPart var prepNote: String?
    @Kept var taxRateBp: Int
    @KeptPart var capacity: Int?
    @KeptPart var radiusM: Int?
    @KeptPart var minutesPerHome: Int?

    private enum CodingKeys: String, CodingKey {
        case service, included, excluded, capacity, worth
        case worthText = "worth_text"
        case updatedAt = "updated_at"
        case priceOptions = "price_options"
        case addOns = "add_ons"
        case outsideOnly = "outside_only"
        case prepNote = "prep_note"
        case taxRateBp = "tax_rate_bp"
        case radiusM = "radius_m"
        case minutesPerHome = "minutes_per_home"
    }
}

/// `PUT /business/:id/templates/:service`.
struct CrewDayTemplateAnswer: Decodable {
    let template: CrewDayTemplateDTO
}

/// `GET /offers/:id/calendar`: whether the crew is free for the day a street chose. Its phone jobs aren't in here.
struct CrewDayCalendarCheckDTO: Decodable, Hashable {
    let offer: CrewDayProposalDTO
    @KeptList var jobs: [CrewDayJobsDTO.Job]
    /// The job that is in the way.
    @KeptPart var clash: CrewDayJobsDTO.Job?
    @Kept var canConfirm: Bool
    @Kept var text: String

    /// Only the crew's calendar response reads private fields. A group needs its own versioned review.
    /// A saved preference is part of what was read, never permission to act.
    private struct Preference: Decodable, Hashable {
        let saved: Bool?

        private enum CodingKeys: String, CodingKey { case saved = "accepts_itself" }
    }

    /// Keep exact values for the next comparison. An offer for a protected group has its own review.
    private struct Group: Decodable, Hashable {
        let version: String
        let stops: Int
        let totalCents: Int

        private enum CodingKeys: String, CodingKey {
            case version, stops
            case totalCents = "total_cents"
        }
    }

    private struct Timing: Decodable, Hashable {
        let serviceDate: String?
        let windowStart: String?
        let windowEnd: String?
        let expiresAt: String?
        let confirmBy: String?
        let commitment: String?
        let minHomes: Int?
        let capacity: Int?

        private enum CodingKeys: String, CodingKey {
            case serviceDate = "service_date"
            case windowStart = "window_start"
            case windowEnd = "window_end"
            case expiresAt = "expires_at"
            case confirmBy = "confirm_by"
            case minHomes = "min_homes"
            case commitment, capacity
        }
    }

    private let timing: Timing
    private let group: Group?
    private let preference: Preference?
    private let namesBusiness: Bool
    private let businessUserId: String?
    let hasTripConditions: Bool
    let needsGroupReview: Bool
    let terms: CrewDayTripTerms?
    let termsText: [String]?

    private enum CodingKeys: String, CodingKey {
        case offer, jobs, clash, text
        case businessUserId = "business_user_id"
        case canConfirm = "can_confirm"
    }

    private enum OfferKeys: String, CodingKey {
        case worth, group
        case worthText = "worth_text"
    }

    init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        namesBusiness = values.contains(.businessUserId)
        businessUserId = try? values.decode(String.self, forKey: .businessUserId)
        offer = try values.decode(CrewDayProposalDTO.self, forKey: .offer)
        _jobs = try values.decode(KeptList<CrewDayJobsDTO.Job>.self, forKey: .jobs)
        _clash = try values.decode(KeptPart<CrewDayJobsDTO.Job>.self, forKey: .clash)
        _canConfirm = try values.decode(Kept<Bool>.self, forKey: .canConfirm)
        _text = try values.decode(Kept<String>.self, forKey: .text)
        let detail = try values.nestedContainer(keyedBy: OfferKeys.self, forKey: .offer)
        hasTripConditions = detail.contains(.worth) || detail.contains(.worthText)
        timing = try values.decode(Timing.self, forKey: .offer)
        needsGroupReview = detail.contains(.group)
        group = try detail.decodeIfPresent(Group.self, forKey: .group)
        preference = try? detail.decode(Preference.self, forKey: .worth)
        terms = try? detail.decode(CrewDayTripTerms.self, forKey: .worth)
        termsText = try? detail.decode([String].self, forKey: .worthText)
    }

    /// Only older calendars omit the business. A supplied but unreadable or different owner never falls back.
    func belongs(to business: String, offerId: String, on list: CrewDayListDTO) -> Bool {
        guard list.canEdit, !business.isEmpty, !offerId.isEmpty, offer.id == offerId, !offer.requestId.isEmpty else { return false }
        if namesBusiness { return businessUserId == business }
        return list.requests.contains { street in
            guard street.id == offer.requestId else { return false }
            if let mine = street.myOffer, mine.id == offerId, mine.requestId == street.id { return true }
            return street.myOffers.contains { $0.id == offerId && $0.requestId == street.id }
        }
    }

    var hasReadableTerms: Bool {
        guard hasTripConditions else { return true }
        guard let preference, let terms, !terms.isEmpty || preference.saved == true,
              let termsText, !termsText.isEmpty else { return false }
        return termsText.allSatisfy { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }
}

/// An offer as it is after a crew's step.
struct CrewDayProposalAnswer: Decodable {
    let offer: CrewDayProposalDTO
}

/// A crew's offer to a street: the day's own form, which street comes from the request, and a note.
struct CrewDayOfferBody: Encodable {
    let businessId: String
    let fields: CrewDayFormBody.Fields
    let note: String?
    /// How long it stands, only for a street that shares its offers.
    var days: Int?

    private enum CodingKeys: String, CodingKey {
        case note, days
        case businessId = "business_id"
    }

    func encode(to encoder: any Encoder) throws {
        try fields.encode(to: encoder)
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(businessId, forKey: .businessId)
        try container.encodeIfPresent(note, forKey: .note)
        try container.encodeIfPresent(days, forKey: .days)
    }
}

/// When homes' cards are held, said to the crew: on a day that goes ahead in any case, and on one that needs enough homes.
struct CrewDayHoldTexts: Decodable, Hashable {
    @KeptPart var guaranteed: String?
    @KeptPart var conditional: String?
}
