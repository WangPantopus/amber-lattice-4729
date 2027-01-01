//
//  MailCampaignDashboardViewModel.swift
//  Pantopus
//
//  One campaign's numbers (`GET …/mail-campaigns/:id/metrics`) with the results page the server writes, its pause,
//  resume and end, what it is compared with, and the draft a suggestion's button makes. Totals only: a count behind
//  fewer homes than the server's minimum comes back withheld and is shown as such, never as a number.
//

import Foundation
import Observation

@Observable
@MainActor
final class MailCampaignDashboardViewModel {
    enum State: Equatable {
        case loading
        case loaded(MailCampaignMetricsDTO)
        case error(message: String)
    }

    private(set) var state: State = .loading
    /// "pause", "resume" or "end" while that call runs.
    private(set) var acting: String?
    /// After End: "About $36.00 goes back to your card after Tue, Dec 15".
    private(set) var refundLine: String?
    /// "We'll remind you" and when, once asked for.
    private(set) var reminderLine: String?
    var actionError: String?
    /// A refresh that failed while numbers were on screen: they stay, with this line.
    var refreshError: String?
    /// The switch went off, or the campaign is gone: the host goes back.
    private(set) var isUnavailable = false
    /// The last answer is on screen and a newer one couldn't be read: when it came.
    private(set) var staleSince: Date?
    /// A suggestion's button is making its draft.
    private(set) var isDrafting = false
    /// The earlier campaigns the owner chose to compare with; until then, the server's own pick.
    @ObservationIgnored private var compared: [String]?
    @ObservationIgnored private var readAt: Date?
    /// Only the newest read counts: one that left before a choice was made never puts the old comparison back.
    @ObservationIgnored private var turn = 0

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

    @discardableResult
    private func fetch(quietly: Bool) async -> Bool {
        turn += 1
        let mine = turn
        do {
            let metrics: MailCampaignMetricsDTO = try await api.request(
                MailCampaignsEndpoints.metrics(businessId: businessId, campaignId: campaignId, compare: compared)
            )
            guard mine == turn else { return true }
            refreshError = nil
            staleSince = nil
            readAt = Date()
            state = .loaded(metrics)
            return true
        } catch {
            guard mine == turn, !Task.isCancelled else { return false }
            if case .loaded = state { staleSince = readAt }
            if quietly { return false }
            let failure = MailOffersFailure(error, fallback: "Couldn't load this campaign. Please try again.")
            if failure.isNotFound {
                await MailCampaignFlags.shared.recheck()
                isUnavailable = true
                return false
            }
            if case .loaded = state {
                refreshError = failure.message
            } else {
                state = .error(message: failure.message)
            }
            return false
        }
    }

    /// Puts these earlier campaigns beside this one (none: an empty list). False when that couldn't be read.
    func compare(with ids: [String]) async -> Bool {
        let before = compared
        compared = ids
        let worked = await fetch(quietly: true)
        if !worked { compared = before }
        return worked
    }

    /// The draft a suggestion's button makes: a new one, with one thing changed. Nothing is sent. Nil when it failed.
    func draftAgain(_ change: String) async -> MailCampaignDraftAgainResponse? {
        guard !isDrafting else { return nil }
        isDrafting = true
        actionError = nil
        defer { isDrafting = false }
        do {
            return try await api.request(
                MailCampaignsEndpoints.draftAgain(businessId: businessId, campaignId: campaignId, change: change),
                as: MailCampaignDraftAgainResponse.self
            )
        } catch {
            refreshError = MailOffersFailure(error, fallback: "Couldn't make that draft just now. Please try again.").message
            return nil
        }
    }

    /// "Remind me in 3 weeks", instead of sending again now. Says when, under the campaign's buttons.
    func remind() async {
        guard !isDrafting else { return }
        isDrafting = true
        actionError = nil
        defer { isDrafting = false }
        do {
            let answer: MailReminderDTO = try await api.request(
                MailCampaignsEndpoints.remind(businessId: businessId, campaignId: campaignId)
            )
            reminderLine = answer.text
            await fetch(quietly: true)
        } catch {
            refreshError = MailOffersFailure(error, fallback: "Couldn't set that reminder just now. Please try again.").message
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
