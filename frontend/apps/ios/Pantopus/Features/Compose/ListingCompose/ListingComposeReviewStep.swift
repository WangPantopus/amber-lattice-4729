//
//  ListingComposeReviewStep.swift
//  Pantopus
//
//  Review and success step components for the Snap & Sell listing wizard.
//

import SwiftUI

struct ListingComposeReviewStep: View {
    @Bindable var viewModel: ListingComposeWizardViewModel

    var body: some View {
        HeadlineBlock("Review & list")
        SubcopyBlock("Take one last look — you can edit after listing.")
        ReviewSummaryBlock(rows)
        if viewModel.offersToSell { selling }
    }

    /// What everyone sees stands above; this is the seller's alone.
    private var selling: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let selling = viewModel.selling {
                DealOverline(text: "Only you see this")
                DealRowGroup(rows: selling.own, identifier: "listingCompose.selling.rows")
                if let line = selling.shown.othersSee { DealNote(text: line) }
                DealCard(
                    title: selling.terms.auto == nil ? "You accept." : "I accept only what you allowed.",
                    line: ["I\u{2019}ll start when you post it.", selling.shown.endsLine].compactMap(\.self).joined(separator: " "),
                    tone: .info,
                    identifier: "listingCompose.selling"
                )
                DealQuietButton(act: DealAct(title: "Change instructions", identifier: "listingCompose.selling.change") {
                    viewModel.openSelling()
                })
                DealQuietButton(act: DealAct(title: "Post without Pantopus", identifier: "listingCompose.selling.forget") {
                    viewModel.selling = nil
                })
            } else {
                SellCard(deal: nil, onOpenDeal: { _ in }, onSell: { viewModel.openSelling() })
            }
        }
        .sheet(item: $viewModel.sellModel) { model in
            SellSheet(model: model, onChosen: { viewModel.choose($0) }, onClose: { viewModel.sellModel = nil })
        }
    }

    private var rows: [ReviewSummaryRow] {
        var summary: [ReviewSummaryRow] = [
            ReviewSummaryRow(label: "Photos", value: photoSummary),
            ReviewSummaryRow(label: "Title", value: viewModel.trimmedTitle),
            ReviewSummaryRow(label: "Category", value: viewModel.form.category?.label ?? "—")
        ]
        if viewModel.asksItemKind, let kind = viewModel.itemKind {
            summary.append(ReviewSummaryRow(label: "Kind of item", value: kind.label))
        }
        if viewModel.needsFoodDetails {
            summary.append(ReviewSummaryRow(label: "Ingredients", value: viewModel.ingredientList.joined(separator: ", ")))
            summary.append(ReviewSummaryRow(label: "Best by", value: ListingBestByDay.label(viewModel.form.bestByDay) ?? "—"))
        }
        if let condition = viewModel.form.condition {
            summary.append(ReviewSummaryRow(label: "Condition", value: condition.label))
        }
        summary.append(
            ReviewSummaryRow(
                label: "Description",
                value: viewModel.trimmedDescription
            )
        )
        summary.append(ReviewSummaryRow(label: viewModel.asksBudget ? "Max budget" : "Price", value: priceSummary))
        if viewModel.asksAudience { summary.append(ReviewSummaryRow(label: "Who can see it", value: "Public listing")) }
        if viewModel.asksItem {
            let facts = viewModel.item.factsText
            if !facts.isEmpty { summary.append(ReviewSummaryRow(label: "About it", value: facts.dotsStay)) }
            summary.append(ReviewSummaryRow(label: "Pickup and delivery", value: viewModel.item.handoffText.dotsStay))
        } else {
            summary.append(ReviewSummaryRow(label: "Fulfillment", value: viewModel.form.fulfillment.label))
        }
        summary.append(ReviewSummaryRow(label: "Location", value: locationSummary))
        return summary
    }

    private var photoSummary: String {
        let count = viewModel.form.photos.count
        if count == 0 { return "0 photos" }
        return "\(count) photo\(count == 1 ? "" : "s") (hero first)"
    }

    private var priceSummary: String {
        if viewModel.asksBudget { return viewModel.budget.map { DealMoney.text(cents: Int(($0 * 100).rounded())) } ?? "None" }
        guard let kind = viewModel.form.priceKind else { return "—" }
        switch kind {
        case .free: return "Free"
        case .fixed:
            return viewModel.form.priceAmount.isEmpty ? "—" : "$\(viewModel.form.priceAmount)"
        case .negotiable:
            return viewModel.form.priceAmount.isEmpty
                ? "Open to offers"
                : "$\(viewModel.form.priceAmount) · open to offers"
        }
    }

    private var locationSummary: String {
        guard let kind = viewModel.form.locationKind else { return "—" }
        let pin = viewModel.hasPin ? " · on the map" : ""
        switch kind {
        case .savedAddress: return kind.label + pin
        case .meetPoint:
            return viewModel.form.locationLabel.isEmpty
                ? kind.label
                : "\(kind.label) · \(viewModel.form.locationLabel)" + pin
        }
    }
}

struct ListingComposeSuccessStep: View {
    /// What Pantopus does with its offers, where that was set up.
    var sellingLine: String?
    var isPrivate = false
    /// It went up with a place.
    var isFoundNearby = true

    var body: some View {
        if isPrivate {
            SuccessHeroBlock(
                headline: "It\u{2019}s up",
                subcopy: "Only people it fits, with a verified home nearby, can see it. Pantopus tells you when someone wants it."
            )
        } else {
            live
        }
    }

    private var live: some View {
        SuccessHeroBlock(
            headline: "Your listing is live",
            subcopy: sellingLine ?? (isFoundNearby ? "People near you can find it in Marketplace now."
                : "It\u{2019}s in Marketplace now. Without a place, searches nearby may not find it.")
                + " We'll notify you when an offer comes in."
        )
    }
}
