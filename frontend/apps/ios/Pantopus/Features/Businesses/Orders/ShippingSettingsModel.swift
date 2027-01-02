//
//  ShippingSettingsModel.swift
//  Pantopus
//
//  What a shop sends by a carrier, in its ordering settings: whether it is on, what it costs, from when it is free and how soon
//  it leaves. What stands in the way of turning it on, and every sum, is the server's.
//

import Observation
import SwiftUI

/// What a message on the page can be about, by the server's own names.
enum ShippingSettingsField: String, Hashable {
    case enabled
    case fee = "fee_cents"
    case line = "free_from_cents"
    case days = "leaves_within_days"
    /// Nothing on the page in particular.
    case save

    /// Decides what somebody is charged: for whoever manages the money.
    var isMoney: Bool {
        [.enabled, .fee, .line].contains(self)
    }
}

/// The page's answers, as they are typed.
struct ShippingSettingsDraft: Equatable {
    /// The switch and the amounts are typed as delivery's are.
    var amounts = DeliverySettingsDraft()
    var days = 2

    init() {}

    init(_ saved: ShippingSettingsDTO) {
        amounts.isOn = saved.enabled
        amounts.fee = saved.feeCents.map(BusinessMoneyFormat.money) ?? ""
        // Nothing is chosen for a line that wasn't saved right.
        if !saved.wrong.contains(ShippingSettingsField.line.rawValue) { amounts.takeLine(saved.freeFromCents) }
        days = saved.leavesWithinDays ?? 2
    }
}

@Observable
@MainActor
final class ShippingSettingsModel {
    struct Problem: Equatable {
        let field: ShippingSettingsField
        let text: String
    }

    let businessId: String
    private(set) var state: DeliverySettingsModel.State = .loading
    private(set) var settings: CommerceSettingsDTO?
    /// As the server has it.
    private(set) var saved: ShippingSettingsDTO?
    private(set) var draft = ShippingSettingsDraft()
    private(set) var problems: [Problem] = []
    /// Counted, so that the same refusal twice is shown twice.
    private(set) var refusals = 0
    private(set) var isSaving = false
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
        saved = answer.shipping
    }

    /// The page opens on what is saved now, never on what was typed the last time.
    func open() async {
        reads += 1
        let mine = reads
        state = .loading
        problems = []
        toast = nil
        do {
            let answer = try await read()
            guard mine == reads else { return }
            guard let shipping = answer.shipping else {
                state = .failed(message: Self.unread)
                return
            }
            settings = answer.settings
            take(shipping)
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
        if let saved { draft = ShippingSettingsDraft(saved) }
    }

    private static let unread = "We couldn\u{2019}t load your shipping settings."

    private func read() async throws -> ShippingSettingsResponse {
        try await StorefrontAPI.send(StorefrontEndpoints.settings(businessId: businessId), api: api)
    }

    private func take(_ shipping: ShippingSettingsDTO) {
        saved = shipping
        draft = ShippingSettingsDraft(shipping)
    }

    /// The items were chosen: what stands in the way may be over with them. What is being typed stays as it is.
    func shippedSaved(_ items: DeliverySettingsDTO.Items?) async {
        saved?.items = items
        guard let answer = try? await read(), let shipping = answer.shipping, !isSaving else { return }
        saved = saved?.with(standing: shipping)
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

    func mayChange(_ field: ShippingSettingsField) -> Bool {
        field.isMoney ? canEditMoney : canEdit
    }

    var hasChanges: Bool {
        guard state == .loaded, let saved else { return false }
        return draft != ShippingSettingsDraft(saved)
    }

    /// The way in stands in the ordering settings once a shop can have shipping, as delivery's does.
    var wayIn: String? {
        guard canEdit, let saved, saved.canTurnOn || saved.enabled else { return nil }
        if saved.ships { return "On. What you charge, when it leaves and what you ship." }
        guard saved.enabled else { return "Off. Choose what you charge, when it leaves and what you ship." }
        return "On, but customers can\u{2019}t get it right now. See why."
    }

    // MARK: - Typing

    func change(_ field: ShippingSettingsField, _ edit: (inout ShippingSettingsDraft) -> Void) {
        edit(&draft)
        problems.removeAll { $0.field == field }
    }

    /// "5" becomes "$5.00" once its box is left.
    func tidy(_ field: ShippingSettingsField) {
        switch field {
        case .fee: draft.amounts.fee = Self.tidied(draft.amounts.fee)
        case .line: draft.amounts.other = Self.tidied(draft.amounts.other)
        default: break
        }
    }

    private static func tidied(_ typed: String) -> String {
        DeliverySettingsWords.cents(typed).map(BusinessMoneyFormat.money) ?? typed
    }

    /// The amounts for the example; nil while one of them is no amount.
    var exampleAsk: DeliveryExampleAsk? {
        guard let fee = draft.amounts.feeCents, fee <= Self.feeMost, let line = draft.amounts.lineLimit else { return nil }
        return DeliveryExampleAsk(feeCents: fee, freeFrom: line, minOrder: .off, isShipping: true)
    }

    private func isWrong(_ field: ShippingSettingsField) -> Bool {
        saved?.wrong.contains(field.rawValue) == true
    }

    /// What is said under a field.
    func said(_ field: ShippingSettingsField) -> String? {
        if let problem = problems.first(where: { $0.field == field }) { return problem.text }
        let isAsked = field != .enabled && isWrong(field) && mayChange(field)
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
        guard patch != ShippingSettingsPatch() else {
            toast = ToastMessage(text: "Saved.", kind: .success)
            return
        }
        isSaving = true
        defer { isSaving = false }
        reads += 1
        do {
            let answer: ShippingSettingsResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.updateShipping(businessId: businessId, patch: patch), api: api
            )
            settings = answer.settings
            if let shipping = answer.shipping { take(shipping) }
            toast = ToastMessage(text: answer.shipping?.ships == true ? "Saved. You ship now." : "Saved.", kind: .success)
        } catch {
            let failure = error as? StorefrontFailure
            let name = failure?.refusal?.field.map { $0.replacingOccurrences(of: "shipping.", with: "") }
            let fallback = "Couldn\u{2019}t save that. Try again."
            let field = name.flatMap(ShippingSettingsField.init(rawValue:)) ?? .save
            show([Problem(field: field, text: failure.map { BusinessOrdersViewModel.words(for: $0, or: fallback) } ?? fallback)])
        }
    }

    private func show(_ found: [Problem]) {
        problems = found
        refusals += 1
    }

    /// What can't be saved as it is typed, in the order of the page.
    private func check() -> [Problem] {
        var found: [Problem] = []
        guard canEditMoney else { return found }
        if draft.amounts.feeCents.map({ $0 > Self.feeMost }) ?? true {
            found.append(Problem(field: .fee, text: "Enter $0 to $100, like 6.99."))
        }
        let isNoLine = switch draft.amounts.lineLimit {
        case nil: true
        case .off: false
        case let .cents(cents): cents > Self.lineMost
        }
        if isNoLine {
            let text = draft.amounts.line == nil ? "Choose when shipping is free, or Never." : "Enter an amount up to $10,000."
            found.append(Problem(field: .line, text: text))
        }
        return found
    }

    /// Only what changed: something a colleague just changed isn't put back. The first time all of it, as it stands on the page.
    private func changes(from saved: ShippingSettingsDTO) -> ShippingSettingsPatch {
        let before = ShippingSettingsDraft(saved)
        func sent<Value>(_ field: ShippingSettingsField, _ value: Value?, isSame: Bool) -> Value? {
            guard mayChange(field) else { return nil }
            return saved.unset.contains(field.rawValue) || isWrong(field) || !isSame ? value : nil
        }
        let typed = draft.amounts
        var patch = ShippingSettingsPatch()
        patch.enabled = sent(.enabled, typed.isOn, isSame: typed.isOn == before.amounts.isOn)
        patch.feeCents = sent(.fee, typed.feeCents, isSame: typed.feeCents == saved.feeCents)
        patch.freeFrom = sent(.line, typed.lineLimit, isSame: typed.lineLimit == before.amounts.lineLimit)
        patch.leavesWithinDays = sent(.days, draft.days, isSame: draft.days == saved.leavesWithinDays)
        return patch
    }
}
