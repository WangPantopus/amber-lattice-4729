//
//  MailCampaignDashboardViewModel.swift
//  Pantopus
//
//  One campaign's numbers (`GET …/mail-campaigns/:id/metrics`) and its pause, resume and end. Totals only: a count
//  behind fewer homes than the server's minimum comes back withheld and is shown as such, never as a number.
//

import Foundation
import Observation

@Observable
@MainActor
final class MailCampaignDashboardViewModel {
    enum State: Sendable, Equatable {
        case loading
        case loaded(MailCampaignMetricsDTO)
        case error(message: String)
    }

    private(set) var state: State = .loading
    /// "pause", "resume" or "end" while that call runs.
    private(set) var acting: String?
    /// After End: "About $36.00 goes back to your card after Tue, Dec 15".
    private(set) var refundLine: String?
    var actionError: String?
    /// A refresh that failed while numbers were on screen: they stay, with this line.
    var refreshError: String?
    /// The switch went off, or the campaign is gone: the host goes back.
    private(set) var isUnavailable = false

    let businessId: String
    let campaignId: String
    private let api: APIClient

    init(businessId: String, campaignId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.campaignId = campaignId
        self.api = api
    }

    func load() async {
        await fetch(quietly: false)
    }

    func refresh() async {
        await fetch(quietly: false)
    }

    /// The 30-second re-read while the screen is open: a failure changes nothing on screen.
    func poll() async {
        guard acting == nil else { return }
        await fetch(quietly: true)
    }

    private func fetch(quietly: Bool) async {
        do {
            let metrics: MailCampaignMetricsDTO = try await api.request(
                MailCampaignsEndpoints.metrics(businessId: businessId, campaignId: campaignId)
            )
            refreshError = nil
            state = .loaded(metrics)
        } catch {
            if quietly { return }
            let failure = MailOffersFailure(error, fallback: "Couldn't load this campaign. Please try again.")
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

    /// `action`: "pause", "resume" or "end".
    func perform(_ action: String) async {
        guard acting == nil else { return }
        acting = action
        actionError = nil
        defer { acting = nil }
        do {
            let result: MailCampaignLifecycleDTO = try await api.request(
                MailCampaignsEndpoints.lifecycle(businessId: businessId, campaignId: campaignId, action: action)
            )
            if action == "end", let refund = result.refund {
                let after = MailOffersFormat.dayText(refund.after).map { " after \($0)" } ?? ""
                refundLine = "About \(refund.estimatedText) goes back to your card\(after)"
            }
            await fetch(quietly: true)
        } catch {
            let failure = MailOffersFailure(error, fallback: "Couldn't do that just now. Please try again.")
            if failure.isNotFound {
                await MailCampaignFlags.shared.recheck()
                isUnavailable = true
                return
            }
            actionError = failure.message
        }
    }
}
