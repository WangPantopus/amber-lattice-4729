//
//  KnownBusinessesViewModel.swift
//  Pantopus
//
//  Settings → Privacy → "Businesses that know me" (board U1): the businesses
//  that keep a record of you because you paid, booked or joined something
//  with them (`GET /api/users/me/businesses`), and hiding from one
//  (`POST …/:businessUserId/hide`, idempotent). The server words the note
//  and the confirmation.
//

import Foundation
import Observation

public enum KnownBusinessesState: Sendable, Equatable {
    case loading
    case loaded([KnownBusinessDTO])
    /// 404: the feature is off.
    case unavailable
    case error(message: String)
}

@Observable
@MainActor
public final class KnownBusinessesViewModel {
    public private(set) var state: KnownBusinessesState = .loading
    /// The server's line under the title.
    public private(set) var note: String?
    /// Drives the "Hide me" confirmation sheet.
    public var hideTarget: KnownBusinessDTO?
    public private(set) var isHiding = false
    public private(set) var hideError: String?
    public var toast: ToastMessage?

    private let api: APIClient

    public convenience init() {
        self.init(api: .shared)
    }

    init(api: APIClient) {
        self.api = api
    }

    public func load() async {
        if case .loaded = state {} else { state = .loading }
        await fetch()
    }

    public func refresh() async {
        await fetch()
    }

    private func fetch() async {
        do {
            let response: KnownBusinessesResponse = try await api.request(BusinessMoneyEndpoints.knownBusinesses)
            note = response.note
            state = .loaded(response.businesses)
        } catch {
            if case .notFound = error as? APIError {
                state = .unavailable
            } else if case .loaded = state {
                toast = ToastMessage(text: MoneyErrorBody.message(for: error, fallback: "Couldn't refresh."), kind: .error)
            } else {
                state = .error(message: MoneyErrorBody.message(for: error, fallback: "Couldn't load the businesses."))
            }
        }
    }

    public func askToHide(_ business: KnownBusinessDTO) {
        hideError = nil
        hideTarget = business
    }

    public func cancelHide() {
        guard !isHiding else { return }
        hideTarget = nil
        hideError = nil
    }

    /// "Hide me from this business". Idempotent on the server, so a retry is
    /// safe; the list is read again so the row shows the server's date.
    public func confirmHide() async {
        guard let business = hideTarget, !isHiding else { return }
        isHiding = true
        hideError = nil
        defer { isHiding = false }
        do {
            let response: HideFromBusinessResponse = try await api.request(
                BusinessMoneyEndpoints.hideFromBusiness(businessUserId: business.businessUserId)
            )
            hideTarget = nil
            toast = ToastMessage(
                text: response.text ?? "You're hidden from \(business.businessName).",
                kind: .success
            )
            await fetch()
        } catch {
            hideError = MoneyErrorBody.message(for: error, fallback: "Couldn't hide you. Try again.")
        }
    }
}
