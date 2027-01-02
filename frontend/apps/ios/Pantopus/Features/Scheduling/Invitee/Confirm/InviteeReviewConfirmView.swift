//
//  InviteeReviewConfirmView.swift
//  Pantopus
//
//  D2 Review & Confirm / Checkout (Stream I6). The who/what/when/where summary
//  with the booker's answers, an optional invoice-style price block + Stripe
//  payment section (behind `SchedulingFeatureFlags.paidEnabled`), a refund line,
//  and a sticky Confirm / Pay & book CTA. A 409 surfaces the Foundation
//  `SlotTakenSheet`; nothing is charged. Renders loading / ready / confirming /
//  error, wrapped in the offline banner.
//

import SwiftUI

struct InviteeReviewConfirmView: View {
    @State private var viewModel: InviteeReviewConfirmViewModel
    @Environment(\.dismiss) private var dismiss

    init(viewModel: InviteeReviewConfirmViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    var body: some View {
        @Bindable var viewModel = viewModel
        let sending = viewModel.attempt.current && viewModel.state == .confirming
        return content
            .background(Theme.Color.appBg)
            .navigationTitle("Review & confirm")
            .navigationBarTitleDisplayMode(.inline)
            .navigationBarBackButtonHidden(sending)
            .interactiveDismissDisabled(sending)
            .bookingPaymentScreen(viewModel.paymentScreen) { Task { viewModel.showReceiptOnReturn() } }
            .task { await viewModel.load() }
            .onChange(of: viewModel.attempt.current) { _, current in
                if !current {
                    viewModel.showSlotTakenSheet = false
                    viewModel.showPolicySheet = false
                }
            }
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("scheduling.inviteeReviewConfirm")
            .sheet(isPresented: $viewModel.showSlotTakenSheet) { slotTakenSheet }
            .sheet(isPresented: $viewModel.showPolicySheet) {
                CancellationPolicySheet(policy: viewModel.policyDisplay, accent: viewModel.accent) {
                    viewModel.showPolicySheet = false
                }
                .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
            }
    }

    @ViewBuilder
    private var content: some View {
        if !viewModel.attempt.current {
            ConfirmBanner(
                tone: .warning,
                icon: .alertTriangle,
                title: "This booking or sign-in changed",
                message: "Go back and check the original booking before trying again."
            )
            .padding(Spacing.s4)
            .readableColumn()
        } else {
            currentReview
        }
    }

    @ViewBuilder
    private var currentReview: some View {
        switch viewModel.state {
        case .loading:
            loadingScroll
        case .ready, .confirming, .termsChanged, .timeReleased:
            reviewScroll
        case .checkOriginal, .providerChanged, .invitationChanged:
            recovery
        case let .error(message):
            errorState(message)
        }
    }

    private var footer: some View {
        ConfirmFooter(underTrailingColumn: hasPaymentColumn) {
            if viewModel.state.needsNewReview {
                ConfirmPrimaryButton(label: "Review service and times", accent: viewModel.accent) { dismiss() }
                    .accessibilityIdentifier("scheduling.inviteeReviewConfirm.reviewChanges")
            } else if viewModel.state == .confirming {
                ConfirmShimmerButton(label: viewModel.asksApproval ? "Sending your request" : "Confirming your booking")
            } else if viewModel.slotTakenActive {
                ConfirmPrimaryButton(label: "See other times", accent: viewModel.accent) { viewModel.presentSlotTaken() }
            } else {
                ConfirmPrimaryButton(
                    label: viewModel.ctaLabel,
                    icon: viewModel.ctaIcon,
                    accent: viewModel.accent,
                    isDisabled: viewModel.needsDetails || viewModel.waitsForCredits || viewModel.couponWaitLabel != nil
                ) {
                    Task { await viewModel.confirm() }
                }
                .accessibilityIdentifier("scheduling.inviteeReviewConfirm.cta")
            }
            if viewModel.showsPaidSurfaces, !viewModel.state.needsNewReview {
                HStack(spacing: Spacing.s1) {
                    Icon(.info, size: 11, color: Theme.Color.appTextMuted)
                    Text("We'll confirm once payment clears.")
                        .font(.system(size: 10))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
        }
    }

    // MARK: - Price block

    /// Nothing is paid now: when it is, in the server's words.
    private func payLine(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            noteLine(text, icon: .creditCard)
                .accessibilityIdentifier("scheduling.inviteeReviewConfirm.pay")
            ReviewCouponNote(viewModel: viewModel)
        }
    }

    private var approvalLine: some View {
        noteLine("\(viewModel.page?.businessName ?? "The host") confirms each booking", icon: .clock)
            .accessibilityIdentifier("scheduling.inviteeReviewConfirm.approval")
    }

    private func noteLine(_ text: String, icon: PantopusIcon) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(icon, size: 14, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text(text)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var priceSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ConfirmOverline("Price")
            totalsBox
            ReviewCouponNote(viewModel: viewModel)
            if viewModel.isDeposit { depositNote }
        }
    }

    private var totalsBox: some View {
        VStack(spacing: Spacing.s0) {
            if let row = viewModel.priceRow { priceLineRow(label: row.label, amount: row.amount) }
            if let row = viewModel.couponRow { priceLineRow(label: row.label, amount: row.amount) }
            Rectangle()
                .fill(Theme.Color.appBorder)
                .frame(height: 1)
                .padding(.top, Spacing.s2)
                .padding(.bottom, 6)
            if let balance = viewModel.balanceLabel {
                totalRow(title: "Due now", amount: viewModel.dueNowLabel, hero: true)
                HStack(alignment: .firstTextBaseline) {
                    Text("Balance after your visit")
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    Spacer()
                    Text(balance)
                        .font(.system(size: 13, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appTextStrong)
                }
                .padding(.top, 6)
            } else {
                totalRow(title: "Total", amount: viewModel.dueNowLabel, hero: true)
            }
        }
        .padding(.horizontal, 13)
        .padding(.vertical, Spacing.s2)
        .background(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(Theme.Color.appSurfaceMuted)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
        )
    }

    private func priceLineRow(label: String, amount: String) -> some View {
        HStack {
            Text(label)
            Spacer()
            Text(amount)
                .monospacedDigit()
        }
        .font(.system(size: 12.5, weight: .semibold))
        .foregroundStyle(Theme.Color.appText)
        .padding(.vertical, Spacing.s1)
    }

    private func totalRow(title: String, amount: String, hero _: Bool) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Spacer()
            Text(amount)
                .font(.system(size: 22, weight: .heavy))
                .monospacedDigit()
                .foregroundStyle(viewModel.accent)
        }
    }

    private var depositNote: some View {
        // Bold the "<amount> deposit" span, matching the JSX `DepositNote` <b>.
        (
            Text("You pay a ")
                + Text("\(viewModel.dueNowLabel) deposit").fontWeight(.bold).foregroundColor(Theme.Color.appTextStrong)
                + Text(" now. The rest is due after your visit.")
        )
        .font(.system(size: 11))
        .foregroundStyle(Theme.Color.appTextSecondary)
        .fixedSize(horizontal: false, vertical: true)
    }

    /// What comes back on cancelling, where something is paid now: in the server's words at a business, and nothing else.
    @ViewBuilder
    private var refund: some View {
        if let text = viewModel.chargedEvent?.refundText {
            noteLine(text, icon: .shieldCheck)
                .accessibilityIdentifier("scheduling.inviteeReviewConfirm.refund")
        } else if viewModel.page?.businessName == nil {
            refundLink
        }
    }

    private var refundLink: some View {
        Button { viewModel.showPolicySheet = true } label: {
            HStack(spacing: Spacing.s1) {
                Icon(.shieldCheck, size: 13, color: Theme.Color.appTextMuted)
                Text(viewModel.refundSummary)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text("Refund policy")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(viewModel.accent)
                Spacer(minLength: Spacing.s0)
            }
            .marginRowPointer()
            .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 15)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: - Payment

    private var securedLine: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.lock, size: 12, color: Theme.Color.appTextMuted)
            Text("Payments secured by Stripe")
                .font(.system(size: 10.5))
                .foregroundStyle(Theme.Color.appTextMuted)
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: - Banners / states

    private var slotTakenBanner: some View {
        ConfirmBanner(
            tone: .error,
            icon: .calendarX,
            title: viewModel.slotTakenTitle,
            message: viewModel.slotTakenBannerBody,
            linkLabel: "See other times"
        ) { viewModel.presentSlotTaken() }
    }

    private var needDetailsNote: some View {
        Button { dismiss() } label: {
            ConfirmBanner(
                tone: .info,
                icon: .info,
                title: "Add your details to continue",
                message: "Head back to enter your name and email."
            )
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
    }

    private var slotTakenSheet: some View {
        SlotTakenSheet(
            mode: viewModel.slotTakenAlternatives.isEmpty ? .fullyBooked : .alternatives,
            alternatives: viewModel.slotTakenAlternatives,
            takenTimeLabel: viewModel.slotTakenLabel,
            timeZoneIdentifier: viewModel.tz,
            accent: viewModel.accent,
            onSelect: { viewModel.selectAlternative($0) },
            onPickAnotherTime: {
                viewModel.showSlotTakenSheet = false
                dismiss()
            }
        )
        .dismissesOnEscape()
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
    }

    private func errorState(_ message: String) -> some View {
        VStack {
            Spacer(minLength: Spacing.s0)
            EmptyState(
                icon: .alertTriangle,
                headline: message,
                subcopy: "Your time is still held — try again.",
                cta: .init(title: "Try again") { await viewModel.refresh() }
            )
            Spacer(minLength: Spacing.s0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var loadingScroll: some View {
        ScrollView {
            WideColumns {
                Shimmer(height: 200, cornerRadius: Radii.xl).schedulingSection(.leading, order: 0, spacing: Spacing.s3)
                Shimmer(height: 80, cornerRadius: Radii.lg).schedulingSection(.trailing, order: 1, spacing: Spacing.s3)
            }
            .wideColumnsMargins(13)
            .padding(.vertical, Spacing.s3)
        }
        .wideColumnsScreen()
        .accessibilityLabel("Loading review")
    }
}

private extension InviteeReviewConfirmView {
    var recovery: some View {
        let check = viewModel.state == .checkOriginal
        let bookings = check && viewModel.attempt.signedIn && !viewModel.otherRecipient
        let changed = viewModel.state == .invitationChanged ? "The offered time changed" : "This provider is no longer available"
        let original = bookings
            ? "Check My bookings before trying again. We couldn’t verify this appointment."
            : "Check the booking email before trying again. We couldn’t verify this appointment."
        return ScrollView {
            ConfirmBanner(
                tone: .warning,
                icon: .alertTriangle,
                title: check ? "Check your original booking" : changed,
                message: check ? original : "Review who’s available and choose a time again."
            )
            .padding(Spacing.s4)
            .readableColumn()
        }
        .safeAreaInset(edge: .bottom) {
            ConfirmFooter {
                ConfirmPrimaryButton(label: bookings ? "My bookings" : "Back to available times", accent: viewModel.accent) {
                    if bookings { viewModel.push(.customerMyBookings) } else { dismiss() }
                }
            }
        }
    }

    var reviewScroll: some View {
        ScrollView {
            // Where the screen holds two phone-wide columns: the booking on the left, what it costs and how it's paid
            // on the right; elsewhere one column in this order.
            WideColumns {
                if let banner = viewModel.inlineBanner {
                    ConfirmBanner(tone: banner.tone, icon: banner.icon, title: banner.title, message: banner.message)
                        .schedulingSection(.leading, order: 0, spacing: Spacing.s3, alignment: .center)
                }
                if viewModel.slotTakenActive {
                    slotTakenBanner
                        .schedulingSection(
                            .leading,
                            order: 1,
                            spacing: Spacing.s3,
                            alignment: .center,
                            isFirst: viewModel.inlineBanner == nil
                        )
                }
                BookingSummaryCard(summary: viewModel.summary, showAnswers: true)
                    .whileConfirming(confirming)
                    .schedulingSection(
                        .leading,
                        order: 2,
                        spacing: Spacing.s3,
                        alignment: .center,
                        isFirst: !hasBannerAbove
                    )
                if let host = viewModel.host {
                    noteLine("With \(host.name)", icon: .userRound)
                        .accessibilityIdentifier("scheduling.inviteeReviewConfirm.host")
                        .whileConfirming(confirming)
                        .schedulingSection(.leading, order: 3, spacing: Spacing.s3, alignment: .center)
                }
                if viewModel.creditTitle != nil {
                    creditChoice
                        .whileConfirming(confirming)
                        .schedulingSection(.trailing, order: 4, spacing: Spacing.s3, alignment: .center)
                }
                if viewModel.showsPaidSurfaces {
                    priceSection
                        .whileConfirming(confirming)
                        .schedulingSection(.trailing, order: 5, spacing: Spacing.s3, alignment: .center)
                } else if !viewModel.usesCredit, let pay = viewModel.eventType?.priceLine {
                    payLine(pay)
                        .whileConfirming(confirming)
                        .schedulingSection(.trailing, order: 5, spacing: Spacing.s3, alignment: .center)
                }
                if viewModel.asksApproval {
                    approvalLine
                        .whileConfirming(confirming)
                        .schedulingSection(.trailing, order: 6, spacing: Spacing.s3, alignment: .center)
                }
                if viewModel.showsPaidSurfaces {
                    refund
                        .whileConfirming(confirming)
                        .schedulingSection(.trailing, order: 7, spacing: Spacing.s3, alignment: .center)
                    securedLine
                        .whileConfirming(confirming)
                        .schedulingSection(.trailing, order: 8, spacing: Spacing.s3, alignment: .center)
                }
                if viewModel.needsDetails {
                    needDetailsNote
                        .whileConfirming(confirming)
                        .schedulingSection(
                            .trailing,
                            order: 9,
                            spacing: Spacing.s3,
                            alignment: .center
                        )
                }
            }
            .wideColumnsMargins(13)
            .padding(.vertical, Spacing.s3)
        }
        .safeAreaInset(edge: .bottom) { footer }
        .wideColumnsScreen()
    }

    /// Something stands in the right-hand column (what it costs, how it's paid, who approves it); without it the page is
    /// one centred column, and so is its button.
    private var hasPaymentColumn: Bool {
        viewModel.creditTitle != nil || viewModel.showsPaidSurfaces || viewModel.asksApproval || viewModel.needsDetails
            || (!viewModel.usesCredit && viewModel.eventType?.priceLine != nil)
    }

    var confirming: Bool {
        viewModel.state == .confirming || viewModel.state.needsNewReview
    }

    /// A banner sits above the booking summary.
    var hasBannerAbove: Bool {
        viewModel.inlineBanner != nil || viewModel.slotTakenActive
    }

    /// A package they bought pays for it, unless they would rather pay and keep the session.
    var creditChoice: some View {
        Toggle(isOn: $viewModel.usesCredit) {
            VStack(alignment: .leading, spacing: 1) {
                Text(viewModel.creditTitle ?? "")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text([viewModel.credit?.bookingPackage?.name, "nothing to pay now"].compactMap { $0 }.joined(separator: " \u{00B7} "))
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .tint(viewModel.accent)
        .disabled(viewModel.unpaidToken != nil)
        .padding(13)
        .background(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .fill(Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
        )
        .accessibilityIdentifier("scheduling.inviteeReviewConfirm.credit")
    }
}

#if DEBUG
#Preview("Free") {
    NavigationStack { InviteeReviewConfirmView(viewModel: .previewFree()) }
}

#Preview("Paid") {
    NavigationStack { InviteeReviewConfirmView(viewModel: .previewPaid()) }
}
#endif

private extension View {
    /// Dimmed and not tappable while the booking is being confirmed.
    func whileConfirming(_ confirming: Bool) -> some View {
        opacity(confirming ? 0.85 : 1).disabled(confirming)
    }
}
