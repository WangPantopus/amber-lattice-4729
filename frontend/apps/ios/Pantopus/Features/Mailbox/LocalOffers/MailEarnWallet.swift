//
//  MailEarnWallet.swift
//  Pantopus
//
//  Tier E3's resident Earn wallet (Wave E, Surface 4; A10.11 Earn's dark
//  balance hero, `docs/designs/A10/earn-frames.jsx`, over the canonical
//  Wallet). It exists only where `GET /api/mailbox/v2/earn/summary` answers:
//  everywhere else that route is a 404 and nothing here is drawn, said or
//  reachable. The balance is the person's real Wallet balance, earnings only,
//  and Cash out opens the Wallet's own withdrawal to their bank. Every figure
//  is the server's text.
//

import Observation
import SwiftUI

/// The small card under the Local Offers shelf: what can be cashed out and what is still clearing.
@MainActor
struct MailEarnWalletCard: View {
    let summary: MailEarnSummaryDTO
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button { onOpen() } label: {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack {
                    Text("Earned from local mail")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextInverse.opacity(0.9))
                    Spacer()
                    Icon(.chevronRight, size: 14, color: Theme.Color.appTextInverse.opacity(0.8))
                }
                HStack(alignment: .lastTextBaseline) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(summary.wallet.availableText)
                            .font(.system(size: 26, weight: .heavy))
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appTextInverse)
                        Text("Available to cash out to your bank")
                            .font(.system(size: 11.5))
                            .foregroundStyle(Theme.Color.appTextInverse.opacity(0.8))
                    }
                    Spacer(minLength: Spacing.s2)
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(summary.clearing.totalText)
                            .font(.system(size: 15, weight: .bold))
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.appTextInverse)
                        Text("Clearing (\(summary.clearing.hours)h)")
                            .font(.system(size: 11.5))
                            .foregroundStyle(Theme.Color.appTextInverse.opacity(0.8))
                    }
                }
            }
            .padding(Spacing.s4)
            .background(
                LinearGradient(
                    colors: [Theme.Color.primary900, Theme.Color.primary700],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            // White words on the dark hero in either appearance.
            .environment(\.colorScheme, .light)
            .contentShape(Rectangle())
            .pointerLift(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            "Earned from local mail. \(summary.wallet.availableText) available to cash out, "
                + "\(summary.clearing.totalText) clearing."
        )
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("mailEarn.card")
    }
}

@Observable
@MainActor
final class MailEarnWalletViewModel {
    enum State: Equatable {
        case loading
        case loaded(MailEarnSummaryDTO)
        /// Earn isn't open where the person lives (any more): nothing to show.
        case unavailable
        case error(message: String)
    }

    private(set) var state: State
    /// "Earn from verified local mailers": the person's own switch; nil until the server says.
    private(set) var optedIn: Bool?
    private(set) var isSavingPreference = false
    private let api: APIClient

    init(seed: MailEarnSummaryDTO?, api: APIClient = .shared) {
        state = seed.map { .loaded($0) } ?? .loading
        optedIn = seed?.optedIn
        self.api = api
    }

    /// Off, offers still arrive and can be clipped; reads just aren't paid.
    func setOptedIn(_ on: Bool) async {
        guard !isSavingPreference else { return }
        let before = optedIn
        optedIn = on
        isSavingPreference = true
        defer { isSavingPreference = false }
        do {
            let answer: MailEarnPreference = try await api.request(MailOffersEndpoints.earnPreference(optedIn: on))
            optedIn = answer.optedIn
            NotificationCenter.default.post(name: .localOffersChanged, object: nil)
        } catch {
            optedIn = before
        }
    }

    func load() async {
        do {
            let answer: MailEarnSummaryResponse = try await api.request(MailOffersEndpoints.earnSummary())
            state = .loaded(answer.earn)
            if !isSavingPreference { optedIn = answer.earn.optedIn }
        } catch {
            if case .notFound = error as? APIError {
                state = .unavailable
            } else if case .loaded = state {
                // Keep what is on screen.
            } else {
                state = .error(message: (error as? APIError)?.errorDescription ?? "Couldn't load your earnings.")
            }
        }
    }
}

@MainActor
struct MailEarnWalletView: View {
    @State private var viewModel: MailEarnWalletViewModel
    @State private var showsWallet = false
    /// The page's width: the balance goes beside the history where it holds two columns.
    @State private var pageWidth: CGFloat = 0
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(seed: MailEarnSummaryDTO?) {
        _viewModel = State(initialValue: MailEarnWalletViewModel(seed: seed))
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            topBar
            content
        }
        // Measured in every state, so the loaded page is laid out at its width from the start.
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { pageWidth = $0 }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .navigationDestination(isPresented: $showsWallet) {
            // The canonical Wallet: its own device check and its own withdrawal to the bank.
            // swiftlint:disable:next trailing_closure
            WalletView(onBack: { showsWallet = false })
                .toolbar(.hidden, for: .navigationBar)
                // Its two columns (`wideColumnsScreen`) are laid out inside a reading column, which a push doesn't carry.
                .readableColumn()
        }
        .onChange(of: showsWallet) { _, showing in
            if !showing { Task { await viewModel.load() } }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailEarn")
    }

    private var topBar: some View {
        HStack {
            Button { dismiss() } label: {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier("mailEarn.back")
            Spacer()
            Text("Earn")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, Spacing.s2)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
        }
        .topBarSpansWindow()
    }

    /// Earnings clearing or paid: the history is worth a column beside the balance. A new earner's page (the balance
    /// and a footnote) keeps one column.
    private var showsHistoryBeside: Bool {
        guard case let .loaded(summary) = viewModel.state else { return false }
        return !summary.clearing.items.isEmpty || !summary.recent.isEmpty
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s4) {
                Shimmer(height: 170, cornerRadius: 18)
                Shimmer(height: 56, cornerRadius: Radii.lg)
                Shimmer(height: 120, cornerRadius: Radii.lg)
                Spacer()
            }
            .padding(Spacing.s4)
            // A form's width on a big window, as the page it stands in for.
            .mailPadFormWidth()
        case .unavailable:
            VStack {
                EmptyState(
                    icon: .mail,
                    headline: "Nothing here yet",
                    subcopy: "This isn't available where you live right now."
                )
                Spacer()
            }
            .padding(.top, Spacing.s8)
        case let .error(message):
            VStack {
                ErrorState(headline: "Couldn't load your earnings", message: message) { await viewModel.load() }
                Spacer()
            }
            .padding(.top, Spacing.s8)
            .padding(.horizontal, Spacing.s4)
        case let .loaded(summary):
            ScrollView {
                loaded(summary)
                    .padding(Spacing.s4)
                    // A form's width in one column; wider where the balance sits beside the history.
                    .mailPadFormWidth(showsHistoryBeside && WideLayout.splits(width: pageWidth, dynamicTypeSize: dynamicTypeSize)
                        ? MailPadLayout.twoColumnsWidth : MailPadLayout.formWidth)
            }
            .refreshable { await viewModel.load() }
        }
    }

    /// The balance, cashing out, the tax bar and the choice to earn in one column, and the clearing and paid history in
    /// the other where the page holds two (`WideColumns`); one column in this order elsewhere.
    private func loaded(_ summary: MailEarnSummaryDTO) -> some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                balance(summary)
            }
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s4) {
                history(summary)
            }
            .padding(.top, Spacing.s4)
            .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
        }
    }

    @ViewBuilder
    private func balance(_ summary: MailEarnSummaryDTO) -> some View {
        BalanceHero(
            overline: "Available to cash out",
            amount: summary.wallet.availableText,
            currencyCode: "USD",
            split: [
                .init(icon: .clock, overline: "Clearing (\(summary.clearing.hours)h)", value: summary.clearing.totalText),
                .init(icon: .calendar, overline: "This month", value: summary.thisMonthText),
                .init(icon: .trendingUp, overline: "Lifetime", value: summary.lifetimeText)
            ],
            tone: summary.wallet.frozen ? .holdTone : .default,
            holdHeadline: summary.wallet.frozen ? "Cash-out is paused" : nil,
            holdBody: summary.wallet.frozen ? "Your Wallet is on hold. Open your Wallet for the details." : nil
        )
        .accessibilityIdentifier("mailEarn.hero")
        PrimaryButton(title: "Cash out to bank", isEnabled: summary.wallet.canCashOut) { showsWallet = true }
            .accessibilityIdentifier("mailEarn.cashOut")
        Text(cashOutNote(summary))
            .font(.system(size: 12))
            .foregroundStyle(Theme.Color.appTextMuted)
            .fixedSize(horizontal: false, vertical: true)
        taxStrip(summary.tax)
        if let optedIn = viewModel.optedIn {
            Toggle(isOn: Binding(get: { optedIn }, set: { on in Task { await viewModel.setOptedIn(on) } })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Earn from verified local mailers")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text("Off, you still get offers and coupons; reading them just isn't paid.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .tint(Theme.Color.primarySolid)
            .disabled(viewModel.isSavingPreference)
            .padding(14)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .accessibilityIdentifier("mailEarn.optIn")
        }
    }

    @ViewBuilder
    private func history(_ summary: MailEarnSummaryDTO) -> some View {
        if !summary.clearing.items.isEmpty {
            section("Clearing", rows: summary.clearing.items) { item in
                MailDates.parse(item.clearsAt).map { "Clears \($0.formatted(date: .abbreviated, time: .shortened))" } ?? "Clearing"
            }
            // A history to show: the page takes an iPad window's width for it beside the balance. The other states,
            // and a new earner's page (the balance and a footnote), keep the reading column.
            .wideColumnsScreen()
        }
        if !summary.recent.isEmpty {
            section("Paid to your Wallet", rows: summary.recent) { item in
                MailDates.parse(item.paidAt).map { $0.formatted(date: .abbreviated, time: .omitted) } ?? "Paid"
            }
            .wideColumnsScreen()
        }
        Text(
            "You earn when your home is the first to read a local mailer, once per home per mailer. "
                + "Earnings can only be cashed out to your bank; they can't be spent or topped up."
        )
        .font(.system(size: 12))
        .foregroundStyle(Theme.Color.appTextMuted)
        .fixedSize(horizontal: false, vertical: true)
    }

    private func cashOutNote(_ summary: MailEarnSummaryDTO) -> String {
        let minimum = CounterPayViewModel.dollars(summary.wallet.cashOutMinCents)
        if summary.tax.taxInfoRequired {
            return "Add your tax details to your payout account before your next cash-out."
        }
        return summary.wallet.canCashOut
            ? "Goes to your bank through your Wallet."
            : "You can cash out once you have \(minimum) available."
    }

    /// Year to date, toward the yearly reporting threshold.
    private func taxStrip(_ tax: MailEarnSummaryDTO.Tax) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack {
                Text("\(String(tax.year)) so far")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Spacer()
                Text(tax.ytdText)
                    .font(.system(size: 13, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
            }
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.Color.appSurfaceSunken)
                    Capsule()
                        .fill(tax.thresholdReached ? Theme.Color.warningSolid : Theme.Color.primary600)
                        .frame(width: proxy.size.width * min(1, Double(tax.ytdCents) / Double(max(tax.thresholdCents, 1))))
                }
            }
            .frame(height: 6)
            Text(tax.thresholdReached
                ? "You've passed \(CounterPayViewModel.dollars(tax.thresholdCents)) this year, so a tax form will be issued."
                : "A tax form is issued once a year's earnings reach \(CounterPayViewModel.dollars(tax.thresholdCents)).")
                .font(.system(size: 11.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mailEarn.tax")
    }

    private func section(
        _ title: String,
        rows: [MailEarnSummaryDTO.Item],
        note: @escaping (MailEarnSummaryDTO.Item) -> String
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(title.uppercased())
                .font(.system(size: 10.5, weight: .bold))
                .tracking(0.6)
                .foregroundStyle(Theme.Color.appTextSecondary)
            VStack(spacing: Spacing.s0) {
                ForEach(rows) { item in
                    HStack {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(item.businessName)
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(1)
                            Text(note(item))
                                .font(.system(size: 11.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        Spacer()
                        Text("+\(item.amountText)")
                            .font(.system(size: 14, weight: .semibold))
                            .monospacedDigit()
                            .foregroundStyle(Theme.Color.success)
                    }
                    .padding(.horizontal, 14)
                    .frame(minHeight: 52)
                    .accessibilityElement(children: .combine)
                }
            }
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
        }
    }
}
