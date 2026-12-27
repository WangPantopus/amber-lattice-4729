//
//  MailCampaignsView.swift
//  Pantopus
//
//  "Mail & Offers" (Wave E), a frame of the owner dashboard (A10.7) like its Insights: the business's mail
//  campaigns, newest first, and "Send local mail". A draft opens in the composer again; anything sent opens its
//  numbers: beside the list on a big screen, in its place elsewhere. Only shown while `business_mail_campaigns` is on
//  for the person.
//

import SwiftUI

@MainActor
struct MailCampaignsView: View {
    @State private var viewModel: MailCampaignsViewModel
    @State private var composer: MailCampaignComposerViewModel?
    @State private var opened: MailCampaignDTO?
    /// The campaign whose numbers are beside the list, on a big screen.
    @State private var openedBeside: String?
    @State private var scansCoupon = false
    @State private var setsOrdering = false
    /// The 90-day totals are open, over the list.
    @State private var showsTotals = false

    private let businessName: String
    private let access: MailOffersAccess
    private let isVerified: Bool
    private let onBack: @MainActor () -> Void
    /// A new one of this kind to start with ("Write them a free note"), once.
    @State private var starts: String?
    /// Opens the punch card, where this screen has a way to it.
    private let onPunchCard: (@MainActor () -> Void)?
    /// Opens proving the business, for someone who may do that while it isn't verified.
    private let onVerify: (@MainActor () -> Void)?

    init(
        businessId: String,
        starts: String? = nil,
        businessName: String,
        access: MailOffersAccess,
        isVerified: Bool,
        onPunchCard: (@MainActor () -> Void)? = nil,
        onVerify: (@MainActor () -> Void)? = nil,
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: MailCampaignsViewModel(businessId: businessId))
        _starts = State(initialValue: starts)
        self.businessName = businessName
        var access = access
        access.setsPunchCard = onPunchCard != nil && access.manages
        self.access = access
        self.isVerified = isVerified
        self.onPunchCard = onPunchCard
        self.onVerify = onVerify
        self.onBack = onBack
    }

    var body: some View {
        Group {
            if showsTotals {
                MailTotalsView(businessId: viewModel.businessId, onNewDraft: startsCoupon) { showsTotals = false }
                    .transition(.opacity)
            } else if let opened {
                MailCampaignDashboardView(
                    businessId: viewModel.businessId,
                    campaignId: opened.id,
                    campaignName: opened.name,
                    access: access,
                    onOpen: open
                ) {
                    self.opened = nil
                    Task { await viewModel.refresh() }
                }
                .transition(.opacity)
            } else {
                page
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.18), value: opened?.id)
        .animation(.easeInOut(duration: 0.18), value: showsTotals)
        // No `.offlineBanner` here: this frame always renders inside `BusinessOwnerView`, which carries it.
        .background(Theme.Color.appBg)
        .sheet(isPresented: Binding(
            get: { composer != nil },
            set: { if !$0 { closeComposer() } }
        )) {
            if let composer {
                MailCampaignComposerSheet(viewModel: composer) { closeComposer() }
                    // A long editor: a page-sized sheet on an iPad; phones keep the full-height sheet (the default).
                    .presentationSizingPageOnIPad()
            }
        }
        .sheet(isPresented: $scansCoupon) { CouponScanSheet(businessId: viewModel.businessId, businessName: businessName) }
        .sheet(isPresented: $setsOrdering) {
            OrderingSettingsSheet(businessId: viewModel.businessId)
                .presentationSizingPageOnIPad()
        }
        .onChange(of: viewModel.isUnavailable) { _, gone in
            if gone { onBack() }
        }
    }

    /// "Try a free item next": a new coupon of that kind, for someone who may write one.
    private var startsCoupon: (@MainActor (String) -> Void)? {
        guard access.manages, canSend else { return nil }
        return { kind in openComposer(draft: nil, startsWith: kind) }
    }

    /// Where a results page's suggestion leads.
    private func open(_ destination: MailResultsDestination) {
        switch destination {
        case let .draft(draft, step, said): openComposer(draft: draft, on: step, said: said)
        case .scanner: scansCoupon = true
        case .orderingSettings: setsOrdering = true
        case .totals: showsTotals = true
        case .punchCard: onPunchCard?()
        }
    }

    /// The campaigns, with one's numbers beside them on a big screen wide enough for both.
    private var page: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Mail & Offers", onBack: onBack, action: nil)
            // With no numbers to open yet the list keeps the middle of the page.
            if WideLayout.mayBeBigScreen, hasRows {
                ListBesideDetail(
                    opened: $openedBeside,
                    onItemChanged: { Task { await viewModel.refresh() } },
                    list: { beside in list(beside: beside) },
                    detail: { id in numbers(of: id) },
                    placeholder: { placeholder }
                )
            } else {
                list(beside: false)
            }
        }
        .refreshFailureToast($viewModel.refreshError)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailOffers.screen")
        .task {
            await viewModel.load()
            guard let kind = starts, access.manages, canSend, composer == nil else { return }
            starts = nil
            openComposer(draft: nil, startsAs: kind)
        }
    }

    /// `beside`: a tap opens a campaign's numbers beside the list.
    private func list(beside: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                sendCard
                if let summary = viewModel.summary { MailSummaryCardView(summary: summary) { showsTotals = true } }
                stateBody(beside: beside)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s10)
        }
        // Its own task: the iOS 18 SDK cancels a refresh task on redraw (PR 4536).
        .refreshable { await Task { await viewModel.refresh() }.value }
        .listKeys(campaigns, opened: openedBeside) { open($0, beside: beside) }
        .offersKeys(create: access.manages && canSend ? AppCommandAction(title: "Send Local Mail") { openComposer(draft: nil) } : nil)
    }

    private func numbers(of id: String) -> some View {
        MailCampaignDashboardView(
            businessId: viewModel.businessId,
            campaignId: id,
            campaignName: campaigns.first { $0.id == id }?.name ?? "this campaign",
            access: access,
            onOpen: open
        ) {
            openedBeside = nil
            Task { await viewModel.refresh() }
        }
    }

    /// Beside the campaigns until one is picked: the newest that went out, and the way to its numbers.
    @ViewBuilder private var placeholder: some View {
        if case .loaded = viewModel.state {
            let newest = campaigns.first { $0.deliveredCount > 0 && !opensInComposer($0) }
            BesideListNote(
                icon: .mail,
                line: newest.map { "Your newest mail: \u{201C}\($0.name)\u{201D}" } ?? "Pick a campaign to see its numbers.",
                counts: newest.map { [BesideListNote.Count(label: "Delivered", value: $0.deliveredCount)] } ?? [],
                action: newest.map { mail in
                    BesideListNote.Action(title: "See its numbers", identifier: "mailOffers.besideNewest") {
                        openedBeside = mail.id
                    }
                },
                identifier: "mailOffers.besidePlaceholder"
            )
        }
    }

    private var campaigns: [MailCampaignDTO] {
        if case let .loaded(campaigns) = viewModel.state { return campaigns }
        return []
    }

    /// There are numbers to open, or the list is still being read; not with drafts alone, which open in the composer.
    private var hasRows: Bool {
        switch viewModel.state {
        case .loading: true
        case let .loaded(campaigns): campaigns.contains { !opensInComposer($0) }
        case .empty, .notVerified, .error: false
        }
    }

    /// Closing the composer reads the list again when something was saved, paid for or sent.
    private func closeComposer() {
        guard let closing = composer else { return }
        composer = nil
        if closing.didChange { Task { await viewModel.refresh() } }
        if closing.isUnavailable { onBack() }
    }

    /// `startsAs`: the kind of mail a new one is, when the button that opened it was for that. `startsWith`: the kind of
    /// discount a new coupon starts with, when the totals suggested one.
    private func openComposer(
        draft: MailCampaignDTO?,
        on step: MailComposerStep? = nil,
        said: String? = nil,
        startsAs: String? = nil,
        startsWith: String? = nil
    ) {
        composer = MailCampaignComposerViewModel(
            businessId: viewModel.businessId,
            businessName: businessName,
            isVerified: canSend,
            draft: draft,
            startsAs: startsAs,
            opensOn: step
        )
        if let said, let step { composer?.madeFrom = (said, step) }
        if let startsWith { composer?.start(with: startsWith) }
        composer?.setsOrdering = access.setsOrdering
    }

    // MARK: - States

    @ViewBuilder
    private func stateBody(beside: Bool) -> some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s3) {
                ForEach(0..<3, id: \.self) { _ in
                    Shimmer(height: 118, cornerRadius: Radii.lg)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading your mail")
            .accessibilityIdentifier("mailOffers.loading")
        case .empty:
            EmptyState(
                icon: .mail,
                headline: "No mail sent yet",
                subcopy: access.manages
                    ? "Your coupons, postcards and customer notes show here with their numbers."
                    : "Coupons, postcards and customer notes this business sends show here.",
                cta: emptyCTA,
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .padding(.top, Spacing.s6)
            .accessibilityIdentifier("mailOffers.empty")
        // Not "No mail sent yet": a business that lost its verification may have sent some.
        case .notVerified:
            EmptyState(
                icon: .mail,
                headline: access.manages ? "What you can send" : "Not verified yet",
                subcopy: access.manages
                    ? "Coupons and postcards to verified homes nearby, and free notes to the customers you already have."
                    : "Mail goes out only from businesses Pantopus has verified, with a published page.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .padding(.top, Spacing.s6)
            .accessibilityIdentifier("mailOffers.notVerified")
        case let .error(message):
            ErrorState(headline: "Couldn\u{2019}t load your mail", message: message) {
                await viewModel.refresh()
            }
            .padding(.top, Spacing.s6)
            .accessibilityIdentifier("mailOffers.error")
        case let .loaded(campaigns):
            ForEach(campaigns) { campaign in
                MailCampaignCard(campaign: campaign, isOpen: beside && openedBeside == campaign.id) {
                    open(campaign, beside: beside)
                }
                .listKeyHighlight(campaign.id)
            }
        }
    }

    /// On a big screen the card right over the note has the button.
    private var emptyCTA: EmptyState.CTA? {
        guard access.manages, isVerified, !WideLayout.isBigScreen else { return nil }
        return EmptyState.CTA(title: "Send local mail") { openComposer(draft: nil) }
    }

    /// A draft opens in the composer again; so does one whose payment was started and never finished. The composer
    /// reads the campaign itself and fills every field from it.
    private func opensInComposer(_ campaign: MailCampaignDTO) -> Bool {
        access.manages && (campaign.status == "draft" || campaign.status == "funding_pending")
    }

    private func open(_ campaign: MailCampaignDTO, beside: Bool) {
        if opensInComposer(campaign) {
            openComposer(draft: campaign)
        } else if beside {
            openedBeside = campaign.id
        } else {
            opened = campaign
        }
    }
}

// MARK: - Send

private extension MailCampaignsView {
    /// The server's word once the list was read: it gives one only to a verified business with a published page. The page
    /// this opened from may still say otherwise, right after the business was verified.
    var canSend: Bool {
        switch viewModel.state {
        case .loaded, .empty: true
        case .notVerified: false
        case .loading, .error: isVerified
        }
    }

    @ViewBuilder var sendCard: some View {
        if access.manages {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack(alignment: .top, spacing: Spacing.s3) {
                    Icon(.mailbox, size: 20, color: Theme.Color.business)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Reach verified homes nearby")
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        Text("Send a coupon or a postcard on the next 7:00 AM round. You pay only when a verified home reads it.")
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                PrimaryButton(title: "Send local mail", isEnabled: canSend) {
                    openComposer(draft: nil)
                }
                .padBottomActionWidth()
                .accessibilityIdentifier("mailOffers.send")
                if !canSend {
                    MailOffersNoteLine(
                        icon: .shieldCheck,
                        text: isVerified
                            ? "Publish your business page to send local mail."
                            : "Verified businesses with a published page can send mail. Finish verifying your business to start."
                    )
                    .accessibilityIdentifier("mailOffers.needsVerified")
                    if !isVerified, let onVerify {
                        GhostButton(title: "Verify your business") { onVerify() }
                            .padBottomActionWidth()
                            .accessibilityIdentifier("mailOffers.verify")
                    }
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.businessBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        }
    }
}

// MARK: - One campaign

@MainActor
private struct MailCampaignCard: View {
    let campaign: MailCampaignDTO
    /// Its numbers are open beside the list.
    var isOpen = false
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button { onOpen() } label: {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                HStack(alignment: .top, spacing: Spacing.s2) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(campaign.name)
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                            .lineLimit(2)
                        Text(MailOffersFormat.formatLabel(campaign.format))
                            .scaledFont(12.5)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Spacer(minLength: Spacing.s2)
                    StatusChip(
                        MailOffersFormat.statusLabel(campaign.status),
                        variant: MailOffersFormat.statusVariant(campaign.status)
                    )
                }
                if let pill = campaign.creative.offer?.pill, !pill.isEmpty {
                    MailOffersPill(text: pill)
                }
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    if let morning = MailOffersFormat.morningText(campaign.deliverAt) {
                        fact(.clock, morning)
                    }
                    fact(.wallet, budgetText)
                    // Once it has results, how many homes it could reach is no news.
                    if let reach = campaign.reachEstimate, campaign.results?.result == nil {
                        fact(.home, "~\(MailOffersFormat.count(reach)) verified homes")
                    }
                }
                if let result = campaign.results?.result {
                    Text(result)
                        .scaledFont(14, weight: .bold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if campaign.status == "draft" || campaign.status == "funding_pending" {
                    Text(campaign.status == "draft" ? "Tap to keep editing" : "Tap to finish paying")
                        .scaledFont(12, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                }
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
                .stroke(isOpen ? Theme.Color.business : Theme.Color.appBorder, lineWidth: isOpen ? 2 : 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("mailOffers.campaign.\(campaign.id)")
    }

    /// "$100.00 · up to 500 reads" is what was bought, not what was read; a customer note is free.
    private var budgetText: String {
        if campaign.format == "customer_note" { return "Free" }
        if let money = campaign.results?.money { return money }
        guard campaign.budgetTotalCents > 0 else { return "No budget set yet" }
        let reads = MailOffersFormat.count(campaign.maxReads)
        return "\(MailOffersFormat.dollars(cents: campaign.budgetTotalCents)) \u{00B7} up to \(reads) reads"
    }

    private func fact(_ icon: PantopusIcon, _ text: String) -> some View {
        HStack(spacing: 6) {
            Icon(icon, size: 13, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text(text)
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(1)
        }
    }
}
