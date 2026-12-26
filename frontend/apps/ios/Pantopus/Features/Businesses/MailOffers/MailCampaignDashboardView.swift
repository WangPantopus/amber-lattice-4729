//
//  MailCampaignDashboardView.swift
//  Pantopus
//
//  A campaign's numbers (Wave E, Surface 3): its status with Pause, Resume and "End & refund unused", the budget
//  meter, the funnel from delivered to redeemed, the sales it brought and what it saved against paper postcards.
//  Read again on pull and every 30 seconds while the screen is open. Totals only: nobody who opened or redeemed is
//  ever shown. The cards live in `MailCampaignDashboardSections.swift`.
//

import SwiftUI

@MainActor
struct MailCampaignDashboardView: View {
    @State private var viewModel: MailCampaignDashboardViewModel
    @State private var confirmsEnd = false
    /// The list it is open beside, on a big screen.
    @Environment(\.besideList) private var besideList

    private let campaignName: String
    private let canManage: Bool
    private let onBack: @MainActor () -> Void

    init(
        businessId: String,
        campaignId: String,
        campaignName: String,
        canManage: Bool,
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: MailCampaignDashboardViewModel(businessId: businessId, campaignId: campaignId))
        self.campaignName = campaignName
        self.canManage = canManage
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Campaign", onBack: onBack, action: nil)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    stateBody
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.top, Spacing.s3)
                .padding(.bottom, Spacing.s10)
            }
            // Its own task: the iOS 18 SDK cancels a refresh task on redraw (PR 4536).
            .refreshable { await Task { await viewModel.refresh() }.value }
        }
        // No `.offlineBanner` here: this frame always renders inside `BusinessOwnerView`, which carries it.
        .background(Theme.Color.appBg)
        // On a window that holds two columns the dashboard takes the window's whole width (`WideColumns`).
        .wideColumnsScreen()
        .refreshFailureToast($viewModel.refreshError)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailOffers.dashboard")
        .task {
            await viewModel.load()
            // Every 30 seconds while the screen is open; leaving it cancels the wait.
            while !Task.isCancelled {
                do {
                    try await Task.sleep(nanoseconds: 30_000_000_000)
                } catch {
                    return
                }
                await viewModel.poll()
            }
        }
        .onChange(of: viewModel.isUnavailable) { _, gone in
            if gone { onBack() }
        }
    }

    /// "End this campaign?", at its button.
    private func endQuestion(_ place: DialogPlace, isNote: Bool) -> MailCampaignEndQuestion {
        MailCampaignEndQuestion(isAsked: $confirmsEnd, isNote: isNote, place: place) { Task { await perform("end") } }
    }

    /// Pause, resume or end, then the list beside it shows the new status.
    private func perform(_ action: String) async {
        await viewModel.perform(action)
        besideList?.itemChanged()
    }

    // MARK: - States

    @ViewBuilder private var stateBody: some View {
        switch viewModel.state {
        case .loading:
            VStack(alignment: .leading, spacing: Spacing.s3) {
                // The columns the loaded page comes in.
                WideColumns {
                    Shimmer(height: 108, cornerRadius: Radii.lg)
                        .placeColumn(.leading, order: 0)
                    Shimmer(height: 120, cornerRadius: Radii.lg)
                        .padding(.top, Spacing.s3)
                        .placeColumn(.leading, order: 1)
                    Shimmer(height: 230, cornerRadius: Radii.lg)
                        .padding(.top, Spacing.s3)
                        .placeColumn(.trailing, order: 2, trimsTop: Spacing.s3)
                }
                HStack(spacing: Spacing.s2) {
                    Shimmer(height: 84, cornerRadius: Radii.lg)
                    Shimmer(height: 84, cornerRadius: Radii.lg)
                    Shimmer(height: 84, cornerRadius: Radii.lg)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading \(campaignName)")
            .accessibilityIdentifier("mailOffers.dashboard.loading")
        case let .error(message):
            ErrorState(headline: "Couldn\u{2019}t load this campaign", message: message) {
                await viewModel.refresh()
            }
            .padding(.top, Spacing.s6)
            .accessibilityIdentifier("mailOffers.dashboard.error")
        case let .loaded(metrics):
            loaded(metrics)
        }
    }

    @ViewBuilder
    private func loaded(_ metrics: MailCampaignMetricsDTO) -> some View {
        let isNote = metrics.campaign.isNote
        // On a wide window: the campaign and its budget in one column, the funnel beside them, with the tiles and the
        // rest across underneath. Elsewhere one column, in this order, as on a phone.
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                header(metrics.campaign)
                if let budget = metrics.budget {
                    MailDashboardBudgetCard(budget: budget)
                }
            }
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s0) {
                if metrics.funnel.isEmpty {
                    EmptyState(
                        icon: .barChart3,
                        headline: "No numbers yet",
                        subcopy: "They show here once this mail is delivered.",
                        tint: Theme.Color.businessBg,
                        accent: Theme.Color.business
                    )
                    .accessibilityIdentifier("mailOffers.dashboard.empty")
                } else {
                    MailDashboardFunnelCard(metrics: metrics, isNote: isNote)
                }
            }
            // In one column the gap is the stack's own; beside the other column it is left out.
            .padding(.top, Spacing.s3)
            .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
        }
        if !isNote, metrics.budget != nil {
            MailDashboardKPIStrip(metrics: metrics)
            if let note = metrics.sales?.note {
                MailOffersNoteLine(icon: .info, text: note)
                    .accessibilityIdentifier("mailOffers.dashboard.salesNote")
            }
            MailDashboardPaperCallout(metrics: metrics)
        }
        MailOffersNoteLine(icon: .lock, text: metrics.privacyNote ?? "Totals only. Pantopus never shows who opened or redeemed.")
            .accessibilityIdentifier("mailOffers.dashboard.privacy")
    }

    // MARK: - Header

    private func header(_ campaign: MailCampaignMetricsDTO.Campaign) -> some View {
        MailOffersCard(identifier: "mailOffers.dashboard.header") {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(campaign.name)
                    .scaledFont(19, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(MailOffersFormat.formatLabel(campaign.format))
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            StatusChip(statusText(campaign), variant: MailOffersFormat.statusVariant(campaign.status))
                .accessibilityIdentifier("mailOffers.dashboard.status")
            if let refund = viewModel.refundLine {
                MailOffersNoteLine(icon: .checkCircle, text: refund, color: Theme.Color.success)
                    .accessibilityIdentifier("mailOffers.dashboard.refund")
            }
            if canManage, campaign.canPause || campaign.canResume || campaign.canEnd {
                actions(campaign)
            }
            if let error = viewModel.actionError {
                MailOffersNoteLine(icon: .alertCircle, text: error, color: Theme.Color.error)
                    .accessibilityIdentifier("mailOffers.dashboard.actionError")
            }
        }
    }

    /// "Active · ends Sun, Jun 30".
    private func statusText(_ campaign: MailCampaignMetricsDTO.Campaign) -> String {
        let label = MailOffersFormat.statusLabel(campaign.status)
        let running = ["funded", "scheduled", "dispatching", "active", "paused", "budget_exhausted"].contains(campaign.status)
        guard running, let day = MailOffersFormat.dayText(campaign.endsAt) else { return label }
        return "\(label) \u{00B7} ends \(day)"
    }

    private func actions(_ campaign: MailCampaignMetricsDTO.Campaign) -> some View {
        VStack(spacing: Spacing.s2) {
            if campaign.canPause {
                GhostButton(title: "Pause", isLoading: viewModel.acting == "pause", isEnabled: viewModel.acting == nil) {
                    await perform("pause")
                }
                .accessibilityIdentifier("mailOffers.dashboard.pause")
            }
            if campaign.canResume {
                PrimaryButton(title: "Resume", isLoading: viewModel.acting == "resume", isEnabled: viewModel.acting == nil) {
                    await perform("resume")
                }
                .accessibilityIdentifier("mailOffers.dashboard.resume")
            }
            if campaign.canEnd {
                Button { confirmsEnd = true } label: {
                    Text(viewModel.acting == "end" ? "Ending\u{2026}" : campaign.isNote ? "End note" : "End & refund unused")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerRowHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .disabled(viewModel.acting != nil)
                .accessibilityIdentifier("mailOffers.dashboard.end")
                .dialogsOpenHere { $0.modifier(endQuestion(.button("end"), isNote: campaign.isNote)) }
            }
        }
    }
}

/// Asked before a campaign is ended for good.
private struct MailCampaignEndQuestion: ViewModifier {
    @Binding var isAsked: Bool
    /// A free note has no budget: nothing goes back to a card.
    let isNote: Bool
    let place: DialogPlace
    let onEnd: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            isNote ? "End this note?" : "End this campaign?",
            isPresented: place.isPresented(isAsked ? "end" : nil) { isAsked = false },
            titleVisibility: .visible
        ) {
            Button(isNote ? "End note" : "End & refund unused", role: .destructive) { onEnd() }
            Button("Keep it running", role: .cancel) {}
        } message: {
            Text(
                isNote
                    ? "It leaves everyone\u{2019}s Mail now. This can\u{2019}t be undone."
                    : "Delivery stops now and can\u{2019}t be started again. Every unspent dollar goes back to your card."
            )
        }
    }
}
