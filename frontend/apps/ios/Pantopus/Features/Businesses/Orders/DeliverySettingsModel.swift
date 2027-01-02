//
//  DeliverySettingsModel.swift
//  Pantopus
//
//  A shop's own delivery in its ordering settings: whether it is on, what it costs, how far, when, and whether every order is
//  sealed. What stands in the way of turning it on, and every sum, is the server's.
//

import Observation
import SwiftUI

/// What a message on the page can be about, by the server's own names.
enum DeliverySettingsField: String, Hashable {
    case enabled
    case fee = "fee_cents"
    case line = "free_from_cents"
    case least = "min_order_cents"
    case miles = "max_miles"
    case times
    case notice = "notice_minutes"
    case seal
    /// Chosen in a sheet of their own.
    case items
    /// Nothing on the page in particular.
    case save

    /// Decides what somebody is charged: for whoever manages the money.
    var isMoney: Bool {
        [.enabled, .fee, .line, .least].contains(self)
    }
}

/// The page's answers, as they are typed.
struct DeliverySettingsDraft: Equatable {
    enum Line: Hashable {
        case from(Int)
        case never
        case other
    }

    static let lines = [3500, 5000, 7500]

    var isOn = false
    var fee = ""
    var miles = ""
    var least = ""
    var times: [DeliveryHoursDTO] = []
    var notice = 1440
    var seals = false
    /// Nil for a line that wasn't saved right: nothing is chosen for them.
    var line: Line?
    /// The amount beside "Other".
    var other = ""

    init() {}

    init(_ saved: DeliverySettingsDTO) {
        let money = { (cents: Int?) in cents.map(BusinessMoneyFormat.money) ?? "" }
        isOn = saved.enabled
        fee = money(saved.feeCents)
        miles = saved.maxMiles.map(String.init) ?? ""
        least = money(saved.minOrderCents)
        times = saved.times
        notice = saved.noticeMinutes ?? 1440
        seals = saved.seal
        guard !saved.wrong.contains(DeliverySettingsField.line.rawValue) else { return }
        takeLine(saved.freeFromCents)
    }

    /// The line as it is saved; nil is "never". Shipping's page types its line the same way.
    mutating func takeLine(_ cents: Int?) {
        guard let cents else {
            line = .never
            return
        }
        line = Self.lines.contains(cents) ? .from(cents) : .other
        if line == .other { other = BusinessMoneyFormat.money(cents) }
    }

    /// Nil while what is typed is no amount.
    var feeCents: Int? {
        DeliverySettingsWords.cents(fee)
    }

    var leastLimit: DeliveryLimit? {
        least.trimmingCharacters(in: .whitespaces).isEmpty ? .off : Self.limit(least)
    }

    var lineLimit: DeliveryLimit? {
        switch line {
        case let .from(cents): .cents(cents)
        case .never: .off
        case .other: Self.limit(other)
        case nil: nil
        }
    }

    /// The same days, in whatever order they were chosen, are the same answer.
    var byDay: DeliverySettingsDraft {
        var sorted = self
        sorted.times.sort { $0.day < $1.day }
        return sorted
    }

    var milesCount: Int? {
        Int(miles.trimmingCharacters(in: .whitespaces)).flatMap { (1...50).contains($0) ? $0 : nil }
    }

    /// Nothing can be "free from $0.00": that is another answer.
    private static func limit(_ typed: String) -> DeliveryLimit? {
        DeliverySettingsWords.cents(typed).flatMap { $0 > 0 ? .cents($0) : nil }
    }
}

@Observable
@MainActor
final class DeliverySettingsModel {
    enum State: Equatable {
        case loading
        case loaded
        case failed(message: String)
    }

    struct Problem: Equatable {
        let field: DeliverySettingsField
        let text: String
    }

    let businessId: String
    private(set) var state: State = .loading
    private(set) var settings: CommerceSettingsDTO?
    /// As the server has it.
    private(set) var saved: DeliverySettingsDTO?
    private(set) var draft = DeliverySettingsDraft()
    private(set) var problems: [Problem] = []
    /// Counted, so that the same refusal twice is shown twice.
    private(set) var refusals = 0
    private(set) var isSaving = false
    var showsDays = false
    var toast: ToastMessage?
    private let api: APIClient
    /// The newest read counts: a late answer never replaces what is being typed.
    private var reads = 0

    private static let feeMost = 10000
    private static let lineMost = 1_000_000

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    // MARK: - Reading

    /// For the way in from the ordering settings, which says whether it is on. Without an answer there is no way in.
    func look() async {
        reads += 1
        let mine = reads
        guard let answer = try? await read(), mine == reads else { return }
        settings = answer.settings
        saved = answer.delivery
    }

    /// The page opens on what is saved now, never on what was typed the last time.
    func open() async {
        reads += 1
        let mine = reads
        state = .loading
        problems = []
        showsDays = false
        toast = nil
        do {
            let answer = try await read()
            guard mine == reads else { return }
            guard let delivery = answer.delivery else {
                state = .failed(message: Self.unread)
                return
            }
            settings = answer.settings
            take(delivery)
            state = .loaded
        } catch is CancellationError {
        } catch {
            guard mine == reads else { return }
            state = .failed(message: (error as? StorefrontFailure)?.message(or: Self.unread) ?? Self.unread)
        }
    }

    /// The page comes up with what is saved now, not with what it showed the last time.
    func willOpen() {
        state = .loading
    }

    /// The page was left: nothing typed there is held any more. It keeps its looks while it slides away.
    func leave() {
        reads += 1
        problems = []
        if let saved { draft = DeliverySettingsDraft(saved) }
    }

    private static let unread = "We couldn\u{2019}t load your delivery settings."

    private func read() async throws -> DeliverySettingsResponse {
        try await StorefrontAPI.send(StorefrontEndpoints.settings(businessId: businessId), api: api)
    }

    private func take(_ delivery: DeliverySettingsDTO) {
        saved = delivery
        draft = DeliverySettingsDraft(delivery)
    }

    /// The items were chosen: what stands in the way may be over with them. What is being typed stays as it is.
    func broughtSaved(_ items: DeliverySettingsDTO.Items?) async {
        saved?.items = items
        guard let answer = try? await read(), let delivery = answer.delivery, !isSaving else { return }
        // Only what isn't typed here moves; a colleague's own change is met when this one is saved.
        saved = saved?.with(standing: delivery)
    }

    // MARK: - What may be done

    var canEdit: Bool {
        settings?.canEdit == true
    }

    var canEditMoney: Bool {
        canEdit && settings?.canEditMoney == true
    }

    /// While it was on, it can always be turned off, and on again before that is saved.
    var canSwitch: Bool {
        canEditMoney && (saved?.canTurnOn == true || saved?.enabled == true)
    }

    func mayChange(_ field: DeliverySettingsField) -> Bool {
        field.isMoney ? canEditMoney : canEdit
    }

    var hasChanges: Bool {
        guard state == .loaded, let saved else { return false }
        return draft.byDay != DeliverySettingsDraft(saved).byDay
    }

    /// The way in stands in the ordering settings once a shop can have delivery, as on the web.
    var wayIn: String? {
        guard canEdit, let saved, saved.canTurnOn || saved.enabled else { return nil }
        if saved.delivers { return "On. What you charge, how far and when." }
        guard saved.enabled else { return "Off. Choose what you charge, how far and when." }
        return "On, but customers can\u{2019}t get it right now. See why."
    }

    // MARK: - Typing

    func change(_ field: DeliverySettingsField, _ edit: (inout DeliverySettingsDraft) -> Void) {
        edit(&draft)
        problems.removeAll { $0.field == field }
    }

    /// "5" becomes "$5.00" once its box is left.
    func tidy(_ field: DeliverySettingsField) {
        switch field {
        case .fee: draft.fee = Self.tidied(draft.fee)
        case .least: draft.least = Self.tidied(draft.least)
        case .line: draft.other = Self.tidied(draft.other)
        default: break
        }
    }

    private static func tidied(_ typed: String) -> String {
        DeliverySettingsWords.cents(typed).map(BusinessMoneyFormat.money) ?? typed
    }

    /// The amounts for the example; nil while one of them is no amount.
    var exampleAsk: DeliveryExampleAsk? {
        guard let fee = draft.feeCents, fee <= Self.feeMost, let line = lineLimit, let least = leastLimit else { return nil }
        return DeliveryExampleAsk(feeCents: fee, freeFrom: line, minOrder: least)
    }

    /// An empty box says "none", but not where what was saved isn't right: that is chosen again.
    private var leastLimit: DeliveryLimit? {
        let limit = draft.leastLimit
        return limit == .off && isWrong(.least) ? nil : limit
    }

    private var lineLimit: DeliveryLimit? {
        draft.lineLimit
    }

    private func isWrong(_ field: DeliverySettingsField) -> Bool {
        saved?.wrong.contains(field.rawValue) == true
    }

    /// What is said under a field.
    func said(_ field: DeliverySettingsField) -> String? {
        if let problem = problems.first(where: { $0.field == field }) { return problem.text }
        let isAsked = field != .enabled && field != .seal && isWrong(field) && mayChange(field)
        return isAsked ? "This wasn\u{2019}t saved right. Choose it again." : nil
    }

    /// The reason beside the switch: a refusal of it, or why it can't be turned on, or why nobody can get it.
    var switchNote: String? {
        said(.enabled) ?? saved?.whyNot
    }

    // MARK: - Saving

    func save() async {
        guard canEdit, !isSaving, let saved else { return }
        let found = check()
        guard found.isEmpty else {
            show(found)
            return
        }
        problems = []
        let patch = changes(from: saved)
        guard patch != DeliverySettingsPatch() else {
            toast = ToastMessage(text: "Saved.", kind: .success)
            return
        }
        isSaving = true
        defer { isSaving = false }
        reads += 1
        do {
            let answer: DeliverySettingsResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.updateDelivery(businessId: businessId, patch: patch), api: api
            )
            settings = answer.settings
            if let delivery = answer.delivery { take(delivery) }
            showsDays = false
            toast = ToastMessage(text: answer.delivery?.delivers == true ? "Saved. You deliver now." : "Saved.", kind: .success)
        } catch {
            let failure = error as? StorefrontFailure
            let name = failure?.refusal?.field.map { $0.replacingOccurrences(of: "delivery.", with: "") }
            let fallback = "Couldn\u{2019}t save that. Try again."
            let field = name.flatMap(DeliverySettingsField.init(rawValue:)) ?? .save
            show([Problem(field: field, text: failure.map { BusinessOrdersViewModel.words(for: $0, or: fallback) } ?? fallback)])
        }
    }

    private func show(_ found: [Problem]) {
        problems = found
        if found.contains(where: { $0.field == .times }) { showsDays = true }
        refusals += 1
    }

    /// What can't be saved as it is typed, in the order of the page.
    private func check() -> [Problem] {
        var found: [Problem] = []
        if canEditMoney, draft.feeCents.map({ $0 > Self.feeMost }) ?? true {
            found.append(Problem(field: .fee, text: "Enter $0 to $100, like 5.00."))
        }
        if draft.milesCount == nil { found.append(Problem(field: .miles, text: "Enter 1 to 50 whole miles.")) }
        if canEditMoney, Self.isTooMuch(leastLimit) {
            found.append(Problem(field: .least, text: "Enter an amount up to $10,000, or leave it empty."))
        }
        if let upside = DeliverySettingsWords.week.first(where: { day in
            draft.times.contains { $0.day == day.day && $0.from >= $0.to }
        }) {
            found.append(Problem(field: .times, text: "Let \(upside.name) end later than it starts."))
        } else if draft.isOn, draft.times.isEmpty {
            found.append(Problem(field: .times, text: "Choose at least one day."))
        }
        if canEditMoney, Self.isTooMuch(lineLimit) {
            let text = draft.line == nil ? "Choose when delivery is free, or Never." : "Enter an amount up to $10,000."
            found.append(Problem(field: .line, text: text))
        }
        return found
    }

    /// No amount at all, or more than the server takes.
    private static func isTooMuch(_ limit: DeliveryLimit?) -> Bool {
        switch limit {
        case nil: true
        case .off: false
        case let .cents(cents): cents > lineMost
        }
    }

    /// Only what changed: something a colleague just changed isn't put back. The first time all of it, as it stands on the page.
    private func changes(from saved: DeliverySettingsDTO) -> DeliverySettingsPatch {
        let before = DeliverySettingsDraft(saved)
        func sent<Value>(_ field: DeliverySettingsField, _ value: Value?, isSame: Bool) -> Value? {
            guard mayChange(field) else { return nil }
            return saved.unset.contains(field.rawValue) || isWrong(field) || !isSame ? value : nil
        }
        var patch = DeliverySettingsPatch()
        patch.enabled = sent(.enabled, draft.isOn, isSame: draft.isOn == before.isOn)
        patch.feeCents = sent(.fee, draft.feeCents, isSame: draft.feeCents == saved.feeCents)
        patch.freeFrom = sent(.line, lineLimit, isSame: lineLimit == before.lineLimit)
        patch.minOrder = sent(.least, leastLimit, isSame: leastLimit == before.leastLimit)
        patch.maxMiles = sent(.miles, draft.milesCount, isSame: draft.milesCount == saved.maxMiles)
        patch.times = sent(.times, draft.byDay.times, isSame: draft.byDay.times == before.byDay.times)
        patch.noticeMinutes = sent(.notice, draft.notice, isSame: draft.notice == saved.noticeMinutes)
        if saved.knowsSeal { patch.seal = sent(.seal, draft.seals, isSame: draft.seals == saved.seal) }
        return patch
    }
}
