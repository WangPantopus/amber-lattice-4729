//
//  CrewDayCrewBodies.swift
//  Pantopus
//
//  What a crew sends about its Crew Days (`backend/routes/crewDays.js`): the form a day is made and changed with, its
//  prices, and new dates.
//

import Foundation

struct CrewDayPriceInput: Encodable, Hashable, Identifiable {
    /// This form's own name for the row.
    let id = UUID()
    /// The price's id on a saved day; none for a new one.
    var savedId: String?
    var label = ""
    var priceCents: Int?
    var needsLook = false
    var usualItemId: String?
    /// Where the comparison of this very price stood on the saved day; nothing of it is sent.
    var usual: CrewDayUsualDTO?
    var sameWork = SameWork.unsaid
    /// Minutes for one trip, the same for every price that is compared. Unsaid, what was kept stays.
    var trip: CrewDayTrip??
    var package: String?
    var workMinutes: Int?
    var between: Int?
    var can: [String: Bool]?
    var covered: Bool?

    /// The crew's word that its catalog service is the same work, at the price it saw.
    enum SameWork: Hashable {
        /// Left out: what was said before stays while it holds.
        case unsaid
        case takenBack
        /// `inside`, `added` or `none`; nil isn't said yet.
        case said(priceCents: Int, tax: String?)
    }

    /// What the crew's word is about: anything else here, and it is asked again.
    struct Basis: Hashable {
        let label: String
        let priceCents: Int?
        let usualItemId: String?
    }

    var basis: Basis {
        Basis(label: label, priceCents: priceCents, usualItemId: usualItemId)
    }

    /// It has a catalog price beside it.
    var isCompared: Bool {
        usualItemId != nil && !needsLook
    }

    mutating func askAgain() {
        usual = nil
        sameWork = .unsaid
    }

    private enum CodingKeys: String, CodingKey {
        case label
        case savedId = "id"
        case priceCents = "price_cents"
        case needsLook = "needs_look"
        case usualItemId = "usual_item_id"
        case sameWork = "same_work"
        case trip, package, between, can, covered
        case workMinutes = "work_minutes"
    }

    private struct Word: Encodable {
        let priceCents: Int
        let tax: String?

        private enum CodingKeys: String, CodingKey {
            case tax
            case priceCents = "price_cents"
        }

        func encode(to encoder: any Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            try container.encode(priceCents, forKey: .priceCents)
            try container.encode(tax, forKey: .tax)
        }
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(savedId, forKey: .savedId)
        if let package {
            try container.encode(package, forKey: .package)
            if package == "other" {
                try container.encodeIfPresent(between, forKey: .between)
                try container.encodeIfPresent(can, forKey: .can)
                try container.encodeIfPresent(covered, forKey: .covered)
            } else {
                try container.encodeIfPresent(priceCents, forKey: .priceCents)
                try container.encodeIfPresent(workMinutes, forKey: .workMinutes)
            }
            return
        }
        try container.encode(label.trimmingCharacters(in: .whitespacesAndNewlines), forKey: .label)
        try container.encode(needsLook ? nil : priceCents, forKey: .priceCents)
        try container.encode(needsLook, forKey: .needsLook)
        try container.encodeIfPresent(usualItemId, forKey: .usualItemId)
        switch sameWork {
        case .unsaid: break
        case .takenBack: try container.encodeNil(forKey: .sameWork)
        case let .said(cents, tax): try container.encode(Word(priceCents: cents, tax: tax), forKey: .sameWork)
        }
        if let trip { try container.encode(trip, forKey: .trip) }
    }
}

/// The form a day is made and changed with. Nil leaves a field out: an open day changes only some of them.
struct CrewDayFormBody: Encodable {
    var businessId: String?
    var open: Bool?
    var repeatOf: String?
    var requestId: String?
    var fields: Fields

    struct Fields: Encodable, Hashable {
        var service: String?
        var streetLabel: String?
        var city: String?
        var state: String?
        var center: CrewDayPoint?
        var radiusM: Int?
        var serviceDate: String?
        var windowStart: String?
        var windowEnd: String?
        var capacity: Int?
        var bookingClosesAt: String?
        var commitment: String?
        var minHomes: Int?
        var decideBy: String?
        var showCount: Bool?
        var discoverable: Bool?
        var minutesPerHome: Int??
        var busy: [CrewDayBusy]?
        var replyHours: Int?
        var taxRateBp: Int?
        /// The crew's own word that this work isn't taxed; a rate of 0 alone says nothing.
        var notTaxed: Bool?
        var included: [String]?
        var excluded: [String]?
        var outsideOnly: Bool?
        var prepNote: String?
        var priceOptions: [CrewDayPriceInput]?
        var addOns: [CrewDayPriceInput]?
        var assignedUserIds: [String]?
        /// Where the business has teams: which goes, and what it brings (left out: all the team has).
        var teamId: String?
        var equipmentIds: [String]?
        /// The backup date; `.some(nil)` takes it away.
        var rainDate: CrewDayDatesBody.Day??

        private enum CodingKeys: String, CodingKey, CaseIterable {
            case service, city, state, center, capacity, commitment, discoverable, busy, included, excluded
            case streetLabel = "street_label"
            case radiusM = "radius_m"
            case serviceDate = "service_date"
            case windowStart = "window_start"
            case windowEnd = "window_end"
            case bookingClosesAt = "booking_closes_at"
            case minHomes = "min_homes"
            case decideBy = "decide_by"
            case showCount = "show_count"
            case minutesPerHome = "minutes_per_home"
            case replyHours = "reply_hours"
            case taxRateBp = "tax_rate_bp"
            case notTaxed = "not_taxed"
            case outsideOnly = "outside_only"
            case prepNote = "prep_note"
            case priceOptions = "price_options"
            case addOns = "add_ons"
            case assignedUserIds = "assigned_user_ids"
            case teamId = "team_id"
            case equipmentIds = "equipment_ids"
            case rainDate = "rain_date"
        }

        /// Only what an open day may still change (`editable_fields`).
        func keeping(_ names: [String]) -> Fields {
            var kept = self
            let may = Set(names)
            func drop(_ key: CodingKeys, _ clear: (inout Fields) -> Void) {
                if !may.contains(key.rawValue) { clear(&kept) }
            }
            drop(.service) { $0.service = nil }
            drop(.streetLabel) { $0.streetLabel = nil }
            drop(.city) { $0.city = nil }
            drop(.state) { $0.state = nil }
            drop(.center) { $0.center = nil }
            drop(.radiusM) { $0.radiusM = nil }
            drop(.serviceDate) { $0.serviceDate = nil }
            drop(.windowStart) { $0.windowStart = nil }
            drop(.windowEnd) { $0.windowEnd = nil }
            drop(.capacity) { $0.capacity = nil }
            drop(.bookingClosesAt) { $0.bookingClosesAt = nil }
            drop(.commitment) { $0.commitment = nil }
            drop(.minHomes) { $0.minHomes = nil }
            drop(.decideBy) { $0.decideBy = nil }
            drop(.showCount) { $0.showCount = nil }
            drop(.discoverable) { $0.discoverable = nil }
            drop(.minutesPerHome) { $0.minutesPerHome = nil }
            drop(.busy) { $0.busy = nil }
            drop(.replyHours) { $0.replyHours = nil }
            drop(.taxRateBp) {
                $0.taxRateBp = nil
                $0.notTaxed = nil
            }
            drop(.included) { $0.included = nil }
            drop(.excluded) { $0.excluded = nil }
            drop(.outsideOnly) { $0.outsideOnly = nil }
            drop(.prepNote) { $0.prepNote = nil }
            drop(.priceOptions) { $0.priceOptions = nil }
            drop(.addOns) { $0.addOns = nil }
            drop(.rainDate) { $0.rainDate = nil }
            return kept
        }
    }

    private enum CodingKeys: String, CodingKey {
        case open
        case businessId = "business_id"
        case repeatOf = "repeat_of"
        case requestId = "request_id"
    }

    func encode(to encoder: any Encoder) throws {
        try fields.encode(to: encoder)
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(businessId, forKey: .businessId)
        try container.encodeIfPresent(open, forKey: .open)
        try container.encodeIfPresent(repeatOf, forKey: .repeatOf)
        try container.encodeIfPresent(requestId, forKey: .requestId)
    }
}

/// What is changed on a saved day, and nothing else of its form.
struct CrewDayEditBody: Encodable {
    var fields: CrewDayFormBody.Fields
    /// The version of the day it was read from, as the server gave it: once the day is another one, the server saves nothing.
    var version: String?
    /// The crew picked the number of homes itself: then it stands, also when nothing else would say so.
    var hasPickedPlaces = false

    private enum CodingKeys: String, CodingKey {
        case version = "form_version"
        case hasPickedPlaces = "capacity_picked"
    }

    func encode(to encoder: any Encoder) throws {
        try fields.encode(to: encoder)
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(version, forKey: .version)
        if hasPickedPlaces { try container.encode(true, forKey: .hasPickedPlaces) }
    }
}

/// New dates to offer: two or three for a whole day, one to three for one home.
struct CrewDayDatesBody: Encodable, Hashable {
    struct Day: Encodable, Hashable {
        let date: String
        let windowStart: String
        let windowEnd: String

        private enum CodingKeys: String, CodingKey {
            case date
            case windowStart = "window_start"
            case windowEnd = "window_end"
        }
    }

    let dates: [Day]
    let note: String?
}
