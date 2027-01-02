//
//  ReturnSettingsModel.swift
//  Pantopus
//
//  Whether the shop takes things back, in its ordering settings: for how many days, who pays the postage, how it comes back,
//  where to, and which items can't. What customers read of it, and every refusal, is the server's.
//

import Observation
import SwiftUI

/// What a message on the page can be about, by the server's own names.
enum ReturnSettingsField: String, Hashable {
    case days, postage
    case byMail = "by_mail"
    case inPerson = "in_person"
    case location = "location_id"
    /// Nothing on the page in particular.
    case save
}

/// The page's answers, as they are picked.
struct ReturnSettingsDraft: Equatable {
    var days: Int?
    var postage = "customer"
    var byMail = false
    var inPerson = true
    var locationId: String?

    init() {}

    init(_ saved: ReturnSettingsDTO) {
        days = saved.days
        postage = saved.postage ?? "customer"
        byMail = saved.byMail
        inPerson = saved.inPerson
        // The only place is picked already.
        locationId = saved.locationId ?? (saved.places.count == 1 ? saved.places[0].id : nil)
    }
}

@Observable
@MainActor
final class ReturnSettingsModel {
    struct Problem: Equatable {
        let field: ReturnSettingsField
        let text: String
    }

    let businessId: String
    private(set) var state: DeliverySettingsModel.State = .loading
    private(set) var settings: CommerceSettingsDTO?
    /// As the server has it.
    private(set) var saved: ReturnSettingsDTO?
    private(set) var draft = ReturnSettingsDraft()
    private(set) var problem: Problem? {
        didSet {
            if let problem { AccessibilityNotification.Announcement(problem.text).post() }
        }
    }

    private(set) var isSaving = false
    var toast: ToastMessage?
    private let api: APIClient
    /// The newest read counts: a late answer never replaces what is being picked.
    private var reads = 0

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    // MARK: - Reading

    /// For the way in from the ordering settings. Without an answer there is no way in.
    func look() async {
        reads += 1
        let mine = reads
        guard let answer = try? await read(), mine == reads else { return }
        settings = answer.settings
        saved = answer.returns
    }

    /// The page opens on what is saved now.
    func open() async {
        reads += 1
        let mine = reads
        state = .loading
        problem = nil
        toast = nil
        do {
            let answer = try await read()
            guard mine == reads else { return }
            guard let returns = answer.returns else {
                state = .failed(message: Self.unread)
                return
            }
            settings = answer.settings
            take(returns)
            state = .loaded
        } catch is CancellationError {
        } catch {
            guard mine == reads else { return }
            state = .failed(message: (error as? StorefrontFailure)?.message(or: Self.unread) ?? Self.unread)
        }
    }

    func willOpen() {
        state = .loading
    }

    /// The page was left: nothing picked there is held any more.
    func leave() {
        reads += 1
        problem = nil
        if let saved { draft = ReturnSettingsDraft(saved) }
    }

    private static let unread = "We couldn\u{2019}t load your returns settings."

    private func read() async throws -> ReturnSettingsResponse {
        try await StorefrontAPI.send(StorefrontEndpoints.settings(businessId: businessId), api: api)
    }

    private func take(_ returns: ReturnSettingsDTO) {
        saved = returns
        draft = ReturnSettingsDraft(returns)
    }

    /// The items were chosen. What is being picked stays as it is.
    func itemsSaved(_ returns: ReturnSettingsDTO) {
        saved = returns
    }

    /// How customers read what is being picked, in the server's words.
    var customersRead: ReturnRuleDTO? {
        guard let days = draft.days else { return nil }
        return saved?.customersReadIf[days == 0 ? "0" : "\(days).\(draft.byMail ? draft.postage : "none")"]
    }

    // MARK: - What may be done

    var canEdit: Bool {
        settings?.canEdit == true
    }

    var canEditMoney: Bool {
        canEdit && settings?.canEditMoney == true
    }

    var hasChanges: Bool {
        guard state == .loaded, let saved else { return false }
        return draft != ReturnSettingsDraft(saved)
    }

    var wayIn: String? {
        guard canEdit, let saved else { return nil }
        return switch saved.days {
        case nil: "Not chosen yet"
        case 0: "No returns"
        case let days?: "Within \(days) days"
        }
    }

    // MARK: - Picking and saving

    func change(_ field: ReturnSettingsField, _ edit: (inout ReturnSettingsDraft) -> Void) {
        edit(&draft)
        if problem?.field == field || problem?.field == .save { problem = nil }
    }

    func said(_ field: ReturnSettingsField) -> String? {
        problem?.field == field ? problem?.text : nil
    }

    func save() async {
        guard canEditMoney, !isSaving else { return }
        guard let days = draft.days else {
            problem = Problem(field: .days, text: "Choose no returns, 14 days or 30 days.")
            return
        }
        var values = ReturnSettingsPatch.Values(days: days)
        if days > 0 {
            values.postage = draft.postage
            values.byMail = draft.byMail
            values.inPerson = draft.inPerson
            values.locationId = draft.locationId
        }
        problem = nil
        isSaving = true
        defer { isSaving = false }
        reads += 1
        do {
            // This answer has no `returns`: they are read again.
            let _: CommerceSettingsResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.updateReturns(businessId: businessId, patch: ReturnSettingsPatch(returns: values)), api: api
            )
        } catch {
            let failure = error as? StorefrontFailure
            let name = failure?.refusal?.field.map { $0.replacingOccurrences(of: "returns.", with: "") }
            let fallback = "Couldn\u{2019}t save that. Try again."
            problem = Problem(
                field: name.flatMap(ReturnSettingsField.init(rawValue:)) ?? .save,
                text: failure.map { BusinessOrdersViewModel.words(for: $0, or: fallback) } ?? fallback
            )
            return
        }
        if let answer = try? await read(), let returns = answer.returns {
            settings = answer.settings
            take(returns)
        }
        toast = ToastMessage(text: "Saved.", kind: .success)
    }
}
