//
//  LocalRequestSettingsModel.swift
//  Pantopus
//
//  "Local requests" (`GET`/`PUT /api/businesses/:id/local-requests`): which new public tasks are shown to this business,
//  how many, and a pause. The person edits a copy; what comes back is what is shown. A change made from an older copy is
//  refused by the server, and how it stands now is shown instead.
//

import Foundation
import Observation

@Observable
@MainActor
final class LocalRequestSettingsModel {
    enum Phase: Equatable {
        case loading
        case loaded
        /// Off for this person.
        case unavailable
        /// On the team, without the right to send quotes.
        case forbidden
        case failed(String)
    }

    /// Until when it rests (`POST …/pause`).
    enum Pause: String, CaseIterable, Identifiable {
        case tomorrow
        case monday
        case open

        var id: String {
            rawValue
        }

        var label: String {
            switch self {
            case .tomorrow: "Tomorrow"
            case .monday: "Next Monday"
            case .open: "Until I start again"
            }
        }
    }

    struct Draft: Equatable {
        var isOn: Bool
        var kinds: [String]
        var miles: Int
        var perDay: Int
        /// Typed dollars; empty for any.
        var smallest: String

        init(_ saved: LocalRequestSettingsDTO) {
            isOn = saved.on
            kinds = saved.kinds
            miles = saved.radiusMiles
            perDay = saved.perDay
            smallest = saved.minJobCents.map(QuoteDraft.typed) ?? ""
        }
    }

    let businessId: String
    private(set) var phase: Phase = .loading
    private(set) var saved: LocalRequestSettingsDTO?
    /// What is on the page; `change` edits it.
    private(set) var draft: Draft?
    private(set) var isSaving = false
    private(set) var problem: String?
    /// A kind tapped without its license in force.
    var needsLicense: LocalRequestKindDTO?
    var toast: ToastMessage?
    private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func load() async {
        do {
            let answer: LocalRequestSettingsDTO = try await api.request(LocalRequestEndpoints.settings(businessId: businessId))
            // Back from a page it opened: what is being changed stays, and is saved over the copy it was made from.
            if isDirty { return }
            adopt(answer)
        } catch {
            guard !Task.isCancelled, saved == nil else { return }
            switch error as? APIError {
            case .notFound?: phase = .unavailable
            case .forbidden?: phase = .forbidden
            default: phase = .failed(MoneyErrorBody.message(for: error, fallback: "We couldn\u{2019}t load this."))
            }
        }
    }

    private func adopt(_ answer: LocalRequestSettingsDTO) {
        saved = answer
        draft = Draft(answer)
        phase = .loaded
    }

    // MARK: - Editing

    var isDirty: Bool {
        guard let saved, let draft else { return false }
        return draft != Draft(saved)
    }

    /// Saving as it stands turns it on again, for the person who does.
    var canSave: Bool {
        isDirty || saved?.needs.contains("turn_on_again") == true
    }

    func change(_ edit: (inout Draft) -> Void) {
        guard var next = draft else { return }
        problem = nil
        edit(&next)
        draft = next
    }

    /// The kinds it can have first; those that need a license it doesn't have after them.
    var kinds: [LocalRequestKindDTO] {
        let all = saved?.options.kinds ?? []
        return all.filter(\.available) + all.filter { !$0.available }
    }

    func toggle(_ kind: LocalRequestKindDTO) {
        guard let saved, let draft else { return }
        if draft.kinds.contains(kind.key) {
            change { $0.kinds.removeAll { $0 == kind.key } }
        } else if !kind.available {
            needsLicense = kind
        } else if draft.kinds.count >= saved.options.maxKinds {
            problem = "Choose up to \(saved.options.maxKinds) kinds of work."
        } else {
            change { $0.kinds.append(kind.key) }
        }
    }

    /// The chosen kinds whose license isn't in force any more, in words; nil without one.
    var lapsed: String? {
        guard let saved, let draft else { return nil }
        let labels = saved.kindsWithoutLicence.filter(draft.kinds.contains)
            .map { key in saved.options.kinds.first { $0.key == key }?.label ?? key }
        guard !labels.isEmpty else { return nil }
        return "\(labels.joined(separator: ", ")): we can\u{2019}t see a license in force, so none of these tasks are shown."
    }

    // MARK: - Saving

    func save() async {
        guard let saved, let draft else { return }
        let typed = draft.smallest.trimmingCharacters(in: .whitespacesAndNewlines)
        let cents = typed.isEmpty ? nil : BusinessMoneyFormat.cents(fromDollars: typed)
        if !typed.isEmpty, cents == nil {
            problem = "Enter the smallest job as a dollar amount, or leave it empty."
            return
        }
        if draft.isOn, draft.kinds.isEmpty {
            problem = "Choose at least one kind of work."
            return
        }
        let body = SaveLocalRequestSettings(
            expectedRevision: saved.revision,
            on: draft.isOn,
            kinds: draft.kinds,
            radiusMiles: draft.miles,
            perDay: draft.perDay,
            minJobCents: cents
        )
        await run(
            LocalRequestEndpoints.save(businessId: businessId, body: body),
            said: draft.isOn ? "Saved. New tasks that fit show in Quotes." : "Saved. Local requests are off."
        )
    }

    /// Nil starts it again.
    func pause(until pause: Pause?) async {
        guard let saved else { return }
        let body = PauseLocalRequests(expectedRevision: saved.revision, until: pause?.rawValue)
        await run(LocalRequestEndpoints.pause(businessId: businessId, body: body), said: pause == nil ? "Started again." : "Paused.")
    }

    private func run(_ endpoint: Endpoint, said: String) async {
        guard !isSaving else { return }
        isSaving = true
        problem = nil
        defer { isSaving = false }
        do {
            let answer: LocalRequestSettingsDTO = try await api.request(endpoint)
            adopt(answer)
            toast = ToastMessage(text: said, kind: .success)
            LocalRequestsChanged.post()
        } catch {
            guard MoneyErrorBody.from(error)?.code == "LOCAL_REQUESTS_CHANGED" else {
                problem = MoneyErrorBody.message(for: error, fallback: "We couldn\u{2019}t save that. Please try again.")
                return
            }
            await takeTheirs()
        }
    }

    /// Somebody else saved first: theirs is shown, and why what was picked here is gone.
    private func takeTheirs() async {
        let now: LocalRequestSettingsDTO? = try? await api.request(LocalRequestEndpoints.settings(businessId: businessId))
        guard let now else {
            problem = "Somebody else changed this first, so your change wasn\u{2019}t saved. Open this page again to see how it stands."
            return
        }
        adopt(now)
        problem = "Somebody else changed this first, so your change wasn\u{2019}t saved. This is how it stands now."
    }
}

/// A local request was answered or passed on, or what the business chose changed: its Quotes tab reads them again.
enum LocalRequestsChanged {
    static let name = Notification.Name("pantopus.localRequests.changed")

    /// `said` is shown over the list: the page that did it is gone by then.
    @MainActor static func post(said: String? = nil) {
        NotificationCenter.default.post(name: name, object: said)
    }
}
