//
//  MailComposerOfferStep.swift
//  Pantopus
//
//  The composer's first two steps (Wave E, Surface 1): the three formats, with the chosen one drawn on a big screen,
//  then the words and the offer under a live ticket preview, with fine print written in plain words from the choices.
//  The photo, a postcard's button, the last day and the order targets are drawn by `MailComposerPhotoCard` and
//  `MailComposerOfferExtras`.
//

import SwiftUI

// MARK: - Step 1: the format

@MainActor
struct MailComposerFormatStep: View {
    @Bindable var viewModel: MailCampaignComposerViewModel
    /// The chosen format drawn under the three: on a big screen too narrow to have it beside them.
    var showsSample = false

    var body: some View {
        VStack(spacing: Spacing.s3) {
            MailComposerGoals(viewModel: viewModel)
            card(
                "coupon",
                icon: .ticket,
                title: "Coupon ticket",
                detail: "A perforated coupon with a QR, redeemable on Pantopus or in store",
                badge: badge("coupon")
            )
            card(
                "postcard",
                icon: .image,
                title: "Local postcard",
                detail: "A headline and a message: grand opening, seasonal menu",
                badge: badge("postcard")
            )
            card(
                "customer_note",
                icon: .users,
                title: "Customer note",
                detail: "Free \u{00B7} to your own customers and followers",
                badge: badge("customer_note")
            )
            MailComposerNotices(viewModel: viewModel)
        }
        if showsSample {
            MailComposerFormatSample(viewModel: viewModel)
                .padding(.top, Spacing.s3)
        }
    }

    /// "Recommended" is on what suits the goal they picked; on a coupon until they pick one.
    private func badge(_ format: String) -> String? {
        let suits = viewModel.help?.goals.first { $0.key == viewModel.goal }?.format ?? "coupon"
        let words = [format == "customer_note" ? "Free" : nil, suits == format ? "Recommended" : nil].compactMap(\.self)
        return words.isEmpty ? nil : words.joined(separator: " \u{00B7} ")
    }

    private func card(_ format: String, icon: PantopusIcon, title: String, detail: String, badge: String?) -> some View {
        let isOn = viewModel.format == format
        return Button { viewModel.selectFormat(format) } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(icon, size: 20, color: Theme.Color.business)
                    .frame(width: 40, height: 40)
                    .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    HStack(spacing: Spacing.s2) {
                        Text(title)
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        if let badge {
                            MailOffersPill(text: badge, ink: Theme.Color.business, fill: Theme.Color.businessBg)
                        }
                    }
                    Text(detail)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: Spacing.s1)
                Icon(isOn ? .checkCircle : .circle, size: 20, color: isOn ? Theme.Color.business : Theme.Color.appBorderStrong)
                    .accessibilityHidden(true)
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .pointerCardHover()
        }
        .buttonStyle(.plain)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(isOn ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isOn ? 2 : 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("mailOffers.composer.format.\(format)")
    }
}

/// The chosen format as people get it: with sample words until the business has written its own.
@MainActor
struct MailComposerFormatSample: View {
    let viewModel: MailCampaignComposerViewModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("What people get", style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            LocalOfferTicket(model: viewModel.sampleTicket)
                .accessibilityIdentifier("mailOffers.composer.sample")
            if !viewModel.hasWords {
                Text("These are sample words. You write yours in the next step.")
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Step 2: the words and the offer

@MainActor
struct MailComposerOfferStep: View {
    @Bindable var viewModel: MailCampaignComposerViewModel
    /// False where the sheet draws the ticket beside the fields (a wide sheet on an iPad).
    var showsPreview = true

    var body: some View {
        if showsPreview {
            LocalOfferTicket(model: viewModel.previewTicket)
                .accessibilityIdentifier("mailOffers.composer.preview")
        }
        if viewModel.isCoupon { offerCard }
        wordsCard
        MailComposerPhotoCard(viewModel: viewModel)
        if !viewModel.isCoupon { MailComposerCTACard(viewModel: viewModel) }
        if viewModel.isCoupon {
            rulesCard
            finePrintCard
        }
    }

    // MARK: Offer

    private var offerCard: some View {
        MailOffersCard(title: "Offer", identifier: "mailOffers.composer.offerCard") {
            MailOffersChoice(
                options: [
                    .init(id: "percentage", label: "% off"),
                    .init(id: "fixed", label: "$ off"),
                    .init(id: "free_item", label: "Free item"),
                    .init(id: "bogo", label: "BOGO")
                ],
                selection: viewModel.discountType,
                identifier: "mailOffers.composer.discount"
            ) { viewModel.discountType = $0 }
            switch viewModel.discountType {
            case "percentage":
                PantopusTextField(
                    "Percent off",
                    text: $viewModel.valueText,
                    placeholder: "25",
                    keyboardType: .numberPad,
                    identifier: "mailOffers.composer.value"
                )
            case "fixed":
                PantopusTextField(
                    "Amount off",
                    text: $viewModel.valueText,
                    placeholder: "5",
                    keyboardType: .decimalPad,
                    identifier: "mailOffers.composer.value",
                    leadingText: "$"
                )
            default:
                PantopusTextField(
                    viewModel.discountType == "bogo" ? "Buy one, get one: which item?" : "Which item is free?",
                    text: $viewModel.itemLabel,
                    placeholder: "Cookie",
                    identifier: "mailOffers.composer.item"
                )
            }
        }
    }

    // MARK: Words

    private var wordsCard: some View {
        MailOffersCard(title: "Words", identifier: "mailOffers.composer.wordsCard") {
            VStack(alignment: .trailing, spacing: Spacing.s1) {
                PantopusTextField(
                    "Headline",
                    text: $viewModel.headline,
                    placeholder: viewModel.isCoupon ? "25% off your next bakery order" : "We\u{2019}re open on Main Street",
                    isRequired: true,
                    identifier: "mailOffers.composer.headline"
                )
                counter(viewModel.headline, limit: MailCampaignComposerViewModel.headlineLimit)
            }
            if viewModel.isCoupon {
                VStack(alignment: .trailing, spacing: Spacing.s1) {
                    PantopusTextField(
                        "Subline",
                        text: $viewModel.subline,
                        placeholder: "Your next bakery order or pastry box",
                        identifier: "mailOffers.composer.subline"
                    )
                    counter(viewModel.subline, limit: MailCampaignComposerViewModel.sublineLimit)
                }
            } else {
                VStack(alignment: .trailing, spacing: Spacing.s1) {
                    PantopusTextField(
                        "Message",
                        text: $viewModel.bodyText,
                        placeholder: viewModel.isNote ? "A thank-you, a new item, a change of hours" : "What\u{2019}s new, and when",
                        identifier: "mailOffers.composer.body",
                        axis: .vertical
                    )
                    counter(viewModel.bodyText, limit: MailCampaignComposerViewModel.bodyLimit)
                }
            }
        }
    }

    private func counter(_ text: String, limit: Int) -> some View {
        Text("\(text.count)/\(limit)")
            .scaledFont(11.5)
            .monospacedDigit()
            .foregroundStyle(text.count >= limit ? Theme.Color.warning : Theme.Color.appTextMuted)
            .accessibilityLabel("\(text.count) of \(limit) characters")
    }

    // MARK: Rules

    private var rulesCard: some View {
        MailOffersCard(title: "Rules", identifier: "mailOffers.composer.rulesCard") {
            PantopusTextField(
                "Minimum purchase (optional)",
                text: $viewModel.minPurchaseText,
                placeholder: "8",
                keyboardType: .decimalPad,
                identifier: "mailOffers.composer.minPurchase",
                leadingText: "$"
            )
            label("Expires after")
            MailComposerExpiryPicker(viewModel: viewModel)
            PantopusTextField(
                "Code prefix (optional)",
                text: $viewModel.codePrefix,
                placeholder: MailOffersFormat.monogram(viewModel.businessName),
                identifier: "mailOffers.composer.codePrefix"
            )
            Text("2 to 8 letters or numbers. Each home gets its own single-use code after it.")
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextMuted)
                .fixedSize(horizontal: false, vertical: true)
            label("Where it can be used")
            MailOffersChoice(
                options: placesToUse,
                selection: viewModel.couponMode,
                identifier: "mailOffers.composer.redeem"
            ) { viewModel.redemptionMode = $0 }
            if viewModel.isInStoreOnlyOffer {
                Text("A free item or a two-for-one is used in store, where staff can see the item.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("mailOffers.composer.inStoreOnly")
            }
            if viewModel.offersOrdering, !viewModel.orderTargets.isEmpty {
                MailComposerOrderTargetList(viewModel: viewModel)
            }
        }
        .task(id: viewModel.offersOrdering) { await viewModel.loadOrderTargets() }
    }

    /// Where the coupon can be used; a free item and a two-for-one are used in store only.
    private var placesToUse: [ChipPicker.Option] {
        let inStore = ChipPicker.Option(id: "instore", label: "Show QR in store")
        if viewModel.isInStoreOnlyOffer { return [inStore] }
        return [
            .init(id: "both", label: "Both (recommended)"),
            .init(id: "online", label: "Order on Pantopus"),
            inStore
        ]
    }

    private func label(_ text: String) -> some View {
        Text(text)
            .scaledFont(12)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    // MARK: Fine print

    private var finePrintCard: some View {
        MailOffersCard(title: "Fine print", identifier: "mailOffers.composer.finePrintCard") {
            if viewModel.writesOwnFinePrint {
                PantopusTextField(
                    "Your fine print",
                    text: $viewModel.finePrintText,
                    placeholder: "One per household. Valid for 14 days.",
                    identifier: "mailOffers.composer.finePrint",
                    axis: .vertical
                )
            } else {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    ForEach(viewModel.autoFinePrint, id: \.self) { line in
                        MailOffersNoteLine(icon: .check, text: line)
                    }
                }
                Text("Written for you from your choices, in plain words.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            Toggle(isOn: $viewModel.writesOwnFinePrint) {
                Text("Write my own")
                    .scaledFont(14, weight: .medium)
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.businessSolid)
            .accessibilityIdentifier("mailOffers.composer.finePrintToggle")
            .onChange(of: viewModel.writesOwnFinePrint) { _, isOn in
                // Start from the written terms, so nothing has to be typed from scratch.
                if isOn, viewModel.finePrintText.isEmpty {
                    viewModel.finePrintText = viewModel.autoFinePrint.joined(separator: " ")
                }
            }
        }
    }
}
