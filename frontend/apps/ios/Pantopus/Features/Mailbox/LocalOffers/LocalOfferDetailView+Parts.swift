//
//  LocalOfferDetailView+Parts.swift
//  Pantopus
//
//  The offer page's small pieces: the ticket's stub, the redeemed line, the quiet actions and the banners.
//

import SwiftUI

extension LocalOfferDetailView {
    func stubLabel(_ offer: LocalOfferDTO) -> String {
        if offer.isRedeemed { return "Redeemed" }
        if offer.isExpired { return "Expired" }
        return offer.creative.isCoupon ? "Single use" : "Local mail"
    }

    /// "Redeemed at Brass Owl Bakery · Saved $6.13".
    func redeemedLine(_ offer: LocalOfferDTO) -> String {
        var line = "Redeemed at \(offer.business.name)"
        if let cents = offer.redemption?.discountAppliedCents, cents > 0 {
            line += " \u{00B7} Saved \(CounterPayViewModel.dollars(cents))"
        }
        return line
    }

    /// "25% OFF" on a button reads "25% off".
    static func spoken(_ pill: String) -> String {
        pill.lowercased()
    }

    /// Who it is from, and the way to their page.
    func businessCard(_ offer: LocalOfferDTO) -> some View {
        Button { viewModel.openBusinessPage() } label: {
            HStack(spacing: Spacing.s3) {
                LocalOfferMonogram(
                    text: offer.business.monogram, logoURL: offer.business.logoUrl.flatMap(URL.init(string:)), size: 40
                )
                VStack(alignment: .leading, spacing: 2) {
                    Text("FROM")
                        .font(.system(size: 11, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Text(offer.business.name)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    if offer.business.verified {
                        HStack(spacing: Spacing.s1) {
                            Icon(.badgeCheck, size: 13, strokeWidth: 2.2, color: Theme.Color.success)
                            Text(offer.business.verification?.text ?? "Verified business")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(Theme.Color.success)
                        }
                    }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s1)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextSecondary)
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(Rectangle())
            .pointerCardHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("From \(offer.business.name). Opens their page")
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("localOfferDetail.business")
    }

    /// "Why am I seeing this?", in the server's words.
    @ViewBuilder
    func whyCard(_ offer: LocalOfferDTO) -> some View {
        if let why = offer.why {
            MailOffersCard(title: "Why am I seeing this?", identifier: "localOfferDetail.why") {
                Text(why.text)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                MailQuietText(why.privacy)
            }
        }
    }

    /// "Is this useful?": one answer at a time. The business never sees it.
    @ViewBuilder
    func usefulCard(_ offer: LocalOfferDTO) -> some View {
        if !offer.feedbackChoices.isEmpty {
            MailOffersCard(title: "Is this useful?", identifier: "localOfferDetail.useful") {
                MailOffersChoice(
                    options: offer.feedbackChoices.map { .init(id: $0.key, label: $0.label) },
                    selection: offer.feedback ?? "",
                    identifier: "localOfferDetail.say"
                ) { what in Task { await viewModel.say(what) } }
                    .disabled(viewModel.isSaying)
                MailQuietText("\(offer.business.name) never sees this.")
            }
        }
    }

    func quietAction(
        icon: PantopusIcon,
        title: String,
        identifier: String,
        enabled: Bool = true,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button { action() } label: {
            VStack(spacing: Spacing.s1) {
                Icon(icon, size: 18, color: enabled ? Theme.Color.primaryInk : Theme.Color.success)
                Text(title)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(enabled ? Theme.Color.appText : Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.85)
            }
            .frame(maxWidth: .infinity, minHeight: 60)
            .padding(.horizontal, Spacing.s1)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(Rectangle())
            .pointerLift()
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityIdentifier(identifier)
    }

    func banner(icon: PantopusIcon, text: String, ink: Color, fill: Color) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(icon, size: 18, color: ink)
            Text(text)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(fill)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    /// Why the coupon can't be used now, and the way to have it back. With no end time an order that was sent has it: that
    /// is called off from the order, never from here.
    func heldLine(_ held: LocalOfferRedemptionDTO) -> some View {
        let end = MailOffersFormat.date(held.reservedUntil)
        let line = end.map { "A checkout is holding this coupon until \($0.formatted(date: .omitted, time: .shortened))." }
            ?? "An order is using this coupon. If the order ends without it, the coupon comes back."
        return VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(line)
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if end != nil, let version = held.reservationVersion {
                Button { Task { await viewModel.cancelCheckout(version: version) } } label: {
                    Text(viewModel.isCancellingCheckout ? "Cancelling\u{2026}" : "Cancel that checkout")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .disabled(viewModel.isCancellingCheckout)
                .accessibilityIdentifier("localOfferDetail.cancelCheckout")
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("localOfferDetail.held")
    }
}
