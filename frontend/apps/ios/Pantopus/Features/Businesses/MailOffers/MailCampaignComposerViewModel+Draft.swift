//
//  MailCampaignComposerViewModel+Draft.swift
//  Pantopus
//
//  What the composer's answers become: the draft the server saves (`POST` / `PATCH …/mail-campaigns`), the reach
//  question, the live ticket preview and the plain fine print shown before the server writes the final one. The
//  delivery morning, the last day, the photo, the button and the fine print are always sent, null included, so each
//  can be taken back on a saved draft.
//

import Foundation

extension MailCampaignComposerViewModel {
    // MARK: - The request

    var trimmedHeadline: String {
        headline.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var minPurchaseCents: Int {
        MailOffersFormat.cents(fromDollars: minPurchaseText) ?? 0
    }

    var draftInput: MailCampaignInput {
        let ownFinePrint = finePrintText.trimmingCharacters(in: .whitespacesAndNewlines)
        // Null, the server writes the fine print (and takes back a custom one sent earlier).
        let finePrint: String? = isCoupon && writesOwnFinePrint && !ownFinePrint.isEmpty ? ownFinePrint : nil
        let creative = MailCampaignInput.Creative(
            headline: trimmedHeadline,
            subline: isCoupon ? subline.trimmingCharacters(in: .whitespacesAndNewlines) : nil,
            body: isCoupon ? nil : bodyText.trimmingCharacters(in: .whitespacesAndNewlines),
            finePrint: finePrint,
            heroImageUrl: heroImageURL,
            cta: draftCTA
        )
        let customExpiry = isCoupon && usesCustomExpiry
        var input = MailCampaignInput(
            name: trimmedHeadline,
            goal: goal,
            format: format,
            audienceMode: audienceMode,
            businessLocationId: isNote ? nil : locationId,
            radiusMiles: audienceMode == "radius" ? radiusMiles : nil,
            zipcodes: audienceMode == "zipcodes" ? zipcodes : nil,
            audienceSegment: isNote ? nil : segment,
            budgetTotalCents: isNote ? nil : budgetCents,
            // Nil is sent as null: the next 7:00 AM round, whatever morning was picked before. A note always goes on it,
            // as its review says; a morning picked while this was a coupon or a postcard isn't the note's.
            deliverOn: isNote || deliversNextRound ? nil : MailOffersFormat.dayKey(deliverDate),
            expiresInDays: isCoupon && !customExpiry ? expiresInDays : nil,
            expiresOn: customExpiry ? MailOffersFormat.dayKey(customExpiryDate) : nil,
            creative: creative,
            offer: isCoupon ? draftOffer : nil
        )
        input.sendsGoal = help != nil
        input.sellItemId = sellItemId
        input.pausesWhenSoldOut = pausesWhenSoldOut
        input.itemHeadline = itemHeadline
        input.sendsSellItem = hadSellItem && !isNote
        return input
    }

    /// A postcard's or a note's button, when both its label and its link are there.
    private var draftCTA: MailCampaignInput.Creative.CallToAction? {
        guard !isCoupon, !trimmedCTALabel.isEmpty, Self.isHTTPSLink(trimmedCTAURL) else { return nil }
        return MailCampaignInput.Creative.CallToAction(label: trimmedCTALabel, url: trimmedCTAURL)
    }

    /// What "Order on Pantopus" opens: the chosen target, the first one (the counter) by default. While the list
    /// can't be read, a reopened draft keeps its own and a new one opens the business's counter.
    private var draftOrderTarget: MailCampaignInput.Offer.OrderTarget? {
        guard couponMode != "instore" else { return nil }
        if let option = selectedOrderTarget {
            return MailCampaignInput.Offer.OrderTarget(type: option.type, id: option.targetId)
        }
        return savedOrderTarget ?? MailCampaignInput.Offer.OrderTarget(type: "business_page")
    }

    private var draftOffer: MailCampaignInput.Offer {
        let value: Int? = switch discountType {
        case "percentage": Int(valueText.trimmingCharacters(in: .whitespaces))
        case "fixed": MailOffersFormat.cents(fromDollars: valueText)
        default: nil
        }
        let item = itemLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let prefix = codePrefix.trimmingCharacters(in: .whitespaces)
        return MailCampaignInput.Offer(
            discountType: discountType,
            discountValue: value,
            itemLabel: isInStoreOnlyOffer && !item.isEmpty ? item : nil,
            minPurchaseCents: minPurchaseCents,
            redemptionMode: couponMode,
            codePrefix: prefix.count >= 2 ? prefix : nil,
            orderTarget: draftOrderTarget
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
        let days = isCoupon ? previewExpiryDays : 14
        var foot: [String] = []
        if isCoupon {
            if minPurchaseCents > 0 { foot.append("\(MailOffersFormat.shortDollars(cents: minPurchaseCents)) minimum") }
            foot.append("\(days) days")
            foot.append("1 per home")
        }
        let prefix = codePrefix.trimmingCharacters(in: .whitespaces)
        let words = isCoupon ? subline : bodyText
        var ticket = LocalOfferTicketModel(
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
        ticket.heroURL = heroImageURL.flatMap { URL(string: $0) }
        return ticket
    }

    /// Something is written for the chosen format: a reopened draft, or a step back from the words.
    var hasWords: Bool {
        let words = isCoupon ? subline : bodyText
        return !trimmedHeadline.isEmpty || !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The chosen format while its words are still to be written: the same ticket with sample words. Never sent.
    var sampleTicket: LocalOfferTicketModel {
        var ticket = previewTicket
        guard !hasWords else { return ticket }
        if isCoupon {
            ticket.subline = "Your next visit"
        } else if isNote {
            ticket.amount = "Thank you"
            ticket.subline = "From Monday we open at 7 in the morning."
        } else {
            ticket.amount = "Now open"
            ticket.subline = "Come by this week and say hello."
        }
        return ticket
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
        lines.append("Valid through \(previewExpiryDay.formatted(.dateTime.month(.wide).day().year())).")
        if minPurchaseCents > 0 { lines.append("Minimum purchase \(MailOffersFormat.dollars(cents: minPurchaseCents)).") }
        switch couponMode {
        case "online": lines.append("Use it when you order on Pantopus.")
        case "instore": lines.append("Show the QR in store to use it.")
        default: lines.append("Use it when you order on Pantopus, or show the QR in store.")
        }
        lines.append("Cannot be combined with other offers.")
        lines.append("From a business Pantopus has verified.")
        return lines
    }
}
