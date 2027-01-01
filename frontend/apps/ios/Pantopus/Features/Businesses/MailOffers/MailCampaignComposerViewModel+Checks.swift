//
//  MailCampaignComposerViewModel+Checks.swift
//  Pantopus
//
//  What is still missing before the composer can go on: the ZIP codes, the offer's amount, a postcard's button and
//  link, and the window a custom last day can fall in. The server checks all of it again.
//

import Foundation

extension MailCampaignComposerViewModel {
    // MARK: - ZIP codes

    /// Up to five five-digit ZIP codes from what was typed.
    var zipcodes: [String] {
        var seen: [String] = []
        let pieces = zipText.split { $0 == "," || $0.isWhitespace }
        for piece in pieces {
            let zip = String(piece)
            if Self.isZip(zip), !seen.contains(zip) { seen.append(zip) }
        }
        return Array(seen.prefix(5))
    }

    static func isZip(_ text: String) -> Bool {
        text.count == 5 && text.allSatisfy { $0.isASCII && $0.isNumber }
    }

    /// What is wrong with the ZIP codes as typed; nil when they can be sent.
    var zipProblem: String? {
        guard audienceMode == "zipcodes" else { return nil }
        let pieces = zipText.split { $0 == "," || $0.isWhitespace }.map(String.init)
        if pieces.isEmpty { return "Type one to five ZIP codes, separated by commas." }
        if pieces.contains(where: { !Self.isZip($0) }) { return "A ZIP code is five digits." }
        if pieces.count > 5 { return "Choose up to five ZIP codes." }
        return nil
    }

    // MARK: - The words step

    /// What is missing on the words step; nil when it can go on.
    var offerProblem: String? {
        if headline.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Write a headline." }
        if isUploadingPhoto { return "Your photo is still uploading." }
        if hasBlanks { return "Fill in the words in [brackets] first." }
        if !isCoupon { return ctaProblem }
        return isCoupon ? couponProblem : nil
    }

    private var couponProblem: String? {
        if let problem = discountProblem { return problem }
        let prefix = codePrefix.trimmingCharacters(in: .whitespaces)
        if !prefix.isEmpty, prefix.count < 2 { return "A code prefix is 2 to 8 letters or numbers." }
        if !minPurchaseText.trimmingCharacters(in: .whitespaces).isEmpty, MailOffersFormat.cents(fromDollars: minPurchaseText) == nil {
            return "A minimum purchase is a dollar amount."
        }
        if writesOwnFinePrint, finePrintText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "Write your fine print, or let Pantopus write it."
        }
        return nil
    }

    private var discountProblem: String? {
        switch discountType {
        case "percentage":
            guard let percent = Int(valueText.trimmingCharacters(in: .whitespaces)), (1...100).contains(percent) else {
                return "A percentage is a whole number from 1 to 100."
            }
        case "fixed":
            guard let cents = MailOffersFormat.cents(fromDollars: valueText), cents >= 50 else {
                return "An amount off is $0.50 or more."
            }
        default:
            let keepsSaved = isEditingDraft && savedDiscountType == discountType
            if itemLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !keepsSaved {
                return "Say which item the offer is for."
            }
        }
        return nil
    }

    // MARK: - Where a coupon can be used

    /// A free item and a two-for-one come off an item the staff see, so they are used in store only.
    var isInStoreOnlyOffer: Bool {
        discountType == "free_item" || discountType == "bogo"
    }

    /// Where this coupon can be used: what was picked, or in store for an offer that is only used there.
    var couponMode: String {
        isInStoreOnlyOffer ? "instore" : redemptionMode
    }

    // MARK: - Leaving

    /// Everything that can be typed or picked, as it stands.
    var answers: [String] {
        let words = [headline, subline, bodyText, valueText, itemLabel, minPurchaseText, codePrefix, ctaLabel, ctaURL, goal ?? ""]
        let terms = [
            format, discountType, redemptionMode, orderTargetKey ?? "", heroImageURL ?? "",
            writesOwnFinePrint ? finePrintText : "",
            usesCustomExpiry ? MailOffersFormat.dayKey(expiresOnDate) : "\(expiresInDays)"
        ]
        let selling = [sellItemId ?? "", sellItemId != nil && pausesWhenSoldOut ? "pauses" : ""]
        let audience = [audienceMode, locationId ?? "", "\(radiusMiles)", zipText, segment ?? ""]
        let sending = [budgetChoice, customBudgetText, deliversNextRound ? "" : MailOffersFormat.dayKey(deliverDate)]
        return words + terms + selling + audience + sending
    }

    /// Closing now would lose something typed or picked since the composer opened or last saved.
    var hasUnsavedAnswers: Bool {
        guard prefill == .ready, outcome == nil, !fundingStarted else { return false }
        return isUploadingPhoto || answers != keptAnswers
    }

    func keepAnswers() {
        keptAnswers = answers
    }

    // MARK: - A postcard's button

    var trimmedCTALabel: String {
        ctaLabel.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The link as typed, with "HTTPS://" (a capitalising keyboard) written the way the server reads it.
    var trimmedCTAURL: String {
        let link = ctaURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard link.lowercased().hasPrefix("https://") else { return link }
        return "https://" + link.dropFirst(8)
    }

    /// The link as typed isn't one the server takes; nil while it is empty or fine.
    var ctaLinkProblem: String? {
        let link = trimmedCTAURL
        guard !link.isEmpty else { return nil }
        return Self.isHTTPSLink(link) ? nil : "A link starts with https:// (for example https://yourshop.com/menu)."
    }

    /// What is wrong with the button; nil when there is none or it can be sent.
    var ctaProblem: String? {
        if let problem = ctaLinkProblem { return problem }
        let hasLabel = !trimmedCTALabel.isEmpty
        let hasLink = !trimmedCTAURL.isEmpty
        if hasLabel, !hasLink { return "Add the link your button opens, or clear its label." }
        if hasLink, !hasLabel { return "Add a label for your button, or clear the link." }
        return nil
    }

    static func isHTTPSLink(_ text: String) -> Bool {
        guard text.count <= 1000, !text.contains(where: \.isWhitespace), let parts = URLComponents(string: text) else {
            return false
        }
        return parts.scheme?.lowercased() == "https" && !(parts.host ?? "").isEmpty
    }

    // MARK: - A custom last day

    /// The days a custom last day can be: from the day after delivery, for as long as the server lets an offer run.
    var expiryRange: ClosedRange<Date> {
        let delivery = Calendar.current.startOfDay(for: previewDeliveryDay)
        let first = Calendar.current.date(byAdding: .day, value: 1, to: delivery) ?? delivery
        let last = Calendar.current.date(byAdding: .day, value: Self.expiryMaxDays, to: delivery) ?? first
        return first...max(first, last)
    }

    /// The custom last day, kept inside its window when the delivery morning moves.
    var customExpiryDate: Date {
        let range = expiryRange
        return min(max(Calendar.current.startOfDay(for: expiresOnDate), range.lowerBound), range.upperBound)
    }

    /// The offer's last day as the app shows it; the server sets the real one.
    var previewExpiryDay: Date {
        if usesCustomExpiry { return customExpiryDate }
        return Calendar.current.date(byAdding: .day, value: expiresInDays, to: previewDeliveryDay) ?? previewDeliveryDay
    }

    /// Days from the delivery morning to the last day.
    var previewExpiryDays: Int {
        guard usesCustomExpiry else { return expiresInDays }
        let delivery = Calendar.current.startOfDay(for: previewDeliveryDay)
        return max(1, Calendar.current.dateComponents([.day], from: delivery, to: customExpiryDate).day ?? 1)
    }

    /// "7", "14", "30" or "custom".
    func selectExpiry(_ choice: String) {
        if let days = Int(choice), Self.expiryPresets.contains(days) {
            usesCustomExpiry = false
            expiresInDays = days
        } else if !usesCustomExpiry {
            // Starts on the day the chosen preset would have ended.
            expiresOnDate = previewExpiryDay
            usesCustomExpiry = true
        }
    }
}
