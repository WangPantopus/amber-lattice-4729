//
//  MailComposerOfferExtras.swift
//  Pantopus
//
//  Pieces of the composer's words step (Wave E, Surface 1, step 2): a postcard's button and link, a coupon's last day
//  (7, 14 or 30 days after delivery, or a date of the business's own), and what "Order on Pantopus" opens.
//

import SwiftUI

// MARK: - A postcard's button

@MainActor
struct MailComposerCTACard: View {
    @Bindable var viewModel: MailCampaignComposerViewModel

    var body: some View {
        MailOffersCard(title: "Button (optional)", identifier: "mailOffers.composer.ctaCard") {
            VStack(alignment: .trailing, spacing: Spacing.s1) {
                PantopusTextField(
                    "Button label",
                    text: $viewModel.ctaLabel,
                    placeholder: "See the menu",
                    identifier: "mailOffers.composer.cta.label"
                )
                Text("\(viewModel.ctaLabel.count)/\(MailCampaignComposerViewModel.ctaLabelLimit)")
                    .scaledFont(11.5)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .accessibilityLabel(
                        "\(viewModel.ctaLabel.count) of \(MailCampaignComposerViewModel.ctaLabelLimit) characters"
                    )
            }
            PantopusTextField(
                "Link",
                text: $viewModel.ctaURL,
                placeholder: "https://",
                keyboardType: .URL,
                contentType: .URL,
                identifier: "mailOffers.composer.cta.url"
            )
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            if let links = viewModel.help?.links, !links.isEmpty {
                MailOffersChoice(
                    options: links.map { .init(id: $0.key, label: $0.label) },
                    selection: links.first { $0.url == viewModel.ctaURL }?.key ?? "",
                    identifier: "mailOffers.composer.cta.link"
                ) { key in
                    if let link = links.first(where: { $0.key == key }) { viewModel.pickLink(link) }
                }
            }
            if let problem = viewModel.ctaLinkProblem {
                MailOffersNoteLine(icon: .alertCircle, text: problem, color: Theme.Color.error)
                    .accessibilityIdentifier("mailOffers.composer.cta.hint")
            } else {
                Text("A button under your message that opens this link. Leave both empty for no button.")
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

// MARK: - A coupon's last day

@MainActor
struct MailComposerExpiryPicker: View {
    @Bindable var viewModel: MailCampaignComposerViewModel

    var body: some View {
        MailOffersChoice(
            options: [
                .init(id: "7", label: "7 days"),
                .init(id: "14", label: "14 days"),
                .init(id: "30", label: "30 days"),
                .init(id: "custom", label: "Custom date")
            ],
            selection: viewModel.usesCustomExpiry ? "custom" : "\(viewModel.expiresInDays)",
            identifier: "mailOffers.composer.expiry"
        ) { viewModel.selectExpiry($0) }
        if viewModel.usesCustomExpiry {
            DatePicker(
                "Last day",
                selection: Binding(
                    get: { viewModel.customExpiryDate },
                    set: { viewModel.expiresOnDate = $0 }
                ),
                in: viewModel.expiryRange,
                displayedComponents: .date
            )
            .datePickerStyle(.compact)
            .tint(Theme.Color.businessSolid)
            .accessibilityIdentifier("mailOffers.composer.expiry.datePicker")
            Text("The offer can be used through the end of this day.")
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

// MARK: - What "Order on Pantopus" opens

@MainActor
struct MailComposerOrderTargetList: View {
    @Bindable var viewModel: MailCampaignComposerViewModel

    var body: some View {
        Text("What ordering opens")
            .scaledFont(12)
            .foregroundStyle(Theme.Color.appTextSecondary)
        VStack(spacing: Spacing.s2) {
            ForEach(viewModel.orderTargets) { option in
                row(option)
            }
        }
    }

    private func row(_ option: MailOrderTargetOptionDTO) -> some View {
        let isOn = viewModel.selectedOrderTarget?.id == option.id
        return Button { viewModel.selectOrderTarget(option) } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(isOn ? .checkCircle : .circle, size: 20, color: isOn ? Theme.Color.business : Theme.Color.appBorderStrong)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(option.label ?? "Checkout")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                    if let detail = option.detail, !detail.isEmpty {
                        Text(detail)
                            .scaledFont(12.5)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if !option.available {
                        Text("Finish setting up payouts to take orders here")
                            .scaledFont(12.5)
                            .foregroundStyle(Theme.Color.appTextMuted)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: Spacing.s1)
                if let price = option.priceCents, price > 0 {
                    Text(MailOffersFormat.shortDollars(cents: price))
                        .scaledFont(13.5, weight: .semibold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .background(isOn ? Theme.Color.businessBg : Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(isOn ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isOn ? 1.5 : 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("mailOffers.composer.orderTarget.\(option.type).\(option.targetId ?? "counter")")
    }
}
