//
//  MailCampaignComposerViewModel+Draft.swift
//  Pantopus
//
//  What the composer's answers become: the draft the server saves (`POST` / `PATCH …/mail-campaigns`), the reach
//  question, the live ticket preview and the plain fine print shown before the server writes the final one. A saved
//  draft opened again starts from what the list's row carries; what that row doesn't carry (its location, its
//  segment) is left out of the request, so the server keeps what it has.
//

import Foundation

extension MailCampaignComposerViewModel {
    // MARK: - A saved draft, opened again

    func prefill(from draft: MailCampaignDTO) {
        campaignId = draft.id
        savedCanLaunch = draft.canLaunch
        format = draft.format
        audienceMode = draft.format == "customer_note" ? "own_customers" : draft.audienceMode
        if let radius = draft.radiusMiles, Self.radii.contains(radius) { radiusMiles = radius }
        zipText = draft.zipcodes.joined(separator: ", ")
        headline = draft.creative.headline ?? ""
        subline = draft.creative.subline ?? ""
        bodyText = draft.creative.body ?? ""
        if draft.pricePerReadCents > 0 { pricePerReadFallback = draft.pricePerReadCents }
        prefillBudget(cents: draft.budgetTotalCents)
        prefillOffer(draft.creative.offer)
        prefillDates(deliverAt: draft.deliverAt, expiresAt: draft.expiresAt)
        if draft.status == "funding_pending" {
            // The payment sheet was opened before: what was approved is locked, and only paying is left.
            fundingStarted = true
            step = .budget
        }
    }

    private func prefillBudget(cents: Int) {
        switch cents {
        case 5000: budgetChoice = "50"
        case 10000: budgetChoice = "100"
        case 20000: budgetChoice = "200"
        case Self.budgetMinCents...Self.budgetMaxCents:
            budgetChoice = "custom"
            customBudgetText = cents % 100 == 0 ? "\(cents / 100)" : String(format: "%.2f", Double(cents) / 100)
        default: break
        }
    }

    private func prefillOffer(_ offer: MailCampaignDTO.Creative.Offer?) {
        guard let offer else { return }
        if let type = offer.discountType { discountType = type }
        savedDiscountType = offer.discountType
        if let mode = offer.redemptionMode { redemptionMode = mode }
        if let minimum = offer.minPurchaseCents, minimum > 0 {
            minPurchaseText = minimum % 100 == 0 ? "\(minimum / 100)" : String(format: "%.2f", Double(minimum) / 100)
        }
        // The row carries the offer as its pill ("25% OFF", "$5 OFF", "FREE COOKIE"); the amount is read back from it.
        let pill = offer.pill ?? ""
        switch discountType {
        case "percentage":
            valueText = String(pill.prefix(while: { $0.isNumber }))
        case "fixed":
            valueText = String(pill.drop(while: { $0 == "$" }).prefix(while: { $0.isNumber || $0 == "." }))
        case "free_item":
            valueText = ""
            if pill.hasPrefix("FREE ") { itemLabel = String(pill.dropFirst(5)).capitalized }
        default:
            valueText = ""
        }
    }

    private func prefillDates(deliverAt: String?, expiresAt: String?) {
        guard let start = MailOffersFormat.date(deliverAt) else { return }
        if let end = MailOffersFormat.date(expiresAt) {
            let days = Int(end.timeIntervalSince(start) / 86400)
            if [7, 14, 30].contains(days) { expiresInDays = days }
        }
        // A morning further out than the next round was picked by hand.
        if start.timeIntervalSinceNow > 36 * 3600 {
            deliversNextRound = false
            deliverDate = Calendar.current.startOfDay(for: start)
        }
    }

    // MARK: - The request

    var trimmedHeadline: String {
        headline.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var minPurchaseCents: Int {
        MailOffersFormat.cents(fromDollars: minPurchaseText) ?? 0
    }

    var draftInput: MailCampaignInput {
        let ownFinePrint = finePrintText.trimmingCharacters(in: .whitespacesAndNewlines)
        // Left out, the server writes the fine print; an empty one takes back a custom one sent earlier.
        let finePrint: String? = writesOwnFinePrint && !ownFinePrint.isEmpty ? ownFinePrint : (sentOwnFinePrint ? "" : nil)
        let creative = MailCampaignInput.Creative(
            headline: trimmedHeadline,
            subline: isCoupon ? subline.trimmingCharacters(in: .whitespacesAndNewlines) : nil,
            body: isCoupon ? nil : bodyText.trimmingCharacters(in: .whitespacesAndNewlines),
            finePrint: isCoupon ? finePrint : nil
        )
        return MailCampaignInput(
            name: trimmedHeadline,
            format: format,
            audienceMode: audienceMode,
            businessLocationId: isNote ? nil : locationId,
            radiusMiles: audienceMode == "radius" ? radiusMiles : nil,
            zipcodes: audienceMode == "zipcodes" ? zipcodes : nil,
            audienceSegment: isNote ? nil : segment,
            budgetTotalCents: isNote ? nil : budgetCents,
            deliverOn: deliversNextRound ? nil : MailOffersFormat.dayKey(deliverDate),
            expiresInDays: isCoupon ? expiresInDays : nil,
            creative: creative,
            offer: isCoupon ? draftOffer : nil
        )
    }

    private var draftOffer: MailCampaignInput.Offer {
        let value: Int? = switch discountType {
        case "percentage": Int(valueText.trimmingCharacters(in: .whitespaces))
        case "fixed": MailOffersFormat.cents(fromDollars: valueText)
        default: nil
        }
        let item = itemLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let needsItem = discountType == "free_item" || discountType == "bogo"
        let prefix = codePrefix.trimmingCharacters(in: .whitespaces)
        return MailCampaignInput.Offer(
            discountType: discountType,
            discountValue: value,
            itemLabel: needsItem && !item.isEmpty ? item : nil,
            minPurchaseCents: minPurchaseCents,
            redemptionMode: redemptionMode,
            codePrefix: prefix.count >= 2 ? prefix : nil,
            orderTarget: redemptionMode == "instore" ? nil : MailCampaignInput.Offer.OrderTarget(type: "business_page")
        )
    }

    /// The audience as the reach question takes it; nil while there is nothing to ask yet.
    var reachRequest: MailReachRequest? {
        if isNote { return MailReachRequest(audienceMode: "own_customers") }
        // The budget goes along on the last step, so the paper comparison follows it.
        let budget = step == .budget ? budgetCents : nil
        if audienceMode == "zipcodes" {
            guard zipProblem == nil, !zipcodes.isEmpty else { return nil }
            return MailReachRequest(
                audienceMode: "zipcodes",
                businessLocationId: locationId,
                zipcodes: zipcodes,
                audienceSegment: segment,
                budgetTotalCents: budget
            )
        }
        return MailReachRequest(
            audienceMode: "radius",
            businessLocationId: locationId,
            radiusMiles: radiusMiles,
            audienceSegment: segment,
            budgetTotalCents: budget
        )
    }

    // MARK: - The live preview

    /// The offer as the ticket prints it, for the preview only; the server writes the real one.
    var previewAmount: String {
        guard isCoupon else { return trimmedHeadline.isEmpty ? "Your headline" : trimmedHeadline }
        switch discountType {
        case "percentage":
            let percent = valueText.trimmingCharacters(in: .whitespaces)
            return "\(percent.isEmpty ? "0" : percent)% OFF"
        case "fixed":
            return "\(MailOffersFormat.shortDollars(cents: MailOffersFormat.cents(fromDollars: valueText) ?? 0)) OFF"
        case "free_item":
            let item = itemLabel.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            return "FREE \(item.isEmpty ? "ITEM" : item)"
        default:
            return "BOGO"
        }
    }

    var previewTicket: LocalOfferTicketModel {
        let days = isCoupon ? expiresInDays : 14
        var foot: [String] = []
        if isCoupon {
            if minPurchaseCents > 0 { foot.append("\(MailOffersFormat.shortDollars(cents: minPurchaseCents)) minimum") }
            foot.append("\(days) days")
            foot.append("1 per home")
        }
        let prefix = codePrefix.trimmingCharacters(in: .whitespaces)
        let words = isCoupon ? subline : bodyText
        return LocalOfferTicketModel(
            businessName: businessName,
            monogram: MailOffersFormat.monogram(businessName),
            verified: isVerified,
            daysLeftText: LocalOfferTicketModel.daysLeftText(days),
            daysLeft: days,
            metaLine: isNote ? "A note to your customers" : "Local offer",
            amount: previewAmount,
            subline: isCoupon && words.isEmpty ? trimmedHeadline : words,
            footLine: foot.isEmpty ? nil : foot.joined(separator: " \u{00B7} "),
            code: isCoupon && prefix.count >= 2 ? "\(prefix)-\u{2026}" : nil,
            stubLabel: isCoupon ? "Single use" : MailOffersFormat.formatLabel(format)
        )
    }

    /// The morning the mail goes out, as near as the app can tell; the server sets the real one.
    var previewDeliveryDay: Date {
        if !deliversNextRound { return deliverDate }
        let now = Date()
        let hour = Calendar.current.component(.hour, from: now)
        return hour < 7 ? Calendar.current.startOfDay(for: now) : Self.tomorrow(from: now)
    }

    /// Plain terms written from the choices, as the server will write them.
    var autoFinePrint: [String] {
        var lines = ["One per household."]
        let end = Calendar.current.date(byAdding: .day, value: expiresInDays, to: previewDeliveryDay) ?? previewDeliveryDay
        lines.append("Valid through \(end.formatted(.dateTime.month(.wide).day().year())).")
        if minPurchaseCents > 0 { lines.append("Minimum purchase \(MailOffersFormat.dollars(cents: minPurchaseCents)).") }
        switch redemptionMode {
        case "online": lines.append("Use it when you order on Pantopus.")
        case "instore": lines.append("Show the QR in store to use it.")
        default: lines.append("Use it when you order on Pantopus, or show the QR in store.")
        }
        lines.append("Cannot be combined with other offers.")
        lines.append("From a business Pantopus has verified.")
        return lines
    }
}
