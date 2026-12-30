//
//  MailCampaignComposerViewModel+Prefill.swift
//  Pantopus
//
//  A draft, or a campaign whose payment was never finished, opened again: the campaign is read
//  (`GET …/mail-campaigns/:id`) and every field is filled from its `composer`, which is what the composer was told.
//  An older server sends no `composer`; then the fields are read back from what the campaign shows, as near as that
//  allows.
//

import Foundation

extension MailCampaignComposerViewModel {
    // MARK: - Reading it

    /// What the list's row is enough for: which campaign, and whether it is locked on the last step.
    func startReopening(_ row: MailCampaignDTO) {
        campaignId = row.id
        format = row.format
        prefill = .loading
        lockIfFundingStarted(status: row.status)
    }

    /// Reads the saved campaign and fills the fields. Does nothing for a new mailer, or once it is filled.
    func loadSavedCampaign() async {
        guard prefill != .ready, let campaignId else { return }
        prefill = .loading
        do {
            let response: MailCampaignResponse = try await api.request(
                MailCampaignsEndpoints.campaign(businessId: businessId, campaignId: campaignId)
            )
            fill(from: response.campaign)
            keepAnswers()
            prefill = .ready
            if step.rawValue >= MailComposerStep.audience.rawValue { scheduleEstimate(immediately: true) }
        } catch {
            let failure = MailOffersFailure(error, fallback: "Couldn't open this mailer. Please try again.")
            if failure.isNotFound {
                await switchedOff()
                if isUnavailable { return }
                prefill = .failed(message: "This mailer isn\u{2019}t here any more. Close this and start a new one.")
                return
            }
            prefill = .failed(message: failure.message)
        }
    }

    private func lockIfFundingStarted(status: String) {
        guard status == "funding_pending" else { return }
        // The payment sheet was opened before: what was approved is locked, and only paying is left.
        fundingStarted = true
        step = .budget
    }

    // MARK: - Filling the fields

    func fill(from campaign: MailCampaignDTO) {
        campaignId = campaign.id
        savedCanLaunch = campaign.canLaunch
        if campaign.pricePerReadCents > 0 { pricePerReadFallback = campaign.pricePerReadCents }
        if let composer = campaign.composer {
            fillWords(composer)
            fillOffer(composer.offer)
            fillAudience(composer)
            fillBudget(cents: composer.budgetTotalCents)
            fillDates(composer)
        } else {
            fillFromRow(campaign)
        }
        lockIfFundingStarted(status: campaign.status)
    }

    private func fillWords(_ composer: MailCampaignComposerDTO) {
        format = composer.format
        headline = composer.creative.headline ?? ""
        subline = composer.creative.subline ?? ""
        bodyText = composer.creative.body ?? ""
        heroImageURL = composer.creative.heroImageUrl
        photoError = nil
        goal = composer.goal
        sellItemId = composer.sellItemId
        hadSellItem = composer.sellItemId != nil
        itemHeadline = composer.itemHeadline
        if hadSellItem { pausesWhenSoldOut = composer.pausesWhenSoldOut }
        ctaLabel = composer.creative.cta?.label ?? ""
        ctaURL = composer.creative.cta?.url ?? ""
        writesOwnFinePrint = composer.creative.finePrint != nil
        finePrintText = composer.creative.finePrint ?? ""
    }

    private func fillOffer(_ offer: MailCampaignComposerDTO.Offer?) {
        guard let offer else { return }
        discountType = offer.discountType
        savedDiscountType = offer.discountType
        switch offer.discountType {
        case "percentage": valueText = offer.discountValue.map { "\($0)" } ?? ""
        case "fixed": valueText = offer.discountValue.map { Self.dollarsText(cents: $0) } ?? ""
        default: valueText = ""
        }
        itemLabel = offer.itemLabel ?? ""
        minPurchaseText = (offer.minPurchaseCents ?? 0) > 0 ? Self.dollarsText(cents: offer.minPurchaseCents ?? 0) : ""
        redemptionMode = offer.redemptionMode ?? "both"
        codePrefix = offer.codePrefix ?? ""
        if let target = offer.orderTarget {
            savedOrderTarget = MailCampaignInput.Offer.OrderTarget(type: target.type, id: target.id)
            orderTargetKey = "\(target.type):\(target.id ?? "")"
        }
    }

    private func fillAudience(_ composer: MailCampaignComposerDTO) {
        audienceMode = composer.format == "customer_note" ? "own_customers" : composer.audienceMode
        locationId = composer.businessLocationId
        if let radius = composer.radiusMiles, Self.radii.contains(radius) { radiusMiles = radius }
        zipText = composer.zipcodes.joined(separator: ", ")
        // "All verified homes" is no segment at all.
        segment = composer.audienceSegment == "all" ? nil : composer.audienceSegment
    }

    private func fillBudget(cents: Int) {
        switch cents {
        case 5000: budgetChoice = "50"
        case 10000: budgetChoice = "100"
        case 20000: budgetChoice = "200"
        case Self.budgetFloorCents...Self.budgetMaxCents:
            budgetChoice = "custom"
            customBudgetText = Self.dollarsText(cents: cents)
        default: return
        }
        hasPickedBudget = true
    }

    private func fillDates(_ composer: MailCampaignComposerDTO) {
        // A picked morning that has passed goes on the next round, as the server would send it.
        if let morning = MailOffersFormat.day(fromKey: composer.deliverOn), morning >= Self.tomorrow() {
            deliversNextRound = false
            deliverDate = morning
        } else {
            deliversNextRound = true
        }
        if let lastDay = MailOffersFormat.day(fromKey: composer.expiresOn) {
            usesCustomExpiry = true
            expiresOnDate = lastDay
        } else {
            usesCustomExpiry = false
            if let days = composer.expiresInDays, Self.expiryPresets.contains(days) { expiresInDays = days }
        }
    }

    /// "8" or "8.50": cents as the dollars a person would type.
    static func dollarsText(cents: Int) -> String {
        cents % 100 == 0 ? "\(cents / 100)" : String(format: "%.2f", Double(cents) / 100)
    }

    // MARK: - An older server: no `composer`

    private func fillFromRow(_ campaign: MailCampaignDTO) {
        format = campaign.format
        audienceMode = campaign.format == "customer_note" ? "own_customers" : campaign.audienceMode
        if let radius = campaign.radiusMiles, Self.radii.contains(radius) { radiusMiles = radius }
        zipText = campaign.zipcodes.joined(separator: ", ")
        headline = campaign.creative.headline ?? ""
        subline = campaign.creative.subline ?? ""
        bodyText = campaign.creative.body ?? ""
        heroImageURL = campaign.creative.heroImageUrl
        fillBudget(cents: campaign.budgetTotalCents)
        fillOfferFromPill(campaign.creative.offer)
        guard let start = MailOffersFormat.date(campaign.deliverAt) else { return }
        if let end = MailOffersFormat.date(campaign.expiresAt) {
            let days = Int(end.timeIntervalSince(start) / 86400)
            if Self.expiryPresets.contains(days) { expiresInDays = days }
        }
        // A morning further out than the next round was picked by hand.
        if start.timeIntervalSinceNow > 36 * 3600 {
            deliversNextRound = false
            deliverDate = Calendar.current.startOfDay(for: start)
        }
    }

    private func fillOfferFromPill(_ offer: MailCampaignDTO.Creative.Offer?) {
        guard let offer else { return }
        if let type = offer.discountType { discountType = type }
        savedDiscountType = offer.discountType
        if let mode = offer.redemptionMode { redemptionMode = mode }
        if let minimum = offer.minPurchaseCents, minimum > 0 { minPurchaseText = Self.dollarsText(cents: minimum) }
        // The offer shows as its pill ("25% OFF", "$5 OFF", "FREE COOKIE"); the amount is read back from it.
        let pill = offer.pill ?? ""
        switch discountType {
        case "percentage":
            valueText = String(pill.prefix { $0.isNumber })
        case "fixed":
            valueText = String(pill.drop { $0 == "$" }.prefix { $0.isNumber || $0 == "." })
        case "free_item":
            valueText = ""
            if pill.hasPrefix("FREE ") { itemLabel = String(pill.dropFirst(5)).capitalized }
        default:
            valueText = ""
        }
    }
}

extension MailOffersFormat {
    /// A server day ("2026-12-24") as that day in the device's calendar; nil when it isn't one.
    static func day(fromKey key: String?) -> Date? {
        guard let key else { return nil }
        let numbers = key.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard numbers.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: numbers[0], month: numbers[1], day: numbers[2]))
    }
}
