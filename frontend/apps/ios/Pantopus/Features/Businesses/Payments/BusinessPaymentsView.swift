//
//  BusinessPaymentsView.swift
//  Pantopus
//
//  A10.7 owner surface — "Payments". Pushed from the Business owner
//  dashboard's Payments section row. One card that reads the business's
//  Stripe Connect account and offers exactly the action the current stage
//  allows: Connect · Continue setup · (waiting) · Open Stripe Dashboard.
//
//  Mirrors RN `src/components/business/tabs/PaymentsTab.tsx` and Android
//  `BusinessPaymentsScreen.kt`.
//

import SwiftUI

/// Owner-only Stripe Connect surface for a single business.
public struct BusinessPaymentsView: View {
    @State private var viewModel: BusinessPaymentsViewModel

    /// In a sheet the page isn't a card: the sheet is one already.
    private let isInSheet: Bool

    public init(businessId: String, isInSheet: Bool = false) {
        _viewModel = State(initialValue: BusinessPaymentsViewModel(businessId: businessId))
        self.isInSheet = isInSheet
    }

    /// Preview / test seam.
    init(viewModel: BusinessPaymentsViewModel) {
        _viewModel = State(initialValue: viewModel)
        isInSheet = false
    }

    public var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(Theme.Color.appBg)
            .navigationTitle("Payments")
            .navigationBarTitleDisplayMode(.inline)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("businessPayments.screen")
            .task { await viewModel.load() }
            .refreshable { await viewModel.refresh() }
            .overlay(alignment: .bottom) { actionToast }
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            loadingSkeleton
        case let .loaded(payload):
            ScrollView {
                page(account: payoutCard(payload), note: footnote)
            }
            .accessibilityIdentifier("businessPayments.loaded")
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load payments",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.refresh() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .accessibilityIdentifier("businessPayments.error")
        }
    }

    /// One card in the middle of the page: on a big screen, except in a sheet.
    private var isShortPage: Bool {
        WideLayout.isBigScreen && !isInSheet
    }

    /// The account over its note: two cards on a phone and in a sheet; on a big screen a short page, one card in the
    /// middle.
    private func page(account: some View, note: some View) -> some View {
        VStack(spacing: Spacing.s0) {
            account
            if isShortPage {
                Rectangle()
                    .fill(Theme.Color.appBorderSubtle)
                    .frame(height: 1)
                    .padding(.vertical, Spacing.s4)
            }
            note.padding(.top, isShortPage ? Spacing.s0 : Spacing.s3)
        }
        .padding(isShortPage ? Spacing.s0 : Spacing.s4)
        // A wide sheet keeps the two at a reading width.
        .frame(maxWidth: isInSheet ? 640 : nil)
        .frame(maxWidth: .infinity)
        .shortPageCard(isOn: !isInSheet, padding: Spacing.s5)
    }

    // MARK: - Loading

    private var loadingSkeleton: some View {
        ScrollView {
            page(
                account: Shimmer(height: 190, cornerRadius: Radii.lg),
                note: Shimmer(height: isShortPage ? 44 : 68, cornerRadius: Radii.lg)
            )
        }
        .scrollDisabled(true)
        .accessibilityIdentifier("businessPayments.loading")
    }

    // MARK: - Payout card

    private func payoutCard(_ payload: BusinessPaymentsContent) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Business payout account")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Where this business's payments go.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }

            statusBanner(payload)

            if payload.stage == .onboarded {
                HStack(spacing: Spacing.s2) {
                    statBox(label: "Card payments", value: payload.chargesEnabled ? "Enabled" : "Disabled")
                    statBox(label: "Payouts", value: payload.payoutsEnabled ? "Enabled" : "Disabled")
                }
            }

            primaryAction(payload)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(PaymentsPart(isCard: !isShortPage, padding: 14))
        .accessibilityIdentifier("businessPayments.payoutCard")
    }

    private func statusBanner(_ payload: BusinessPaymentsContent) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(bannerIcon(payload.stage), size: 18, strokeWidth: 2, color: bannerAccent(payload.stage))
            VStack(alignment: .leading, spacing: 2) {
                Text(payload.headline)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(payload.subcopy)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(bannerBackground(payload.stage))
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("businessPayments.statusBanner")
    }

    private func bannerIcon(_ stage: BusinessPayoutStage) -> PantopusIcon {
        switch stage {
        case .onboarded: .checkCircle
        case .verifying: .clock
        case .setupIncomplete: .alertCircle
        case .notConnected: .creditCard
        }
    }

    private func bannerAccent(_ stage: BusinessPayoutStage) -> Color {
        switch stage {
        case .onboarded: Theme.Color.success
        case .verifying: Theme.Color.info
        case .setupIncomplete: Theme.Color.warning
        case .notConnected: Theme.Color.business
        }
    }

    private func bannerBackground(_ stage: BusinessPayoutStage) -> Color {
        switch stage {
        case .onboarded: Theme.Color.successBg
        case .verifying: Theme.Color.infoBg
        case .setupIncomplete: Theme.Color.warningBg
        case .notConnected: Theme.Color.businessBg
        }
    }

    private func statBox(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.system(size: 10.5, weight: .semibold))
                .tracking(0.4)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text(value)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    /// True while a Stripe-hosted page is being opened.
    private var isBusy: Bool {
        viewModel.action == .connecting
    }

    @ViewBuilder private func primaryAction(_ payload: BusinessPaymentsContent) -> some View {
        switch payload.stage {
        case .notConnected:
            PrimaryButton(title: "Connect with Stripe", isLoading: isBusy) {
                await viewModel.connect()
            }
            .accessibilityIdentifier("businessPayments.connect")
        case .setupIncomplete:
            PrimaryButton(title: "Continue setup", isLoading: isBusy) {
                await viewModel.continueSetup()
            }
            .accessibilityIdentifier("businessPayments.continueSetup")
        case .verifying:
            Text("Verification pending…")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.vertical, Spacing.s3)
                .accessibilityIdentifier("businessPayments.verifying")
        case .onboarded:
            GhostButton(title: "Open Stripe Dashboard") {
                await viewModel.openDashboard()
            }
            .accessibilityIdentifier("businessPayments.openDashboard")
        }
    }

    private var footnote: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.shield, size: 14, color: Theme.Color.business)
            Text(
                "The business's own payout account: Stripe asks for its details (its EIN, or your SSN as a "
                    + "sole proprietor). Only the primary owner can set it up."
            )
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(PaymentsPart(isCard: !isShortPage, padding: Spacing.s3))
    }

    // MARK: - Action toast

    @ViewBuilder private var actionToast: some View {
        if case let .failed(message) = viewModel.action {
            Text(message)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .frame(maxWidth: WideLayout.isBigScreen ? ToastView.maximumWidth : .infinity, alignment: .leading)
                .background(Theme.Color.errorSolid)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .padding(Spacing.s4)
                .besideFoldKeepingSize()
                .accessibilityIdentifier("businessPayments.actionToast")
                .onTapGesture { viewModel.clearAction() }
                .task {
                    try? await Task.sleep(nanoseconds: 4_000_000_000)
                    viewModel.clearAction()
                }
        }
    }
}

/// A card of its own, or a part that lies on the page's one card.
private struct PaymentsPart: ViewModifier {
    let isCard: Bool
    let padding: CGFloat

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        content
            .padding(isCard ? padding : Spacing.s0)
            .background(shape.fill(isCard ? Theme.Color.appSurface : Color.clear))
            .overlay(shape.stroke(isCard ? Theme.Color.appBorder : Color.clear, lineWidth: 1))
    }
}

#Preview("Not connected") {
    NavigationStack {
        BusinessPaymentsView(
            viewModel: BusinessPaymentsViewModel(
                businessId: "biz",
                content: BusinessPaymentsContent(
                    stage: .notConnected,
                    chargesEnabled: false,
                    payoutsEnabled: false
                )
            )
        )
    }
}

#Preview("Onboarded") {
    NavigationStack {
        BusinessPaymentsView(
            viewModel: BusinessPaymentsViewModel(
                businessId: "biz",
                content: BusinessPaymentsContent(
                    stage: .onboarded,
                    chargesEnabled: true,
                    payoutsEnabled: true
                )
            )
        )
    }
}
