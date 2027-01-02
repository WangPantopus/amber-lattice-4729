//
//  BusinessQuoteDTOs.swift
//  Pantopus
//
//  Quotes in chat (business Wave C): the card a business's quote draws in a
//  conversation, the whole quote behind it, and the bodies that send, answer
//  and bill it. Every amount and every word about a state is the server's;
//  the app only shows them. A value that is missing or unknown never breaks
//  the conversation: a card that can't be read leaves the message's own line.
//

import Foundation

// MARK: - The card

/// One side of a quote: the business, or the customer.
public struct BusinessQuotePartyDTO: Codable, Sendable, Hashable {
    public let id: String?
    public let name: String?
    public let username: String?
    public let avatarUrl: String?

    private enum CodingKeys: String, CodingKey {
        case id, name, username
        case avatarUrl = "avatar_url"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try? c.decodeIfPresent(String.self, forKey: .id)
        name = try? c.decodeIfPresent(String.self, forKey: .name)
        username = try? c.decodeIfPresent(String.self, forKey: .username)
        avatarUrl = try? c.decodeIfPresent(String.self, forKey: .avatarUrl)
    }

    public init(id: String?, name: String?, username: String? = nil, avatarUrl: String? = nil) {
        self.id = id
        self.name = name
        self.username = username
        self.avatarUrl = avatarUrl
    }

    /// The name to show; nil when the server sent none.
    public var displayName: String? {
        let trimmed = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? MadeUpUsername.chosen(username) : trimmed
    }
}

/// What the viewer may do with a quote; the server decides, a button shows only when true.
public struct BusinessQuoteActionsDTO: Codable, Sendable, Hashable {
    public let accept: Bool
    public let decline: Bool
    /// Accepting also pays the deposit.
    public let payDeposit: Bool
    public let revise: Bool
    public let withdraw: Bool
    public let bill: Bool
    public let done: Bool
    public let addToCalendar: Bool
    public let review: Bool
    /// The business books the job's visit: it has none on the calendar (never booked, or unscheduled).
    public let bookVisit: Bool
    /// The customer calls off a job whose visit was unscheduled, and gets the deposit back.
    public let cancelJob: Bool

    private enum CodingKeys: String, CodingKey {
        case accept, decline, revise, withdraw, bill, done, review
        case payDeposit = "pay_deposit"
        case addToCalendar = "add_to_calendar"
        case bookVisit = "book_visit"
        case cancelJob = "cancel_job"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func flag(_ key: CodingKeys) -> Bool {
            (try? c.decodeIfPresent(Bool.self, forKey: key)) ?? false
        }
        accept = flag(.accept)
        decline = flag(.decline)
        payDeposit = flag(.payDeposit)
        revise = flag(.revise)
        withdraw = flag(.withdraw)
        bill = flag(.bill)
        done = flag(.done)
        addToCalendar = flag(.addToCalendar)
        review = flag(.review)
        bookVisit = flag(.bookVisit)
        cancelJob = flag(.cancelJob)
    }

    public init(
        accept: Bool = false,
        decline: Bool = false,
        payDeposit: Bool = false,
        revise: Bool = false,
        withdraw: Bool = false,
        bill: Bool = false,
        done: Bool = false,
        addToCalendar: Bool = false,
        review: Bool = false,
        bookVisit: Bool = false,
        cancelJob: Bool = false
    ) {
        self.accept = accept
        self.decline = decline
        self.payDeposit = payDeposit
        self.revise = revise
        self.withdraw = withdraw
        self.bill = bill
        self.done = done
        self.addToCalendar = addToCalendar
        self.review = review
        self.bookVisit = bookVisit
        self.cancelJob = cancelJob
    }
}

/// `quote` on a chat message (and `card` on the quote routes): a business's
/// quote, read live from the server for the viewer.
public struct BusinessQuoteCardDTO: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    /// `customer` or `business`.
    public let viewerRole: String
    public let business: BusinessQuotePartyDTO?
    public let customer: BusinessQuotePartyDTO?
    public let title: String
    /// "Deep clean and 1 more".
    public let linesText: String?
    public let lineCount: Int
    public let totalCents: Int
    public let totalText: String
    public let depositCents: Int
    public let depositText: String?
    public let balanceCents: Int
    public let balanceText: String?
    public let startAt: String?
    public let durationMin: Int?
    /// "Thu, Dec 10, 9:00 AM to 1:00 PM", where the business is.
    public let whenText: String?
    public let timeZone: String?
    public let expiresAt: String?
    /// `sent` · `accepted` · `declined` · `expired` · `withdrawn` · `replaced` · `done`.
    public let state: String
    /// The server's words for the state, for this viewer.
    public let label: String
    public let detailText: String?
    /// The Accept button's words.
    public let acceptText: String?
    /// The Withdraw button's words, when they aren't "Withdraw" (an accepted job is cancelled).
    public let withdrawText: String?
    /// What calling the job off gives back ("Priya gets $96.00 back."), for the confirmation of the button that does it.
    public let cancelText: String?
    /// The customer's Cancel job button's words ("Cancel job & get refund").
    public let cancelJobText: String?
    /// About the job's visit, under the detail line ("Your visit was unscheduled. The job is still on.").
    public let visitText: String?
    /// When Pantopus refunds the deposit and calls the job off if no new visit is booked; only while that clock runs.
    public let refundDeadline: String?
    /// What the quote this one replaced came to.
    public let previousTotalText: String?
    /// Where a quote nobody asked for comes from: "They saw your task on Pantopus."
    public let sourceText: String?
    public let depositState: String
    public let balanceState: String
    public let balanceInvoiceId: String?
    /// The message of the quote that replaced this one.
    public let replacedByMessageId: String?
    public let actions: BusinessQuoteActionsDTO

    private enum CodingKeys: String, CodingKey {
        case id, business, customer, title, state, label, actions
        case viewerRole = "viewer_role"
        case linesText = "lines_text"
        case lineCount = "line_count"
        case totalCents = "total_cents"
        case totalText = "total_text"
        case depositCents = "deposit_cents"
        case depositText = "deposit_text"
        case balanceCents = "balance_cents"
        case balanceText = "balance_text"
        case startAt = "start_at"
        case durationMin = "duration_min"
        case whenText = "when_text"
        case timeZone = "time_zone"
        case expiresAt = "expires_at"
        case detailText = "detail_text"
        case acceptText = "accept_text"
        case withdrawText = "withdraw_text"
        case cancelText = "cancel_text"
        case cancelJobText = "cancel_job_text"
        case visitText = "visit_text"
        case refundDeadline = "refund_deadline"
        case previousTotalText = "previous_total_text"
        case sourceText = "source_text"
        case depositState = "deposit_state"
        case balanceState = "balance_state"
        case balanceInvoiceId = "balance_invoice_id"
        case replacedByMessageId = "replaced_by_message_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func text(_ key: CodingKeys) -> String? {
            let value = (try? c.decodeIfPresent(String.self, forKey: key))?.trimmingCharacters(in: .whitespacesAndNewlines)
            return value?.isEmpty == false ? value : nil
        }
        func number(_ key: CodingKeys) -> Int? {
            try? c.decodeIfPresent(Int.self, forKey: key)
        }
        // Without its id and its price there is no card to draw: the message's own line shows instead.
        id = try c.decode(String.self, forKey: .id)
        totalText = try c.decode(String.self, forKey: .totalText)
        viewerRole = text(.viewerRole) ?? "customer"
        business = try? c.decodeIfPresent(BusinessQuotePartyDTO.self, forKey: .business)
        customer = try? c.decodeIfPresent(BusinessQuotePartyDTO.self, forKey: .customer)
        linesText = text(.linesText)
        title = text(.title) ?? linesText ?? "Quote"
        lineCount = number(.lineCount) ?? 1
        totalCents = number(.totalCents) ?? 0
        depositCents = number(.depositCents) ?? 0
        depositText = text(.depositText)
        balanceCents = number(.balanceCents) ?? 0
        balanceText = text(.balanceText)
        startAt = text(.startAt)
        durationMin = number(.durationMin)
        whenText = text(.whenText)
        timeZone = text(.timeZone)
        expiresAt = text(.expiresAt)
        state = text(.state) ?? ""
        label = text(.label) ?? "Quote"
        detailText = text(.detailText)
        acceptText = text(.acceptText)
        withdrawText = text(.withdrawText)
        cancelText = text(.cancelText)
        cancelJobText = text(.cancelJobText)
        visitText = text(.visitText)
        refundDeadline = text(.refundDeadline)
        previousTotalText = text(.previousTotalText)
        sourceText = text(.sourceText)
        depositState = text(.depositState) ?? "none"
        balanceState = text(.balanceState) ?? "none"
        balanceInvoiceId = text(.balanceInvoiceId)
        replacedByMessageId = text(.replacedByMessageId)
        actions = (try? c.decodeIfPresent(BusinessQuoteActionsDTO.self, forKey: .actions)) ?? BusinessQuoteActionsDTO()
    }

    public var isCustomer: Bool {
        viewerRole == "customer"
    }

    /// Nothing can change it any more, so a catch-up needn't read it again.
    public var isSettled: Bool {
        ["declined", "withdrawn", "replaced", "done"].contains(state)
    }
}

// MARK: - The whole quote

/// One line of a quote: what it is and what it costs.
public struct BusinessQuoteLineDTO: Decodable, Sendable, Hashable {
    public let description: String
    /// The price of one.
    public let amountCents: Int
    public let quantity: Int
    /// The line's own total, in the server's words.
    public let totalText: String?

    private enum CodingKeys: String, CodingKey {
        case description, quantity
        case amountCents = "amount_cents"
        case totalText = "total_text"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        description = (try? c.decodeIfPresent(String.self, forKey: .description)) ?? ""
        amountCents = (try? c.decodeIfPresent(Int.self, forKey: .amountCents)) ?? 0
        quantity = max((try? c.decodeIfPresent(Int.self, forKey: .quantity)) ?? 1, 1)
        totalText = try? c.decodeIfPresent(String.self, forKey: .totalText)
    }
}

/// `change` on a quote: what "Change quote" opens with. A time or a last day that has passed comes back nil.
public struct BusinessQuoteChangeDTO: Decodable, Sendable, Hashable {
    public let title: String?
    public let lineItems: [BusinessQuoteLineDTO]
    public let taxCents: Int?
    public let depositCents: Int?
    public let startAt: String?
    public let durationMin: Int?
    public let note: String?
    public let expiresAt: String?
    public let catalogItemId: String?

    private enum CodingKeys: String, CodingKey {
        case title, note
        case lineItems = "line_items"
        case taxCents = "tax_cents"
        case depositCents = "deposit_cents"
        case startAt = "start_at"
        case durationMin = "duration_min"
        case expiresAt = "expires_at"
        case catalogItemId = "catalog_item_id"
    }
}

/// `GET /api/quotes/:quoteId`: the card, every line, the note, and what "Change quote" starts from.
public struct BusinessQuoteDetailResponse: Decodable, Sendable, Hashable {
    public let card: BusinessQuoteCardDTO
    public let lines: [BusinessQuoteLineDTO]
    /// What comes under the lines, in order and in the server's words: sales tax, total, deposit, balance.
    public let rows: [MoneyLineDTO]
    public let note: String?
    /// The quote as it was sent, for someone who may change it.
    public let change: BusinessQuoteChangeDTO?
    /// Only ever filled for the business.
    public let declineReason: String?

    private enum CodingKeys: String, CodingKey {
        case card, lines, rows, note, change
        case declineReason = "decline_reason"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func text(_ key: CodingKeys) -> String? {
            let value = (try? c.decodeIfPresent(String.self, forKey: key))?.trimmingCharacters(in: .whitespacesAndNewlines)
            return value?.isEmpty == false ? value : nil
        }
        card = try c.decode(BusinessQuoteCardDTO.self, forKey: .card)
        lines = (try? c.decodeIfPresent([BusinessQuoteLineDTO].self, forKey: .lines)) ?? []
        rows = (try? c.decodeIfPresent([MoneyLineDTO].self, forKey: .rows)) ?? []
        note = text(.note)
        change = try? c.decodeIfPresent(BusinessQuoteChangeDTO.self, forKey: .change)
        declineReason = text(.declineReason)
    }
}
