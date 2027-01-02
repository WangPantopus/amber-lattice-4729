//
//  BusinessStatementDTOs+Groups.swift
//  Pantopus
//
//  What stands beside the statement's totals: the month's mail campaigns, what the business recorded as paid to it
//  directly, the month by location, and the comparison of a month that is over. All amounts are the server's integer
//  cents; the app only formats them.
//

import Foundation

public extension BusinessStatementDTO {
    /// The month's mail campaigns: those whose money moved in it.
    struct MailSpend: Decodable, Sendable, Hashable {
        public let netCents: Int
        public let campaigns: [Campaign]

        private enum CodingKeys: String, CodingKey {
            case netCents = "net_cents"
            case campaigns
        }

        public struct Campaign: Decodable, Sendable, Hashable, Identifiable {
            public let id: String
            public let name: String
            public let paidCents: Int
            /// Unspent budget sent back to the business's card.
            public let refundedCents: Int
            /// A budget its bank took back; below zero when the bank returned one.
            public let disputedCents: Int
            public let netCents: Int
            /// What the month's reads used, whenever their campaign was paid for.
            public let usedCents: Int
            public let reads: Int

            private enum CodingKeys: String, CodingKey {
                case id = "campaign_id"
                case name
                case paidCents = "paid_cents"
                case refundedCents = "refunded_cents"
                case disputedCents = "disputed_cents"
                case netCents = "net_cents"
                case usedCents = "used_cents"
                case reads
            }
        }
    }

    /// Sales paid to the business directly and recorded by it.
    struct RecordedByYou: Decodable, Sendable, Hashable {
        public let label: String
        public let sales: Int
        public let paidCents: Int
        public let taxCents: Int
        public let list: [Order]

        private enum CodingKeys: String, CodingKey {
            case label
            case sales
            case paidCents = "paid_cents"
            case taxCents = "tax_cents"
            case list
        }

        public struct Order: Decodable, Sendable, Hashable, Identifiable {
            public let id: String
            /// `YYYY-MM-DD`.
            public let on: String
            public let what: String
            public let customer: String
            public let paidCents: Int
            /// Only for a business that has had more than one location.
            public let location: String?

            private enum CodingKeys: String, CodingKey {
                case id = "order_id"
                case on
                case what
                case customer
                case paidCents = "paid_cents"
                case location
            }
        }
    }

    /// The month's money at one location; no `locationId` for what names none. The figures add up to the totals.
    struct Location: Decodable, Sendable, Hashable, Identifiable {
        public let locationId: String?
        public let name: String
        public let closed: Bool
        public let sales: Int
        public let paidCents: Int
        public let refundedCents: Int
        public let pantopusFeeCents: Int
        public let cardFeeCents: Int
        /// Sales tax Pantopus collects and sends in; only where there is any.
        public let taxHeldCents: Int?
        /// What came back of fees that Pantopus corrected in the month; only where there is any.
        public let feeCorrectedCents: Int?
        public let yoursCents: Int
        public let paidOutCents: Int
        public let waitingCents: Int
        public let disputedHeldCents: Int
        /// What the business recorded itself: in none of the figures above.
        public let recordedSales: Int
        public let recordedCents: Int

        public var id: String {
            locationId ?? "none"
        }

        private enum CodingKeys: String, CodingKey {
            case locationId = "location_id"
            case name
            case closed
            case sales
            case paidCents = "paid_cents"
            case refundedCents = "refunded_cents"
            case pantopusFeeCents = "pantopus_fee_cents"
            case cardFeeCents = "card_fee_cents"
            case taxHeldCents = "tax_held_cents"
            case feeCorrectedCents = "fee_corrected_cents"
            case yoursCents = "yours_cents"
            case paidOutCents = "paid_out_cents"
            case waitingCents = "waiting_cents"
            case disputedHeldCents = "disputed_held_cents"
            case recordedSales = "recorded_sales"
            case recordedCents = "recorded_cents"
        }
    }
}

// MARK: - A month that is over

/// `GET /api/businesses/:id/statement/comparison?month=YYYY-MM`: a month that is over, by product and location.
public struct BusinessClosedMonthDTO: Decodable, Sendable, Hashable {
    public let month: String
    /// How many different customers every group needs before it is shown.
    public let minDistinctCustomers: Int
    /// Nil when it can't be shown; the server never says why.
    public let report: Report?

    private enum CodingKeys: String, CodingKey {
        case month
        case minDistinctCustomers = "min_distinct_customers"
        case report
    }

    public struct Report: Decodable, Sendable, Hashable {
        public let payments: Int
        public let afterRefundsAndFeesCents: Int
        public let byLocation: [Place]
        public let visits: Int
        public let visitsByStatus: [Visits]
        public let confirmedRequests: Int

        private enum CodingKeys: String, CodingKey {
            case payments
            case afterRefundsAndFeesCents = "after_refunds_and_fees_cents"
            case byLocation = "by_location"
            case visits
            case visitsByStatus = "visits_by_status"
            case confirmedRequests = "confirmed_requests"
        }
    }

    public struct Place: Decodable, Sendable, Hashable {
        public let name: String
        public let payments: Int
        public let afterRefundsAndFeesCents: Int
        public let byProduct: [Product]

        private enum CodingKeys: String, CodingKey {
            case name
            case payments
            case afterRefundsAndFeesCents = "after_refunds_and_fees_cents"
            case byProduct = "by_product"
        }
    }

    public struct Product: Decodable, Sendable, Hashable {
        public let label: String
        public let payments: Int
        public let afterRefundsAndFeesCents: Int

        private enum CodingKeys: String, CodingKey {
            case label
            case payments
            case afterRefundsAndFeesCents = "after_refunds_and_fees_cents"
        }
    }

    public struct Visits: Decodable, Sendable, Hashable {
        public let label: String
        public let visits: Int
    }
}
