//
//  MailCampaignComposerViewModel.swift
//  Pantopus
//
//  The "Send local mail" composer (Wave E, Surface 1): format, offer, audience, then budget and checkout. This file
//  holds what the person chose; `+Draft` turns it into the request, the ticket preview and the fine print, and
//  `+Actions` talks to the server (reach, saving the draft, funding, the free note).
//
//  Reach, reads, the paper comparison and every refund are the server's. The app only turns typed dollars into cents.
//

import Foundation
import Observation

enum MailComposerStep: Int, CaseIterable, Sendable {
    case format = 1
    case offer
    case audience
    case budget

    var title: String {
        switch self {
        case .format: "What are you sending?"
        case .offer: "Write it"
        case .audience: "Who gets it"
        case .budget: "Budget and delivery"
        }
    }
}

@Observable
@MainActor
final class MailCampaignComposerViewModel {
    /// How the composer ended.
    enum Outcome: Sendable, Equatable {
        case funded
        /// A bank payment that hasn't cleared yet.
        case processing
        /// The content check refused it; the payment went back in full.
        case rejected
        /// Paid, but the server couldn't be asked yet.
        case confirming
        case noteSent(recipients: Int?, sendsLeft: Int?)
    }

    static let radii: [Double] = [0.5, 1, 2, 3, 5]
    static let budgetMinCents = 2500
    static let budgetMaxCents = 500_000
    static let headlineLimit = 48
    static let sublineLimit = 72
    static let bodyLimit = 600
    static let finePrintLimit = 400

    let businessId: String
    let businessName: String
    let isVerified: Bool

    var step: MailComposerStep = .format

    // MARK: Format and words

    /// `coupon`, `postcard` or `customer_note`.
    var format = "coupon"
    /// `percentage`, `fixed`, `free_item` or `bogo`.
    var discountType = "percentage"
    /// A percentage, or dollars for an amount off.
    var valueText = "25"
    var itemLabel = ""
    var headline = ""
    var subline = ""
    var bodyText = ""
    var minPurchaseText = ""
    var expiresInDays = 14
    var codePrefix = ""
    /// `both`, `online` or `instore`.
    var redemptionMode = "both"
    var writesOwnFinePrint = false
    var finePrintText = ""

    // MARK: Audience

    var locations: [BusinessLocationDTO] = []
    /// Nil until the person picks one: the server uses the business's main location.
    var locationId: String?
    /// `radius`, `zipcodes`, or `own_customers` for a customer note.
    var audienceMode = "radius"
    var radiusMiles: Double = 2
    var zipText = ""
    /// Nil until the person picks one: all verified homes.
    var segment: String?
    var estimate: MailReachEstimateDTO?
    var isEstimating = false
    var estimateError: String?

    // MARK: Budget and delivery

    /// "50", "100", "200" or "custom".
    var budgetChoice = "100"
    var customBudgetText = ""
    var deliversNextRound = true
    var deliverDate: Date

    // MARK: Run

    /// The saved draft's id, once there is one.
    var campaignId: String?
    /// The saved draft can be launched (its area is over the privacy floor).
    var savedCanLaunch = true
    /// The payment sheet was opened for this campaign: what was approved is locked.
    var fundingStarted = false
    var isWorking = false
    var errorMessage: String?
    /// A calm line that isn't an error ("No payment was taken").
    var quietNote: String?
    var outcome: Outcome?
    /// Something was saved or sent: the list reads again when the sheet closes.
    var didChange = false
    /// The switch went off for this account: the sheet closes.
    var isUnavailable = false

    @ObservationIgnored var estimateTask: Task<Void, Never>?
    @ObservationIgnored var pricePerReadFallback = 20
    /// A draft opened again whose two-for-one or free item the server already holds.
    @ObservationIgnored var savedDiscountType: String?
    @ObservationIgnored var sentOwnFinePrint = false
    /// One id per composer session: the same id returns the same payment sheet.
    let clientRequestId = String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(64))

    let api: APIClient
    let checkout: CheckoutCoordinator

    init(
        businessId: String,
        businessName: String,
        isVerified: Bool,
        draft: MailCampaignDTO? = nil,
        api: APIClient = .shared,
        checkout: CheckoutCoordinator = CheckoutCoordinator()
    ) {
        self.businessId = businessId
        self.businessName = businessName
        self.isVerified = isVerified
        self.api = api
        self.checkout = checkout
        deliverDate = Self.tomorrow()
        if let draft { prefill(from: draft) }
    }

    static func tomorrow(from now: Date = Date()) -> Date {
        let start = Calendar.current.startOfDay(for: now)
        return Calendar.current.date(byAdding: .day, value: 1, to: start) ?? now.addingTimeInterval(86400)
    }

    // MARK: - Derived

    var isNote: Bool {
        format == "customer_note"
    }

    var isCoupon: Bool {
        format == "coupon"
    }

    var isEditingDraft: Bool {
        campaignId != nil
    }

    var pricePerReadCents: Int {
        let price = estimate?.pantopus?.pricePerReadCents ?? pricePerReadFallback
        return price > 0 ? price : 20
    }

    /// The chosen budget in cents; nil while a custom amount isn't from $25 to $5,000.
    var budgetCents: Int? {
        let cents: Int? = switch budgetChoice {
        case "50": 5000
        case "100": 10000
        case "200": 20000
        default: MailOffersFormat.cents(fromDollars: customBudgetText)
        }
        guard let cents, (Self.budgetMinCents...Self.budgetMaxCents).contains(cents) else { return nil }
        return cents
    }

    func reads(forCents cents: Int) -> Int {
        cents / pricePerReadCents
    }

    /// Up to five five-digit ZIP codes from what was typed.
    var zipcodes: [String] {
        var seen: [String] = []
        for piece in zipText.split(whereSeparator: { $0 == "," || $0.isWhitespace }) {
            let zip = String(piece)
            if Self.isZip(zip), !seen.contains(zip) { seen.append(zip) }
        }
        return Array(seen.prefix(5))
    }

    static func isZip(_ text: String) -> Bool {
        text.count == 5 && text.allSatisfy { $0.isASCII && $0.isNumber }
    }

    /// What is wrong with the ZIP codes as typed; nil when they can be sent.
    var zipProblem: String? {
        guard audienceMode == "zipcodes" else { return nil }
        let pieces = zipText.split(whereSeparator: { $0 == "," || $0.isWhitespace }).map(String.init)
        if pieces.isEmpty { return "Type one to five ZIP codes, separated by commas." }
        if pieces.contains(where: { !Self.isZip($0) }) { return "A ZIP code is five digits." }
        if pieces.count > 5 { return "Choose up to five ZIP codes." }
        return nil
    }

    /// What is missing on the words step; nil when it can go on.
    var offerProblem: String? {
        if headline.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Write a headline." }
        guard isCoupon else { return nil }
        switch discountType {
        case "percentage":
            guard let percent = Int(valueText.trimmingCharacters(in: .whitespaces)), (1...100).contains(percent) else {
                return "A percentage is a whole number from 1 to 100."
            }
        case "fixed":
            guard let cents = MailOffersFormat.cents(fromDollars: valueText), cents >= 50 else {
                return "An amount off is $0.50 or more."
            }
        default:
            let keepsSaved = isEditingDraft && savedDiscountType == discountType
            if itemLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !keepsSaved {
                return "Say which item the offer is for."
            }
        }
        let prefix = codePrefix.trimmingCharacters(in: .whitespaces)
        if !prefix.isEmpty, prefix.count < 2 { return "A code prefix is 2 to 8 letters or numbers." }
        if !minPurchaseText.trimmingCharacters(in: .whitespaces).isEmpty, MailOffersFormat.cents(fromDollars: minPurchaseText) == nil {
            return "A minimum purchase is a dollar amount."
        }
        if writesOwnFinePrint, finePrintText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "Write your fine print, or let Pantopus write it."
        }
        return nil
    }

    /// A quiet line under the button saying why it is off.
    var hint: String? {
        switch step {
        case .format: nil
        case .offer: offerProblem
        case .audience: isNote ? nil : zipProblem
        case .budget: !isNote && budgetCents == nil ? "A budget is from $25 to $5,000." : nil
        }
    }

    var canContinue: Bool {
        guard !isWorking else { return false }
        switch step {
        case .format:
            return true
        case .offer:
            return offerProblem == nil
        case .audience:
            guard let estimate else { return false }
            if isNote { return estimate.canLaunch }
            return !isEstimating && zipProblem == nil && !estimate.belowFloor && estimate.canLaunch
        case .budget:
            return isNote || budgetCents != nil
        }
    }

    var primaryTitle: String {
        switch step {
        case .format, .offer, .audience:
            return "Next"
        case .budget:
            if isNote { return "Schedule free note for the next 7:00 AM round" }
            guard let cents = budgetCents else { return "Fund & schedule 7:00 AM delivery" }
            return "Fund \(MailOffersFormat.dollars(cents: cents)) & schedule 7:00 AM delivery"
        }
    }

    // MARK: - Choices

    func selectFormat(_ chosen: String) {
        guard chosen != format else { return }
        format = chosen
        estimate = nil
        estimateError = nil
        if chosen == "customer_note" {
            audienceMode = "own_customers"
        } else if audienceMode == "own_customers" {
            audienceMode = "radius"
        }
    }

    /// Keeps what was typed inside the server's limits.
    func tidyFields() {
        clamp(\.headline, to: Self.headlineLimit)
        clamp(\.subline, to: Self.sublineLimit)
        clamp(\.bodyText, to: Self.bodyLimit)
        clamp(\.finePrintText, to: Self.finePrintLimit)
        clamp(\.itemLabel, to: 48)
        let prefix = String(codePrefix.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(8))
        if prefix != codePrefix { codePrefix = prefix }
    }

    private func clamp(_ path: ReferenceWritableKeyPath<MailCampaignComposerViewModel, String>, to limit: Int) {
        if self[keyPath: path].count > limit { self[keyPath: path] = String(self[keyPath: path].prefix(limit)) }
    }
}
