//
//  MailCampaignDashboardView.swift
//  Pantopus
//
//  A campaign's results: the page the server writes for every app (`MailResultsView`), with its Pause, Resume and End.
//  A campaign that isn't paid for yet has no such page and shows its status and what it was told instead (the cards of
//  `MailCampaignDashboardSections.swift`). Read again on pull and every 30 seconds while the screen is open. Totals
//  only: nobody who opened or redeemed is ever shown.
//

import SwiftUI

@MainActor
struct MailCampaignDashboardView: View {
    @State private var viewModel: MailCampaignDashboardViewModel
    @State private var confirmsEnd = false
    @State private var choosesCampaigns = false
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The list it is open beside, on a big screen.
    @Environment(\.besideList) private var besideList

    private let campaignName: String
    private let access: MailOffersAccess
    /// Opens what a suggestion's button leads to.
    private let onOpen: @MainActor (MailResultsDestination) -> Void
    private let onBack: @MainActor () -> Void

    init(
        businessId: String,
        campaignId: String,
        campaignName: String,
        access: MailOffersAccess,
        onOpen: @escaping @MainActor (MailResultsDestination) -> Void,
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: MailCampaignDashboardViewModel(businessId: businessId, campaignId: campaignId))
        self.campaignName = campaignName
        self.access = access
        self.onOpen = onOpen
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: barTitle, onBack: onBack, action: nil)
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

    /// "End this campaign?", at its button, in the server's words: what homes keep, and what really goes back to the card.
    private func endQuestion(_ place: DialogPlace) -> MailCampaignEndQuestion {
        var asked: CampaignResultsPageDTO.Question?
        if case let .loaded(metrics) = viewModel.state { asked = metrics.page?.head.endQuestion }
        return MailCampaignEndQuestion(isAsked: $confirmsEnd, asked: asked, place: place) { Task { await perform("end") } }
    }

    /// Pause, resume or end, then the list beside it shows the new status.
    private func perform(_ action: String) async {
        await viewModel.perform(action)
        besideList?.itemChanged()
    }

    /// The campaign's own name beside the list, where the bar is a pane's; "Campaign" or "Note" on a page of its own.
    private var barTitle: String {
        guard besideList == nil else { return campaignName }
        if case let .loaded(metrics) = viewModel.state, metrics.campaign.isNote { return "Note" }
        return "Campaign"
    }

    // MARK: - States

    @ViewBuilder private var stateBody: some View {
        switch viewModel.state {
        case .loading:
            // The columns the loaded page comes in: the answers, and the rows of the detail.
            WideColumns {
                VStack(spacing: Spacing.s3) {
                    Shimmer(height: 220, cornerRadius: Radii.lg)
                    Shimmer(height: 130, cornerRadius: Radii.lg)
                    Shimmer(height: 150, cornerRadius: Radii.lg)
                }
                .placeColumn(.leading, order: 0)
                VStack(spacing: Spacing.s3) {
                    ForEach(0..<4, id: \.self) { _ in Shimmer(height: 66, cornerRadius: Radii.lg) }
                }
                .padding(.top, Spacing.s3)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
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
            if let since = viewModel.staleSince { staleLine(since) }
            if let page = metrics.page {
                results(page, of: metrics.campaign)
            } else {
                loaded(metrics)
            }
        }
    }

    /// The last answer stays while a newer one can't be read, and says when it came.
    private func staleLine(_ since: Date) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            MailOffersNoteLine(
                icon: .clock,
                text: "Couldn\u{2019}t refresh this. What you see is from \(since.formatted(date: .omitted, time: .shortened))."
            )
            Button { Task { await viewModel.refresh() } } label: {
                Text("Try again").frame(minHeight: 44).contentShape(Rectangle())
            }
            .scaledFont(13, weight: .semibold)
            .foregroundStyle(Theme.Color.primaryInk)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailResults.stale")
    }

    // MARK: - The results page

    private func results(_ page: CampaignResultsPageDTO, of campaign: MailCampaignMetricsDTO.Campaign) -> some View {
        MailResultsView(
            businessId: viewModel.businessId,
            page: page,
            canAct: canAct,
            isActing: viewModel.isDrafting,
            onMargin: marginSaved,
            onAction: { action in Task { await act(action) } },
            onChooseCampaigns: { choosesCampaigns = true },
            controls: {
                if let note = viewModel.reminderLine {
                    MailOffersNoteLine(icon: .checkCircle, text: note, color: Theme.Color.success)
                        .accessibilityIdentifier("mailOffers.dashboard.reminder")
                }
                if let refund = viewModel.refundLine, page.head.state == nil {
                    MailOffersNoteLine(icon: .checkCircle, text: refund, color: Theme.Color.success)
                        .accessibilityIdentifier("mailOffers.dashboard.refund")
                }
                if access.manages, campaign.canPause || campaign.canResume || campaign.canEnd {
                    actions(campaign, endLabel: page.head.endLabel)
                }
                if let error = viewModel.actionError {
                    MailOffersNoteLine(icon: .alertCircle, text: error, color: Theme.Color.error)
                        .accessibilityIdentifier("mailOffers.dashboard.actionError")
                }
            }
        )
        .sheet(isPresented: $choosesCampaigns) {
            if let compare = page.sections.first(where: { !$0.choices.isEmpty }) {
                MailResultsComparePicker(title: page.head.title, choices: compare.choices, most: compare.most) {
                    await viewModel.compare(with: $0)
                }
                .presentationDetentsFittingContentOnIPad([.large])
            }
        }
    }

    /// What the business keeps of a sale was saved: the numbers under it are read again.
    private var marginSaved: (@MainActor () async -> Void)? {
        guard access.manages else { return nil }
        return { await viewModel.refresh() }
    }

    private func canAct(_ action: CampaignResultsPageDTO.Action) -> Bool {
        switch action.kind {
        case "draft": access.manages && action.change != nil
        case "scan_coupon": access.scans
        case "ordering_settings": access.setsOrdering
        case "totals": true
        case "remind": access.manages
        case "punch_card": access.setsPunchCard
        default: false
        }
    }

    /// A suggestion's button opens a draft, a setting or the scanner. It never sends anything.
    private func act(_ action: CampaignResultsPageDTO.Action) async {
        switch action.kind {
        case "draft":
            guard let change = action.change, let made = await viewModel.draftAgain(change) else { return }
            onOpen(.draft(made.campaign, step: made.step == "audience" ? .audience : .offer, said: made.said))
        case "scan_coupon": onOpen(.scanner)
        case "ordering_settings": onOpen(.orderingSettings)
        case "totals": onOpen(.totals)
        case "remind": await viewModel.remind()
        case "punch_card": onOpen(.punchCard)
        default: break
        }
    }

    // MARK: - Not paid for yet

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
            if access.manages, campaign.canPause || campaign.canResume || campaign.canEnd {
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

    private func actions(_ campaign: MailCampaignMetricsDTO.Campaign, endLabel: String? = nil) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: Spacing.s2)) : AnyLayout(HStackLayout(spacing: Spacing.s2))
        let says = endLabel ?? (campaign.isNote ? "End note" : "End and refund")
        return layout {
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
                    Text(viewModel.acting == "end" ? "Ending\u{2026}" : says)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.error)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerRowHover(cornerRadius: Radii.md)
                }
                .buttonStyle(.plain)
                .disabled(viewModel.acting != nil)
                .accessibilityIdentifier("mailOffers.dashboard.end")
                .dialogsOpenHere { $0.modifier(endQuestion(.button("end"))) }
            }
        }
    }
}

/// Asked before a campaign is ended for good.
private struct MailCampaignEndQuestion: ViewModifier {
    @Binding var isAsked: Bool
    let asked: CampaignResultsPageDTO.Question?
    let place: DialogPlace
    let onEnd: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            asked?.title ?? "End this campaign?",
            isPresented: place.isPresented(isAsked ? "end" : nil) { isAsked = false },
            titleVisibility: .visible
        ) {
            Button(asked?.confirm ?? "End", role: .destructive) { onEnd() }
            Button(asked?.keep ?? "Don\u{2019}t end it", role: .cancel) {}
        } message: {
            Text(asked?.body ?? "This can\u{2019}t be undone.")
        }
    }
}

/// What a results page's suggestion opens.
enum MailResultsDestination {
    /// A new draft, in the composer on the step it is about.
    case draft(MailCampaignDTO, step: MailComposerStep, said: String?)
    case scanner
    case orderingSettings
    /// The 90-day totals.
    case totals
    case punchCard
}

/// What this member may do from Mail & Offers.
struct MailOffersAccess: Equatable {
    /// Write, pay for, pause and end campaigns.
    let manages: Bool
    /// Take coupons at the counter.
    let scans: Bool
    /// Change how the business takes orders.
    let setsOrdering: Bool
    /// Set up the punch card, where the screen has a way to it.
    var setsPunchCard = false

    init(allows: (String) -> Bool) {
        manages = allows("ads.manage")
        scans = allows("ads.view") || allows("finance.view") || allows("inbox.reply")
        setsOrdering = allows("orders.manage")
    }
}
