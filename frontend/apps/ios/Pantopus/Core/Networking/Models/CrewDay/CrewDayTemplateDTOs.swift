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

    private enum CodingKeys: String, CodingKey {
        case offer, jobs, clash, text
        case canConfirm = "can_confirm"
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
