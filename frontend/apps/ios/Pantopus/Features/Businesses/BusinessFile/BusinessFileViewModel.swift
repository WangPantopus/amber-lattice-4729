//
//  BusinessFileViewModel.swift
//  Pantopus
//
//  F1 "Your business file" (`business_file`): what the public records and
//  listings say about the business, one line each, and the owner's Confirm,
//  Fix and Hide. `GET` / `PATCH /api/businesses/:businessId/file`
//  (build contract §5.4). Licence, bond and insurance lines can only be
//  confirmed; a fix changes what the page shows, never the record.
//

import Foundation
import Observation

enum BusinessFileState: Equatable {
    case loading
    case loaded(BusinessFileResponse)
    case empty
    case error(message: String)
}

@Observable
@MainActor
final class BusinessFileViewModel {
    private(set) var state: BusinessFileState = .loading
    /// The key whose Confirm, Fix or Hide is on its way.
    private(set) var workingKey: String?
    /// What the business's own website says differently, once the owner asked.
    private(set) var website: BusinessWebsiteCheck?
    /// What the website card is doing: `read`, `all` or the key of the line being saved.
    private(set) var websiteWork: String?
    var toast: String?

    private let businessId: String
    private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func load() async {
        if case .loaded = state { return }
        await refresh()
    }

    func refresh() async {
        do {
            let file: BusinessFileResponse = try await api.request(BusinessClaimEndpoints.file(businessId: businessId))
            state = file.lines.isEmpty ? .empty : .loaded(file)
        } catch APIError.notFound {
            state = .error(message: "The business file isn't available for this business right now.")
        } catch {
            state = .error(message: (error as? APIError)?.errorDescription ?? "Couldn't load your business file.")
        }
    }

    /// The lines drawn together as "Licence, bond and insurance" and confirmed together: an official record's
    /// licence, bond and insurance lines, whose keys carry the record (`licence:<record id>`, `licence_2`).
    static func official(_ lines: [BusinessFileLine]) -> [BusinessFileLine] {
        lines.filter(\.isTrustLine)
    }

    static func others(_ lines: [BusinessFileLine]) -> [BusinessFileLine] {
        lines.filter { !$0.isTrustLine }
    }

    /// The longest owner's answer the page shows, in UTF-16 units as the server counts.
    static let answerLimit = 280

    /// Text cut to the answer limit, whole characters only.
    static func fitted(_ text: String) -> String {
        var fitted = text
        while fitted.utf16.count > answerLimit {
            fitted.removeLast()
        }
        return fitted
    }

    /// Lines the file can't change itself (categories, address, hours): the page editor adds them.
    static func isAddedInEditor(_ line: BusinessFileLine) -> Bool {
        !line.canFix && !line.official
    }

    /// Lines still found but not confirmed, or missing.
    static func needingLook(_ lines: [BusinessFileLine]) -> Int {
        lines.filter { $0.status == "found" || $0.status == "missing" }.count
    }

    func confirm(_ line: BusinessFileLine) async {
        await act(key: line.key, action: "confirm", value: nil, done: "Confirmed.")
    }

    /// Confirms every official line that isn't confirmed yet.
    func confirmOfficial(_ lines: [BusinessFileLine]) async {
        for line in lines where line.status != "confirmed" {
            guard await act(key: line.key, action: "confirm", value: nil, done: nil) else { return }
        }
        toast = "Confirmed."
    }

    func fix(_ line: BusinessFileLine, value: String) async {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        await act(key: line.key, action: "fix", value: trimmed, done: "Your page shows your answer.")
    }

    func hide(_ line: BusinessFileLine) async {
        await act(key: line.key, action: "hide", value: nil, done: "Hidden from your page.")
    }

    func unhide(_ line: BusinessFileLine) async {
        await act(key: line.key, action: "unhide", value: nil, done: "Back on your page.")
    }

    /// The owner's own answer under an official line, shown on the page with its date. True when it saved.
    @discardableResult
    func respond(_ line: BusinessFileLine, text: String) async -> Bool {
        let trimmed = Self.fitted(text.trimmingCharacters(in: .whitespacesAndNewlines))
        guard !trimmed.isEmpty else { return false }
        return await act(key: line.key, action: "respond", value: trimmed, done: "Your answer is on your page.")
    }

    func removeAnswer(_ line: BusinessFileLine) async {
        await act(key: line.key, action: "unrespond", value: nil, done: "Your answer is off your page.")
    }

    /// Reads the business's website. Nothing is saved until the owner takes a line.
    func checkWebsite() async {
        guard websiteWork == nil else { return }
        websiteWork = "read"
        defer { websiteWork = nil }
        website = nil
        do {
            website = try await api.request(BusinessClaimEndpoints.websiteCheck(businessId: businessId))
        } catch {
            toast = BusinessClaimModel.refusal(from: error, fallback: "We couldn't check your website. Try again.").message
        }
    }

    /// Saves lines as the website has them: hours to the location, the rest as the owner's own answer.
    func take(_ changes: [BusinessWebsiteChange]) async {
        guard websiteWork == nil, workingKey == nil else { return }
        websiteWork = changes.count > 1 ? "all" : changes.first?.key
        defer { websiteWork = nil }
        do {
            for change in changes {
                try await save(change)
                website?.changes.removeAll { $0.key == change.key }
            }
            toast = website?.changes.isEmpty == false ? "Saved." : "Your page says what your website says."
        } catch {
            toast = BusinessClaimModel.refusal(from: error, fallback: "That didn't save. Try again.").message
        }
        await refresh()
    }

    private func save(_ change: BusinessWebsiteChange) async throws {
        if let locationId = change.locationId, let hours = change.hours {
            let _: BusinessLocationHoursResponse = try await api.request(
                BusinessesEndpoints.setLocationHours(
                    businessId: businessId,
                    locationId: locationId,
                    body: SetBusinessHoursRequest(hours: hours)
                )
            )
        } else {
            let _: BusinessFileResponse = try await api.request(
                BusinessClaimEndpoints.fileAction(businessId: businessId, key: change.key, action: "fix", value: change.value)
            )
        }
    }

    @discardableResult
    private func act(key: String, action: String, value: String?, done: String?) async -> Bool {
        guard workingKey == nil else { return false }
        workingKey = key
        defer { workingKey = nil }
        do {
            let file: BusinessFileResponse = try await api.request(
                BusinessClaimEndpoints.fileAction(businessId: businessId, key: key, action: action, value: value)
            )
            state = file.lines.isEmpty ? .empty : .loaded(file)
            if let done { toast = done }
            return true
        } catch {
            toast = BusinessClaimModel.refusal(from: error, fallback: "That didn't save. Try again.").message
            return false
        }
    }
}
