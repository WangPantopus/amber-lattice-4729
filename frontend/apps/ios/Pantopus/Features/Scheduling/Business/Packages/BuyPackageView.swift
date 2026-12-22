//
//  BuyPackageView.swift
//  Pantopus
//
//  G10 Buy Package (customer) — Stream I15. Checkout sheet-style screen: owner
//  card, order summary with per-session math, eligibility, policy footnote, and
//  a Pay CTA that presents Stripe PaymentSheet. Matches `buypackage-frames.jsx`.
//  Tokens only.
//

import SwiftUI

struct BuyPackageView: View {
    @State private var model: BuyPackageViewModel
    @Environment(\.dismiss) private var dismiss

    init(
        owner: SchedulingOwner,
        packageId: String,
        pageSlug: String? = nil,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient = .shared
    ) {
        // Construct the presenter in the init body (not a default arg) so the
        // @MainActor initialiser is evaluated in-context, mirroring the VM build.
        _model = State(wrappedValue: BuyPackageViewModel(
            owner: owner,
            packageId: packageId,
            pageSlug: pageSlug,
            push: push,
            client: client,
            presenter: StripePaymentSheetPresenter()
        ))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            PkgTopBar(title: "Buy package") { dismiss() }
            content
        }
        .background(Theme.Color.appBg)
        .navigationBarBackButtonHidden(true)
        .task { await model.load() }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("scheduling.buyPackage")
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            loadingBody
        case .comingSoon:
            PkgComingSoon(title: "Packages")
        case let .error(message):
            PkgErrorState(message: message) { Task { await model.load() } }
        case .ready:
            if model.payState == .paid { paidBody } else { checkout }
        }
    }

    // MARK: Checkout

    private var checkout: some View {
        // Declined (frame 3) and already-owns-credits (frame 4) drop the intro
        // caption + eligibility row to keep the sheet focused, matching the JSX.
        let isDeclined = if case .declined = model.payState { true } else { false }
        let hasUpsell = model.existingCredit != nil
        let isPriceChanged = if case .priceChanged = model.payState { true } else { false }
        return VStack(spacing: Spacing.s0) {
            ScrollView {
                // Where the window holds two phone-wide columns: what they're buying on the left, how they pay on
                // the right; elsewhere one column in this order.
                let intro = !isDeclined && !hasUpsell && !model.isGuest
                WideColumns {
                    if intro {
                        Text("Save by buying sessions up front.")
                            .font(.system(size: 11.5))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .schedulingSection(.leading, order: 0, spacing: Spacing.s3)
                    }
                    if case let .declined(message) = model.payState {
                        declinedBanner(message).schedulingSection(
                            .leading,
                            order: 1,
                            spacing: Spacing.s3,
                            alignment: .center,
                            isFirst: true
                        )
                    }
                    if case let .priceChanged(message) = model.payState {
                        PkgNote(tone: .info, icon: .info, text: message)
                            .accessibilityIdentifier("scheduling.buyPackage.priceChanged")
                            .schedulingSection(.leading, order: 2, spacing: Spacing.s3, alignment: .center, isFirst: !intro)
                    }
                    ownerCard.schedulingSection(
                        .leading,
                        order: 3,
                        spacing: Spacing.s3,
                        alignment: .center,
                        isFirst: !(intro || isDeclined || isPriceChanged)
                    )
                    if hasUpsell {
                        upsellBanner(model.creditsLeft).schedulingSection(.leading, order: 4, spacing: Spacing.s3, alignment: .center)
                    }
                    summaryCard.schedulingSection(.leading, order: 5, spacing: Spacing.s3, alignment: .center)
                    if !isDeclined && !hasUpsell {
                        eligibleRow.schedulingSection(.leading, order: 6, spacing: Spacing.s3, alignment: .center)
                    }
                    if model.isGuest {
                        guestEmailCard.schedulingSection(.trailing, order: 7, spacing: Spacing.s3, alignment: .center)
                    }
                    payMethodRow.schedulingSection(.trailing, order: 8, spacing: Spacing.s3, alignment: .center)
                    footnote.schedulingSection(.trailing, order: 9, spacing: Spacing.s3, alignment: .center)
                }
                .padding(.bottom, Spacing.s3 + Spacing.s4)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s3)
            }
            PkgDock {
                PkgPrimaryButton(
                    label: model.payButtonLabel,
                    icon: .lock,
                    loading: model.payState == .paying
                ) { Task { await model.pay() } }
            }
        }
    }

    private var ownerCard: some View {
        HStack(spacing: 11) {
            ZStack {
                Circle().fill(SchedulingGradient.linear(for: model.theme.title.lowercased()))
                Icon(model.theme.icon, size: 18, color: Theme.Color.appTextInverse)
            }
            .frame(width: 38, height: 38)
            VStack(alignment: .leading, spacing: 1) {
                Text(model.sellerName ?? model.package?.name ?? "Package")
                    .font(.system(size: 13.5, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                Text("\(model.theme.title) provider")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer()
        }
        .padding(.horizontal, 13)
        .padding(.vertical, 11)
        .background(Theme.Color.appSurface)
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .pantopusShadow(.sm)
    }

    private var summaryCard: some View {
        let sessions = model.package?.sessionsCount ?? 0
        return PkgCard {
            Text(model.package?.name ?? "Package")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            line(label: "\(sessions) session\(sessions == 1 ? "" : "s") × \(model.perSessionLabel)", value: model.totalLabel)
            line(label: "Per session", value: model.perSessionLabel)
            Divider()
                .background(Theme.Color.appBorder)
                .padding(.vertical, 3)
            line(label: "Total", value: model.totalLabel, strong: true)
        }
    }

    private func line(label: String, value: String, strong: Bool = false) -> some View {
        HStack {
            Text(label)
                .font(.system(size: strong ? 13.5 : 12.5, weight: strong ? .bold : .medium))
                .foregroundStyle(strong ? Theme.Color.appText : Theme.Color.appTextStrong)
            Spacer()
            Text(value)
                .font(.system(size: strong ? 16 : 13, weight: .bold))
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
        }
    }

    private var eligibleRow: some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(.ticketCheck, size: 16, color: model.accent)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 2) {
                Text("Use credits on")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text(model.serviceLabel)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            Spacer()
        }
        .padding(.horizontal, 13)
        .padding(.vertical, 11)
        .background(model.theme.accentBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    /// Where the card is chosen: on the payment sheet that Pay opens.
    private var payMethodRow: some View {
        HStack(spacing: 11) {
            Icon(.creditCard, size: 16, color: Theme.Color.stripeBrand)
                .frame(width: 34, height: 24)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
            Text("You choose how to pay on the next step.")
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Spacer()
        }
        .padding(.horizontal, 13)
        .padding(.vertical, 11)
        .background(Theme.Color.appSurface)
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    /// Guest-email card (buypackage frame 2). View-only — the email input +
    /// "Sign in" link are not yet bound to an auth/receipt endpoint.
    private var guestEmailCard: some View {
        PkgCard {
            Text("Email")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextStrong)
            Text("you@email.com")
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.appTextMuted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 11)
                .padding(.vertical, 10)
                .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1.5))
            (
                Text("We'll send your receipt and credits here. ")
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    + Text("Sign in").foregroundStyle(Theme.Color.primaryInk).fontWeight(.bold)
            )
            .font(.system(size: 10.5))
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var footnote: some View {
        Text("You pay for the sessions now and book each one when you like.")
            .font(.system(size: 10.5))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func declinedBanner(_ message: String) -> some View {
        PkgNote(tone: .error, icon: .creditCard, text: message)
    }

    private func upsellBanner(_ remaining: Int) -> some View {
        VStack(spacing: 10) {
            HStack(alignment: .top, spacing: 9) {
                Icon(.ticket, size: 16, color: Theme.Color.info)
                    .padding(.top, 1)
                let plural = remaining == 1 ? "" : "s"
                Text("You already have \(remaining) credit\(plural) left on this package.")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            PkgGhostButton(label: "Use a credit instead") { model.useCreditInstead() }
        }
        .padding(.horizontal, 13)
        .padding(.vertical, 12)
        .background(Theme.Color.infoBg)
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.infoLight, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
    }

    // MARK: Paid / loading

    private var paidBody: some View {
        VStack(spacing: Spacing.s4) {
            Spacer()
            ZStack {
                Circle().fill(model.isConfirmed ? Theme.Color.successBg : Theme.Color.infoBg).frame(width: 72, height: 72)
                Icon(
                    model.isConfirmed ? .checkCircle : .clock,
                    size: 34,
                    color: model.isConfirmed ? Theme.Color.success : Theme.Color.info
                )
            }
            Text(model.isConfirmed ? "Credits added" : "Confirming your payment")
                .pantopusTextStyle(.h3)
                .foregroundStyle(Theme.Color.appText)
            Text(model.isConfirmed
                ? "Your package credits are ready. Book a session when you like."
                : "Your credits show in My packages as soon as the payment goes through.")
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 280)
            Spacer()
            if model.isConfirmed {
                PkgPrimaryButton(label: "View my packages", icon: .tag) { model.useCreditInstead() }
                    .padding(.horizontal, Spacing.s4)
            } else {
                PkgPrimaryButton(label: "Check again", icon: .rotateCw, loading: model.isChecking) {
                    Task { await model.checkAgain() }
                }
                .padding(.horizontal, Spacing.s4)
                .accessibilityIdentifier("scheduling.buyPackage.checkAgain")
            }
            PkgGhostButton(label: "Done") { dismiss() }
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.Color.appBg)
    }

    private var loadingBody: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            ForEach(0..<3, id: \.self) { _ in Shimmer(height: 72, cornerRadius: Radii.xl) }
            Spacer()
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
    }
}
