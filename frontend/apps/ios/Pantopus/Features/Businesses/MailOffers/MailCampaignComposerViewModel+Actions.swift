//
//  MailCampaignComposerViewModel+Actions.swift
//  Pantopus
//
//  The composer's calls: the business's locations, the reach estimate (asked again ~350 ms after each change), saving
//  the draft, funding it through Stripe's payment sheet, and sending a free customer note. A paid sheet is always
//  confirmed with the server, which decides what the campaign became.
//

import Foundation

extension MailCampaignComposerViewModel {
    // MARK: - Locations and reach

    func loadLocations() async {
        guard locations.isEmpty else { return }
        let response = try? await api.request(BusinessesEndpoints.locations(businessId: businessId), as: BusinessLocationsResponse.self)
        locations = response?.locations ?? []
    }

    /// Asks for the reach again, shortly after the last change.
    func scheduleEstimate(immediately: Bool = false) {
        estimateTask?.cancel()
        guard let request = reachRequest else {
            // Nothing to ask yet (no ZIP codes typed): an answer for another area doesn't stay on screen.
            isEstimating = false
            estimate = nil
            estimateError = nil
            return
        }
        isEstimating = true
        estimateTask = Task { [weak self] in
            if !immediately {
                try? await Task.sleep(nanoseconds: 350_000_000)
            }
            guard !Task.isCancelled else { return }
            await self?.runEstimate(request)
        }
    }

    private func runEstimate(_ request: MailReachRequest) async {
        do {
            let response: MailReachResponse = try await api.request(
                MailCampaignsEndpoints.estimateReach(businessId: businessId, body: request)
            )
            guard !Task.isCancelled else { return }
            estimate = response.estimate
            offerAreaBudget()
            estimateError = nil
        } catch {
            guard !Task.isCancelled else { return }
            let failure = MailOffersFailure(error, fallback: "Couldn't check the reach just now.")
            if failure.isNotFound { await switchedOff() }
            // The last answer stays on screen.
            estimateError = failure.message
        }
        isEstimating = false
    }

    // MARK: - Steps

    func goBack() {
        guard !isWorking, !fundingStarted, let previous = MailComposerStep(rawValue: step.rawValue - 1) else { return }
        errorMessage = nil
        quietNote = nil
        step = previous
    }

    /// The sticky button: the next step, or the last step's send.
    func advance() async {
        guard canContinue else { return }
        errorMessage = nil
        quietNote = nil
        switch step {
        case .format:
            step = .offer
        case .offer:
            step = .audience
            scheduleEstimate(immediately: true)
        case .audience:
            // Saved here so the server's own reach check is known before the budget step.
            isWorking = true
            let saved = await saveDraft()
            isWorking = false
            guard saved else { return }
            if !savedCanLaunch, !isNote {
                errorMessage = estimate?.message ?? "This area doesn't have enough verified homes yet. Try a wider area."
                return
            }
            step = .budget
            scheduleEstimate(immediately: true)
        case .budget:
            if isNote {
                await sendNote()
            } else {
                await fund()
            }
        }
    }

    // MARK: - The draft

    /// Creates the draft the first time, then changes it. False when the server refused; its sentence is shown.
    func saveDraft() async -> Bool {
        // Once the payment sheet was opened the campaign is locked: there is nothing to save.
        if fundingStarted { return true }
        let input = draftInput
        let sent = answers
        do {
            let endpoint = if let campaignId {
                MailCampaignsEndpoints.update(businessId: businessId, campaignId: campaignId, body: input)
            } else {
                MailCampaignsEndpoints.create(businessId: businessId, body: input)
            }
            let response: MailCampaignResponse = try await api.request(endpoint)
            campaignId = response.campaign.id
            savedCanLaunch = response.campaign.canLaunch
            if response.campaign.pricePerReadCents > 0 { pricePerReadFallback = response.campaign.pricePerReadCents }
            didChange = true
            keptAnswers = sent
            return true
        } catch {
            await fail(error, fallback: "Couldn't save this draft. Please try again.")
            return false
        }
    }

    // MARK: - Funding

    private func fund() async {
        guard !isWorking, budgetCents != nil else { return }
        isWorking = true
        defer { isWorking = false }
        _ = await forecastSave?.value
        guard await saveDraft(), let campaignId else { return }
        let sheet: MailCampaignFundingSheetDTO
        do {
            sheet = try await api.request(
                MailCampaignsEndpoints.fund(businessId: businessId, campaignId: campaignId, clientRequestId: clientRequestId)
            )
        } catch {
            await fail(error, fallback: "Couldn't start the payment. Please try again.")
            return
        }
        fundingStarted = true
        didChange = true
        switch await checkout.present(sheet.sheetParams) {
        case .paid:
            await confirmFunding(campaignId: campaignId)
        case .canceled:
            quietNote = "No payment was taken. Your mailer is saved, and you can pay whenever you\u{2019}re ready."
        case let .declined(message), let .failed(message):
            errorMessage = message
        }
    }

    private func confirmFunding(campaignId: String) async {
        do {
            let result: MailCampaignFundingResultDTO = try await api.request(
                MailCampaignsEndpoints.confirmFunding(businessId: businessId, campaignId: campaignId)
            )
            if result.review == "rejected" {
                outcome = .rejected
            } else if result.funding == "processing" {
                outcome = .processing
            } else if result.funding == "funded" {
                outcome = .funded
            } else {
                errorMessage = "The payment didn\u{2019}t go through, so nothing was scheduled. You can try again."
            }
        } catch {
            // The card was accepted; the server also hears it from Stripe, so this isn't a payment failure.
            outcome = .confirming
        }
    }

    // MARK: - A free customer note

    private func sendNote() async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        guard await saveDraft(), let campaignId else { return }
        do {
            let response: MailCampaignResponse = try await api.request(
                MailCampaignsEndpoints.sendNote(businessId: businessId, campaignId: campaignId)
            )
            didChange = true
            outcome = .noteSent(recipients: response.recipients, sendsLeft: response.sendsLeft)
        } catch {
            await fail(error, fallback: "Couldn't send this note. Please try again.")
        }
    }

    // MARK: - Refusals

    func fail(_ error: any Error, fallback: String) async {
        let failure = MailOffersFailure(error, fallback: fallback)
        if failure.isNotFound {
            await switchedOff()
            if isUnavailable { return }
            errorMessage = "This mailer isn\u{2019}t here any more. Close this and start a new one."
            return
        }
        // 400 CAMPAIGN_INVALID, 409 CAMPAIGN_LOCKED, 429 NOTE_LIMIT_REACHED: the server's own sentence.
        errorMessage = failure.message
    }

    /// A 404: read the switch again; off, the sheet closes.
    func switchedOff() async {
        await MailCampaignFlags.shared.recheck()
        if !MailCampaignFlags.shared.isOn { isUnavailable = true }
    }
}
