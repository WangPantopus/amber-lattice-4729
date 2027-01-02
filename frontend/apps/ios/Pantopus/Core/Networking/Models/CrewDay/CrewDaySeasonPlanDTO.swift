//
//  CrewDaySeasonPlanDTO.swift
//  Pantopus
//
//  Read-only statements can outlive a plan. Never infer permission to change a plan from the presence of a bill.
//

import Foundation

struct CrewDaySeasonPlanDTO: Decodable, Hashable {
    struct Plan: Decodable, Hashable {
        struct Can: Decodable, Hashable {
            let pause: Bool?
            let resume: Bool?
            let credits: Bool?
        }

        let locationId: String
        let label: String?
        let status: String
        let tier: String
        let tierText: String?
        let priceCents: Int
        let nextBillAt: String?
        let paidThrough: String?
        let text: String
        let pauseText: String?
        let resumeText: String?
        @KeptPart var revision: Int?
        @KeptPart var planRevision: String?
        @KeptPart var can: Can?

        private enum CodingKeys: String, CodingKey {
            case label, status, tier, text, revision, can
            case locationId = "location_id"
            case tierText = "tier_text"
            case priceCents = "price_cents"
            case nextBillAt = "next_bill_at"
            case paidThrough = "paid_through"
            case pauseText = "pause_text"
            case resumeText = "resume_text"
            case planRevision = "plan_revision"
        }
    }

    struct Month: Decodable, Hashable {
        let id: String
        let label: String
        let locationId: String
        let tier: String?
        let tierText: String?
        let startsOn: String
        let endsOn: String
        let priceCents: Int
        let refundedCents: Int
        let over: Bool

        private enum CodingKeys: String, CodingKey {
            case id, label, tier, over
            case locationId = "location_id"
            case tierText = "tier_text"
            case startsOn = "starts_on"
            case endsOn = "ends_on"
            case priceCents = "price_cents"
            case refundedCents = "refunded_cents"
        }
    }

    struct Credits: Decodable, Hashable {
        let text: String
        let cycles: [Credit]
        @KeptPart var canEdit: Bool?

        private enum CodingKeys: String, CodingKey {
            case text, cycles
            case canEdit = "can_edit"
        }
    }

    struct Credit: Decodable, Hashable {
        struct Day: Decodable, Hashable {
            let crewDayId: String
            let title: String?
            let dateText: String?
            let homes: Int
            let taken: Int
            let used: Int

            private enum CodingKeys: String, CodingKey {
                case title, homes, taken, used
                case crewDayId = "crew_day_id"
                case dateText = "date_text"
            }
        }

        let cycleId: String
        let locationId: String?
        let homeCents: Int
        let capCents: Int
        let homesLeft: Int
        let endsOn: String
        let text: String?
        let days: [Day]

        private enum CodingKeys: String, CodingKey {
            case text, days
            case cycleId = "cycle_id"
            case locationId = "location_id"
            case homeCents = "home_cents"
            case capCents = "cap_cents"
            case homesLeft = "homes_left"
            case endsOn = "ends_on"
        }
    }

    struct Target: Decodable, Hashable {
        let crewDayId: String
        let locationId: String
        let cycleId: String
        let creditRevision: String
        let homeCents: Int
        let capCents: Int

        private enum CodingKeys: String, CodingKey {
            case crewDayId = "crew_day_id"
            case locationId = "location_id"
            case cycleId = "cycle_id"
            case creditRevision = "credit_revision"
            case homeCents = "home_cents"
            case capCents = "cap_cents"
        }
    }

    struct Comparison: Decodable, Hashable {
        struct Option: Decodable, Hashable {
            let label: String
            let cents: Int?
            let days: Int
            let enough: Bool
            let text: String?
        }

        let text: String
        let quietText: String?
        let leftOut: String?
        let options: [Option]

        private enum CodingKeys: String, CodingKey {
            case text, options
            case quietText = "quiet_text"
            case leftOut = "left_out"
        }
    }

    let plans: [Plan]
    let text: String?
    let neverSold: String
    let cycles: [Month]
    let cyclesText: String?
    let credits: Credits
    let compare: Comparison
    @KeptPart var creditTarget: Target?

    private enum CodingKeys: String, CodingKey {
        case plans, text, cycles, credits, compare
        case cyclesText = "cycles_text"
        case neverSold = "never_sold"
        case creditTarget = "credit_target"
    }
}

struct CrewDayMonthAnswer: Decodable {
    let statement: CrewDayMonthDTO
}

struct CrewDayMonthDTO: Decodable, Hashable {
    struct Line: Decodable, Hashable {
        let key: String
        let label: String
        let amountCents: Int

        private enum CodingKeys: String, CodingKey {
            case key, label
            case amountCents = "amount_cents"
        }
    }

    struct Entry: Decodable, Hashable {
        let dateText: String
        let dayTitle: String?
        let home: String?
        let label: String
        let amountCents: Int

        private enum CodingKeys: String, CodingKey {
            case label, home
            case dateText = "date_text"
            case dayTitle = "day_title"
            case amountCents = "amount_cents"
        }
    }

    struct Credits: Decodable, Hashable {
        let text: String
    }

    let id: String?
    let label: String
    let netText: String
    let text: String
    let daysText: String?
    let credits: Credits?
    let lines: [Line]
    let entries: [Entry]

    private enum CodingKeys: String, CodingKey {
        case id, label, text, credits, lines, entries
        case netText = "net_text"
        case daysText = "days_text"
    }
}
