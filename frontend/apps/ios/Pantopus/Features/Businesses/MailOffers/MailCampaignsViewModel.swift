//
//  MailCampaignsViewModel.swift
//  Pantopus
//
//  A business's mail campaigns, newest first (`GET /api/businesses/:id/mail-campaigns`). A 404 means the
//  `business_mail_campaigns` switch went off for this account: the flag is read again and the screen closes.
//

import Foundation
import Observation

@Observable
@MainActor
final class MailCampaignsViewModel {
    enum State: Equatable {
        case loading
        case empty
        case loaded([MailCampaignDTO])
        /// The server keeps the list from a business that isn't verified and published. Trying again wouldn't help.
        case notVerified
        case error(message: String)
    }

    private(set) var state: State = .loading
    /// The last 90 days, on top; nil until something arrived in them.
    private(set) var summary: MailSummaryCardDTO?
    /// A refresh that failed while campaigns were on screen: they stay, with this line.
    var refreshError: String?
    /// The switch went off: the host goes back to the dashboard.
    private(set) var isUnavailable = false

    let businessId: String
    private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func load() async {
        if case .loaded = state { return }
        await fetch()
    }

    func refresh() async {
        await fetch()
    }

    private func fetch() async {
        do {
            let read = try await list()
            refreshError = nil
            guard let response = read else {
                summary = nil
                state = .notVerified
                return
            }
            summary = response.card
            state = response.campaigns.isEmpty ? .empty : .loaded(response.campaigns)
        } catch {
            let failure = MailOffersFailure(error, fallback: "Couldn't load your mail. Please try again.")
            if failure.isNotFound {
                await MailCampaignFlags.shared.recheck()
                isUnavailable = true
                return
            }
            if case .loaded = state {
                refreshError = failure.message
            } else {
                state = .error(message: failure.message)
            }
        }
    }

    /// The campaigns; nil when the server keeps them from a business that isn't verified and published. That reason is only in
    /// the body of its 403, which a plain request leaves out.
    private func list() async throws -> MailCampaignListResponse? {
        let answer = try await api.requestDataResponse(MailCampaignsEndpoints.list(businessId: businessId), includingForbidden: true)
        if answer.response.statusCode == 403 {
            guard APIError.code(in: String(data: answer.data, encoding: .utf8)) == "business_not_verified" else {
                throw APIError.forbidden(message: APIError.readableForbiddenMessage(answer.data))
            }
            return nil
        }
        do {
            return try JSONDecoder().decode(MailCampaignListResponse.self, from: answer.data)
        } catch {
            throw APIError.decoding(underlying: error)
        }
    }
}
