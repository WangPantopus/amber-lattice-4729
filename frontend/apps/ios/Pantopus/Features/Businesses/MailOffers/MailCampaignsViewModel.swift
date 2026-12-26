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
            let response: MailCampaignListResponse = try await api.request(MailCampaignsEndpoints.list(businessId: businessId))
            refreshError = nil
            summary = response.card
            state = response.campaigns.isEmpty ? .empty : .loaded(response.campaigns)
        } catch {
            let failure = MailOffersFailure(error, fallback: "Couldn't load your mail. Please try again.")
            if failure.isNotFound {
                await MailCampaignFlags.shared.recheck()
                isUnavailable = true
                return
            }
            if failure.code == "business_not_verified" {
                summary = nil
                state = .notVerified
            } else if case .loaded = state {
                refreshError = failure.message
            } else {
                state = .error(message: failure.message)
            }
        }
    }
}
