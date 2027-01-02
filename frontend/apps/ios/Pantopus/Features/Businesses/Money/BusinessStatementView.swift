//
//  BusinessStatementView.swift
//  Pantopus
//
//  The statement on a phone (board M2): the month with ← →, who Pantopus
//  brought and what it kept, four tiles, "What you sold" folded into cards,
//  "How it adds up", the payouts, the sales the business recorded itself, the
//  month by location, the comparison of a month that is over, the month's
//  mail campaigns, and "See the N new customers". The download button shares
//  the month's CSV. Every amount is the server's cents, formatted.
//

import SwiftUI

public struct BusinessStatementView: View {
    @State private var viewModel: BusinessStatementViewModel
    @State private var shareItem: StatementFile?
    /// "See the N new customers": the month's new customers from Pantopus.
    @State private var newCustomers: NewCustomersList?
    /// What shows of the page at once, for an error in its middle.
    @State private var pageHeight: CGFloat = 0

    public init(businessId: String) {
        _viewModel = State(initialValue: BusinessStatementViewModel(businessId: businessId))
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                monthSwitcher
                stateBody
            }
            .wideColumnsMargins(Spacing.s4)
            .padding(.bottom, Spacing.s10)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pageHeight = $0 }
        .background(Theme.Color.appBg)
        // On a window that holds two columns the statement takes the window's whole width (`WideColumns`).
        .wideColumnsScreen()
        .navigationTitle("Statement")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { downloadButton }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("statement.screen")
        .task { await viewModel.load() }
        // Its own task: the iOS 18 SDK cancels a refresh task on redraw (PR 4536).
        .refreshable { await Task { await viewModel.refresh() }.value }
        .sheet(item: $newCustomers) { list in
            StatementNewCustomersSheet(month: list.month, customers: list.customers)
        }
    }

    /// The month's row over an error and the page's foot under it.
    private static let aroundError: CGFloat = 112

    /// Makes the month's file, then shares it from here. Once shared, the file goes.
    private var downloadButton: some View {
        let file = shareItem?.url
        return Button {
            Task {
                if let url = await viewModel.exportCSV() { shareItem = StatementFile(url: url) }
            }
        } label: {
            if viewModel.isExporting {
                ProgressView()
            } else {
                Icon(.download, size: 18, strokeWidth: 2.2, color: Theme.Color.appText)
            }
        }
        .disabled(viewModel.statement == nil || viewModel.isExporting)
        .accessibilityLabel("Share the month as a spreadsheet")
        .accessibilityIdentifier("statement.csv")
        .systemShareSheet(
            isPresented: Binding(get: { shareItem != nil }, set: { if !$0 { shareItem = nil } }),
            onCompleted: { if let file { viewModel.discardExport(file) } },
            items: { [file].compactMap { $0 } }
        )
    }

    private var monthSwitcher: some View {
        HStack {
            Button { Task { await viewModel.showPreviousMonth() } } label: {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Previous month")
            .accessibilityIdentifier("statement.previous")
            Spacer()
            Text(BusinessMoneyFormat.monthTitle(viewModel.month))
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityIdentifier("statement.month")
            Spacer()
            Button { Task { await viewModel.showNextMonth() } } label: {
                Icon(.chevronRight, size: 22, color: viewModel.canGoForward ? Theme.Color.appText : Theme.Color.appTextMuted)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .disabled(!viewModel.canGoForward)
            .accessibilityLabel("Next month")
            .accessibilityIdentifier("statement.next")
        }
        // On a big screen the arrows stay by the month they change.
        .frame(maxWidth: WideLayout.isBigScreen ? 400 : .infinity)
        .frame(maxWidth: .infinity)
        .besideFold()
        .padding(.top, Spacing.s3)
    }

    @ViewBuilder private var stateBody: some View {
        switch viewModel.state {
        case .loading:
            // Beside each other where the loaded month's sections are.
            WideColumns {
                Shimmer(height: 120, cornerRadius: Radii.lg)
                    .placeColumn(.leading, order: 0)
                // The four tiles; on a phone the month's shape does without them.
                if WideLayout.isBigScreen {
                    Shimmer(height: 208, cornerRadius: Radii.lg)
                        .padding(.top, Spacing.s3)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
                }
                Shimmer(height: 200, cornerRadius: Radii.lg)
                    .padding(.top, Spacing.s3)
                    .placeColumn(.leading, order: 2, trimsTop: Spacing.s3)
                Shimmer(height: 220, cornerRadius: Radii.lg)
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 3, trimsTop: Spacing.s3)
            }
            .accessibilityIdentifier("statement.loading")
        case let .error(message):
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load the statement",
                subcopy: message,
                cta: EmptyState.CTA(title: "Try again") { await viewModel.refresh() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            // On a big screen in the middle of what is left under the month and its arrows, off the fold.
            .centeredClearOfFold(minHeight: WideLayout.isBigScreen ? max(0, pageHeight - Self.aroundError) : 0)
            .accessibilityIdentifier("statement.error")
        case let .loaded(statement):
            loaded(statement)
        }
    }

    @ViewBuilder
    private func loaded(_ statement: BusinessStatementDTO) -> some View {
        if let error = viewModel.exportError {
            Text(error)
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.error)
        }
        let noSales = statement.totals.sales == 0 && statement.payouts.isEmpty
        let corrected = !statement.feeCorrections.isEmpty
        let hasPayouts = !noSales || corrected || (statement.giftCardOrders?.orders ?? 0) > 0
        let hasMore = !(statement.mailSpend?.campaigns.isEmpty ?? true) || !statement.newFromPantopus.isEmpty
        // On a wide window: who Pantopus brought, what was sold and how it adds up in one column; the four tiles, the
        // payouts and the rest beside them. Elsewhere one column, in this order, as on a phone.
        WideColumns {
            headlineBanner(statement.headline)
                .placeColumn(.leading, order: 0)
            StatementTiles(totals: statement.totals)
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
            VStack(alignment: .leading, spacing: Spacing.s4) {
                if noSales {
                    Text(
                        statement.recordedByYou == nil
                            ? "No sales in \(BusinessMoneyFormat.monthTitle(statement.month))."
                            : "No payments through Pantopus this month."
                    )
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Spacing.s4)
                    .accessibilityIdentifier("statement.empty")
                } else {
                    StatementSoldSection(
                        channels: statement.byChannel,
                        refunded: statement.totals.refundedCents > 0,
                        hasRecorded: statement.recordedByYou != nil
                    )
                }
                // A month with no sales can still have had a fee of an earlier sale corrected.
                if !noSales || corrected {
                    StatementAddsUpSection(totals: statement.totals)
                }
            }
            .padding(.top, Spacing.s4)
            .placeColumn(.leading, order: 2, trimsTop: Spacing.s4)
            if hasPayouts {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    payouts(statement, noSales: noSales)
                }
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 3, trimsTop: Spacing.s4)
            }
            groups(statement)
            if hasMore {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    more(statement)
                }
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 7, trimsTop: Spacing.s4)
            }
        }
    }

    /// What stands beside the totals: the sales the business recorded itself, the month by location, and the comparison
    /// of a month that is over.
    @ViewBuilder
    private func groups(_ statement: BusinessStatementDTO) -> some View {
        if let recorded = statement.recordedByYou {
            StatementRecordedSection(recorded: recorded)
                .id("recorded-\(statement.month)")
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 4, trimsTop: Spacing.s4)
        }
        if !statement.byLocation.isEmpty {
            StatementLocationsSection(rows: statement.byLocation)
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 5, trimsTop: Spacing.s4)
        }
        if statement.hasClosedMonthReport {
            StatementClosedMonthSection(state: viewModel.closedMonth) { await viewModel.showComparison() }
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 6, trimsTop: Spacing.s4)
        }
    }

    /// The fees corrected in the month, the payouts and what gift cards paid.
    @ViewBuilder
    private func payouts(_ statement: BusinessStatementDTO, noSales: Bool) -> some View {
        if !statement.feeCorrections.isEmpty {
            StatementFeeCorrectionsSection(corrections: statement.feeCorrections)
        }
        if !noSales {
            StatementPayoutsSection(payouts: statement.payouts, waitingCents: statement.totals.waitingCents)
        }
        if let gifts = statement.giftCardOrders, gifts.orders > 0 {
            Text(
                "Gift cards also paid \(BusinessMoneyFormat.money(gifts.paidCents)) on \(gifts.orders) "
                    + "\(gifts.orders == 1 ? "order" : "orders"). It isn't counted above: you were paid when the cards were bought."
            )
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("statement.giftCards")
        }
    }

    /// The month's mail campaigns and its new customers.
    @ViewBuilder
    private func more(_ statement: BusinessStatementDTO) -> some View {
        // A month with no sales can still have had a campaign.
        if let spend = statement.mailSpend, !spend.campaigns.isEmpty {
            StatementMailSection(spend: spend, netAfterCents: statement.netAfterMailCents)
        }
        if !statement.newFromPantopus.isEmpty {
            let count = statement.newFromPantopus.count
            GhostButton(title: count == 1 ? "See the new customer" : "See the \(count) new customers") {
                newCustomers = NewCustomersList(month: statement.month, customers: statement.newFromPantopus)
            }
            .accessibilityIdentifier("statement.newCustomers")
        }
    }

    private func headlineBanner(_ headline: BusinessStatementDTO.Headline) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.primary600)
                    .frame(width: 40, height: 40)
                Icon(.userPlus, size: 18, strokeWidth: 2, color: Theme.Color.appTextInverse)
            }
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(
                    "Pantopus brought you \(headline.pantopusCustomers) "
                        + "\(headline.pantopusCustomers == 1 ? "customer" : "customers") this month, "
                        + "\(headline.pantopusNew) of them new to you."
                )
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                Text(
                    "It kept \(BusinessMoneyFormat.money(headline.pantopusFeeCents)) on their sales"
                        + perCustomer(headline) + ". "
                        + "It kept \(BusinessMoneyFormat.money(headline.ownFeeCents)) on sales to customers "
                        + "you brought yourself."
                )
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.infoBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("statement.headline")
    }
}

private struct StatementFile: Identifiable {
    let id = UUID()
    let url: URL
}

private struct NewCustomersList: Identifiable {
    let id = UUID()
    let month: String
    let customers: [BusinessStatementDTO.NewCustomer]
}

private extension BusinessStatementView {
    /// ", or $17.40 a customer" — the server's figure, while Pantopus brought anyone.
    func perCustomer(_ headline: BusinessStatementDTO.Headline) -> String {
        guard headline.pantopusCustomers > 0, let cents = headline.pantopusFeePerCustomerCents else { return "" }
        return ", or \(BusinessMoneyFormat.money(cents)) a customer"
    }
}

/// The month's new customers from Pantopus: first name, what they bought,
/// when, what they paid and what Pantopus kept (the server's figures).
@MainActor
struct StatementNewCustomersSheet: View {
    let month: String
    let customers: [BusinessStatementDTO.NewCustomer]
    @Environment(\.dismiss) private var dismiss
    /// The iPad card's height: the bar and the line above the list, and one row per customer, at the default text size.
    @ScaledMetric(relativeTo: .body) private var chromeHeight: CGFloat = 140
    @ScaledMetric(relativeTo: .body) private var rowHeight: CGFloat = 70

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Text("New to you, brought by Pantopus in \(BusinessMoneyFormat.monthTitle(month)).")
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    VStack(spacing: Spacing.s0) {
                        ForEach(Array(customers.enumerated()), id: \.offset) { index, customer in
                            if index > 0 {
                                Rectangle()
                                    .fill(Theme.Color.appBorderSubtle)
                                    .frame(height: 1)
                                    .padding(.horizontal, Spacing.s4)
                            }
                            row(customer)
                        }
                    }
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(Theme.Color.appBorder, lineWidth: 1)
                    )
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle(customers.count == 1 ? "1 new customer" : "\(customers.count) new customers")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("statementNewCustomers.done")
                }
            }
        }
        .frame(idealHeight: chromeHeight + rowHeight * CGFloat(customers.count))
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .accessibilityIdentifier("statementNewCustomers.sheet")
        .closesOnEscape("Done") { dismiss() }
    }

    private func row(_ customer: BusinessStatementDTO.NewCustomer) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(customer.firstName)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text([customer.what, BusinessMoneyFormat.shortDay(customer.on)].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            VStack(alignment: .trailing, spacing: 2) {
                Text(BusinessMoneyFormat.money(customer.paidCents))
                    .font(.system(size: 15, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                Text("kept \(BusinessMoneyFormat.money(customer.feeCents))")
                    .font(.system(size: 12))
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(Spacing.s4)
        .accessibilityElement(children: .combine)
    }
}
