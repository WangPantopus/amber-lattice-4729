//
//  MailCampaignComposerViewModel.swift
//  Pantopus
//
//  The "Send local mail" composer (Wave E, Surface 1): format, offer, audience, then budget and checkout. This file
//  holds what the person chose; `+Checks` says what is still missing, `+Draft` turns it into the request, the ticket
//  preview and the fine print, `+Prefill` opens a saved campaign again, and `+Actions` and `+Media` talk to the server
//  (reach, saving the draft, funding, the free note, the photo and the order targets).
//
//  Reach, reads, the paper comparison and every refund are the server's. The app only turns typed dollars into cents.
//

import Foundation
import Observation

enum MailComposerStep: Int, CaseIterable {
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
    enum Outcome: Equatable {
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
    /// The least a small area can be funded with; its own least is the server's (`budgetMinCents`).
    static let budgetFloorCents = 500
    static let budgetMaxCents = 500_000
    /// What is offered while the server names no budgets for the area.
    static let usualBudgets = [5000, 10000, 20000]
    static let headlineLimit = 48
    static let sublineLimit = 72
    static let bodyLimit = 600
    static let finePrintLimit = 400
    static let ctaLabelLimit = 32
    /// The server's presets for a coupon's last day, in days after delivery.
    static let expiryPresets = [7, 14, 30]
    /// A custom last day is at most this many days after the delivery morning.
    static let expiryMaxDays = 89

    /// A saved campaign being read again before its fields can be shown.
    enum Prefill: Equatable {
        case ready
        case loading
        case failed(message: String)
    }

    let businessId: String
    let businessName: String
    let isVerified: Bool

    var step: MailComposerStep = .format

    // MARK: Format and words

    /// What the business wants from it (a goal's key): it only chooses what is offered first.
    var goal: String?
    /// "Sell what I have left" (MailComposerRemaining.swift): asked for an item, the item, and whether one was ever chosen.
    var isChoosingItem = false
    var sellItemId: String?
    var hadSellItem = false
    var itemHeadline: String?
    var pausesWhenSoldOut = true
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
    /// "Custom date" is chosen: `expiresOnDate` is sent instead of `expiresInDays`.
    var usesCustomExpiry = false
    var expiresOnDate: Date
    var codePrefix = ""
    /// `both`, `online` or `instore`, as picked; what is sent is `couponMode`.
    var redemptionMode = "both"
    var writesOwnFinePrint = false
    var finePrintText = ""
    /// The uploaded photo's address; nil for none.
    var heroImageURL: String?
    var isUploadingPhoto = false
    var photoError: String?
    /// A postcard's or a note's button: both empty for none.
    var ctaLabel = ""
    var ctaURL = ""
    /// What "Order on Pantopus" can open, the counter first; empty until read (or when the read failed).
    var orderTargets: [MailOrderTargetOptionDTO] = []
    /// The chosen target's `id` ("type:targetId"); nil is the first one.
    var orderTargetKey: String?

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

    /// A budget offered, in whole dollars, or "custom".
    var budgetChoice = "100"
    /// They chose a budget (or opened a campaign that has one): it is never changed for them.
    var hasPickedBudget = false
    var customBudgetText = ""
    var deliversNextRound = true
    var deliverDate: Date

    // MARK: The server's help

    var help: MailComposerHelpDTO?
    /// What the saved draft is likely to do, and what to know before paying.
    var forecast: MailForecastDTO?
    var forecastFailed = false
    /// The save a forecast is waiting for; paying waits for it too.
    @ObservationIgnored var forecastSave: Task<Bool, Never>?
    /// This person may open the ordering settings from a check.
    var setsOrdering = false

    // MARK: Run

    /// The saved draft's id, once there is one.
    var campaignId: String?
    var prefill: Prefill = .ready
    /// The saved draft can be launched (its area is over the privacy floor).
    var savedCanLaunch = true
    /// The payment sheet was opened for this campaign: what was approved is locked.
    var fundingStarted = false
    /// For a draft a results page made: what is different from the campaign it came from, or what to change in it.
    var madeFrom: (said: String, step: MailComposerStep)?
    var isWorking = false
    var errorMessage: String?
    /// A calm line that isn't an error ("No payment was taken").
    var quietNote: String?
    var outcome: Outcome?
    /// Something was saved or sent: the list reads again when the sheet closes.
    var didChange = false
    /// The switch went off for this account: the sheet closes.
    var isUnavailable = false
    /// What the composer held when it opened, or was last saved: anything else is asked about before it is closed.
    var keptAnswers: [String] = []

    @ObservationIgnored var estimateTask: Task<Void, Never>?
    @ObservationIgnored var pricePerReadFallback = 20
    /// A draft opened again whose two-for-one or free item the server already holds.
    @ObservationIgnored var savedDiscountType: String?
    /// The order target a reopened draft holds, sent as it is while the list can't be read.
    @ObservationIgnored var savedOrderTarget: MailCampaignInput.Offer.OrderTarget?
    @ObservationIgnored var orderTargetsRequested = false
    /// One id per composer session: the same id returns the same payment sheet.
    let clientRequestId = String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(64))

    let api: APIClient
    let checkout: CheckoutCoordinator

    init(
        businessId: String,
        businessName: String,
        isVerified: Bool,
        draft: MailCampaignDTO? = nil,
        startsAs: String? = nil,
        opensOn: MailComposerStep? = nil,
        api: APIClient = .shared,
        checkout: CheckoutCoordinator = CheckoutCoordinator()
    ) {
        self.businessId = businessId
        self.businessName = businessName
        self.isVerified = isVerified
        self.api = api
        self.checkout = checkout
        deliverDate = Self.tomorrow()
        expiresOnDate = Calendar.current.date(byAdding: .day, value: 15, to: Calendar.current.startOfDay(for: Date())) ?? Date()
        if let startsAs, draft == nil { format = startsAs }
        if let draft { startReopening(draft) }
        if let opensOn, !fundingStarted { step = opensOn }
        keepAnswers()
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

    /// The least this area can be funded with: what its homes can cost, from $5 and never more than $25.
    var budgetMinCents: Int {
        estimate?.pantopus?.minBudgetCents ?? 2500
    }

    /// The budgets offered for this area, smallest first.
    var budgetChoices: [Int] {
        guard let choices = estimate?.pantopus?.budgetChoicesCents, !choices.isEmpty else { return Self.usualBudgets }
        return choices
    }

    /// "$6 to $5,000".
    var budgetRangeText: String {
        "\(MailOffersFormat.shortDollars(cents: budgetMinCents)) to $5,000"
    }

    /// The chosen budget in cents; nil while it isn't one this area can be funded with.
    var budgetCents: Int? {
        let cents = budgetChoice == "custom"
            ? MailOffersFormat.cents(fromDollars: customBudgetText)
            : Int(budgetChoice).map { $0 * 100 }
        guard let cents, (budgetMinCents...Self.budgetMaxCents).contains(cents) else { return nil }
        return cents
    }

    func pickBudget(_ choice: String) {
        hasPickedBudget = true
        budgetChoice = choice
    }

    /// Until they choose one, the budget follows the area: what covers every home in a small one, $100 in any other.
    func offerAreaBudget() {
        guard !hasPickedBudget, !fundingStarted, let area = estimate?.pantopus, area.budgetChoicesCents != nil,
              let most = area.maxBudgetCents else { return }
        let choice = most < Self.usualBudgets[0] ? "\(max(most, budgetMinCents) / 100)" : "100"
        guard choice != budgetChoice else { return }
        // Offering it is nothing of theirs to lose.
        let untouched = !hasUnsavedAnswers
        budgetChoice = choice
        if untouched { keepAnswers() }
    }

    func reads(forCents cents: Int) -> Int {
        cents / pricePerReadCents
    }

    /// A quiet line under the button saying why it is off.
    var hint: String? {
        switch step {
        case .format: isChoosingItem && sellItemId == nil ? "Choose what you have left." : nil
        case .offer: offerProblem
        case .audience: isNote ? nil : zipProblem
        case .budget: !isNote && budgetCents == nil ? "A budget here is from \(budgetRangeText)." : nil
        }
    }

    var canContinue: Bool {
        guard !isWorking, prefill == .ready else { return false }
        switch step {
        case .format:
            return !isChoosingItem || sellItemId != nil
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
        // Picking a format is nothing to lose by itself.
        let untouched = campaignId == nil && !hasUnsavedAnswers
        defer { if untouched { keepAnswers() } }
        format = chosen
        // "We're closed [day]" is a notice's, never a coupon's.
        if chosen == "coupon", help?.notices.contains(where: isStarted) == true {
            headline = ""
            bodyText = ""
            ctaLabel = ""
            ctaURL = ""
        }
        estimate = nil
        estimateError = nil
        if chosen == "customer_note" {
            audienceMode = "own_customers"
        } else if audienceMode == "own_customers" {
            audienceMode = "radius"
        }
        matchSellItemToFormat()
    }

    /// Keeps what was typed inside the server's limits.
    func tidyFields() {
        clamp(\.headline, to: Self.headlineLimit)
        clamp(\.subline, to: Self.sublineLimit)
        clamp(\.bodyText, to: Self.bodyLimit)
        clamp(\.finePrintText, to: Self.finePrintLimit)
        clamp(\.itemLabel, to: 48)
        clamp(\.ctaLabel, to: Self.ctaLabelLimit)
        let prefix = String(codePrefix.uppercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(8))
        if prefix != codePrefix { codePrefix = prefix }
    }

    private func clamp(_ path: ReferenceWritableKeyPath<MailCampaignComposerViewModel, String>, to limit: Int) {
        if self[keyPath: path].count > limit { self[keyPath: path] = String(self[keyPath: path].prefix(limit)) }
    }
}
