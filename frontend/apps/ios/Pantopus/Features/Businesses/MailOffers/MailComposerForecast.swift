//
//  MailComposerForecast.swift
//  Pantopus
//
//  The composer's help, in the server's words: what the business wants from a mailing, notices to start from, where a
//  button can lead, and on the last step what the saved draft is likely to do and what to know before paying.
//

import SwiftUI

// MARK: - The help

extension MailCampaignComposerViewModel {
    /// Goals, notice templates and links. Without them the composer is as it was.
    func loadHelp() async {
        guard help == nil else { return }
        help = try? await api.request(MailCampaignsEndpoints.composerHelp(businessId: businessId), as: MailComposerHelpDTO.self)
    }

    /// Picking what they want chooses the format and the homes that suit it; picking it again takes it back.
    func selectGoal(_ chosen: MailComposerHelpDTO.Goal) {
        guard goal != chosen.key else {
            goal = nil
            return
        }
        goal = chosen.key
        clearSellItem()
        if !isEditingDraft { selectFormat(chosen.format) }
        if !isNote { segment = chosen.segment }
    }

    func start(from notice: MailComposerHelpDTO.Notice) {
        headline = notice.headline
        bodyText = notice.body
        ctaLabel = notice.cta?.label ?? ""
        ctaURL = notice.cta?.url ?? ""
    }

    func isStarted(from notice: MailComposerHelpDTO.Notice) -> Bool {
        headline == notice.headline && bodyText == notice.body
    }

    /// A new coupon of the kind the totals suggested.
    func start(with kind: String) {
        guard ["percentage", "fixed", "free_item", "bogo"].contains(kind) else { return }
        discountType = kind
        if kind == "fixed" { valueText = "5" }
        keepAnswers()
    }

    /// The button leads here; its own words stay when the business wrote some.
    func pickLink(_ link: MailComposerHelpDTO.Link) {
        let offered = help?.links.map(\.words) ?? []
        ctaURL = link.url
        if trimmedCTALabel.isEmpty || offered.contains(ctaLabel) { ctaLabel = link.words }
    }

    /// "We're closed [day]" never goes out like that.
    var hasBlanks: Bool {
        !isCoupon && "\(headline) \(bodyText)".range(of: "\\[[^\\]]+\\]", options: .regularExpression) != nil
    }

    /// A morning of their own; the server's suggestion when it gave one ("2027-01-10").
    func deliver(on day: String?) {
        if let morning = day.flatMap({ MailOffersFormat.date("\($0)T12:00:00Z") }) { deliverDate = morning }
        deliversNextRound = false
    }

    // MARK: The forecast

    /// Saves the draft as it stands, then asks what it is likely to do. The last answer stays when that fails.
    func refreshForecast(saving: Bool) async {
        guard step == .budget, !isNote, !fundingStarted, budgetCents != nil else { return }
        if saving, hasUnsavedAnswers, !isWorking {
            // One save at a time: an older one must never land after a newer one.
            let before = forecastSave
            let save = Task { () -> Bool in
                _ = await before?.value
                return await saveDraft()
            }
            forecastSave = save
            guard await save.value else { return }
        }
        guard let campaignId else { return }
        do {
            forecast = try await api.request(
                MailCampaignsEndpoints.forecast(businessId: businessId, campaignId: campaignId), as: MailForecastDTO.self
            )
            forecastFailed = false
        } catch {
            if !Task.isCancelled { forecastFailed = true }
        }
    }
}

// MARK: - The first step

/// "What do you want from this?": one goal, or none.
@MainActor
struct MailComposerGoals: View {
    let viewModel: MailCampaignComposerViewModel

    var body: some View {
        if let goals = viewModel.help?.goals, !goals.isEmpty {
            MailOffersCard(title: "What do you want from this?", identifier: "mailOffers.composer.goals") {
                ChipPicker(
                    options: goals.map { .init(id: $0.key, label: $0.label) }
                        + (viewModel.remaining.map { [.init(id: MailCampaignComposerViewModel.sellRemaining, label: $0.label)] } ?? []),
                    selection: Binding(
                        get: { viewModel.isSellingRemaining ? MailCampaignComposerViewModel.sellRemaining : viewModel.goal },
                        // The chosen one again: none.
                        set: { key in
                            if key == MailCampaignComposerViewModel.sellRemaining || (key == nil && viewModel.isSellingRemaining) {
                                viewModel.toggleSellRemaining()
                                return
                            }
                            if let goal = goals.first(where: { $0.key == (key ?? viewModel.goal) }) { viewModel.selectGoal(goal) }
                        }
                    ),
                    style: .tinted,
                    identifier: "mailOffers.composer.goal"
                )
            }
            MailComposerRemainingItems(viewModel: viewModel)
        }
    }
}

/// "Start from a notice": words for a postcard or a note, with what to fill in.
@MainActor
struct MailComposerNotices: View {
    let viewModel: MailCampaignComposerViewModel

    var body: some View {
        if !viewModel.isCoupon, let notices = viewModel.help?.notices, !notices.isEmpty {
            let picked = notices.first { viewModel.isStarted(from: $0) }
            MailOffersCard(title: "Start from a notice", identifier: "mailOffers.composer.notices") {
                MailOffersChoice(
                    options: notices.map { .init(id: $0.key, label: $0.label) },
                    selection: picked?.key ?? "",
                    identifier: "mailOffers.composer.notice"
                ) { key in
                    if let notice = notices.first(where: { $0.key == key }) { viewModel.start(from: notice) }
                }
                if let picked {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(picked.headline)
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        MailQuietText(picked.body)
                        if viewModel.hasBlanks { MailQuietText("You fill in what is in [brackets] on the next step.") }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }
}

// MARK: - The last step

/// What the saved draft is likely to do and cost, how many extra sales would cover it, and what to know first.
@MainActor
struct MailComposerForecastCards: View {
    @Bindable var viewModel: MailCampaignComposerViewModel
    let onOrderingSettings: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let forecast = viewModel.forecast {
                if let expect = forecast.expect { expectCard(expect) }
                if !forecast.checks.isEmpty { checksCard(forecast.checks) }
            } else if viewModel.forecastFailed {
                MailOffersNoteLine(icon: .clock, text: "Couldn\u{2019}t work out what to expect just now. You can still send it.")
            } else {
                Shimmer(height: 190, cornerRadius: Radii.lg)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Working out what to expect")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailOffers.composer.forecast")
    }

    private func expectCard(_ expect: MailForecastDTO.Expect) -> some View {
        MailOffersCard(title: "What to expect", identifier: "mailOffers.composer.expect") {
            ForEach(Array(expect.rows.enumerated()), id: \.offset) { _, row in MailResultsRow(row: row) }
            if expect.cover != nil || expect.ask != nil {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1).accessibilityHidden(true)
            }
            if let cover = expect.cover {
                VStack(alignment: .leading, spacing: 3) {
                    Text(cover.text)
                        .scaledFont(16, weight: .bold)
                        .foregroundStyle(MailResultsStyle.ink(cover.tone))
                        .fixedSize(horizontal: false, vertical: true)
                    MailQuietText(cover.sub)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("mailOffers.composer.cover")
            }
            if let ask = expect.ask {
                MailMarginAsk(businessId: viewModel.businessId, ask: ask) { await viewModel.refreshForecast(saving: false) }
            }
        }
    }

    private func checksCard(_ checks: [MailForecastDTO.Check]) -> some View {
        MailOffersCard(title: "Before you send", identifier: "mailOffers.composer.checks") {
            ForEach(checks, id: \.title) { check in
                HStack(alignment: .top, spacing: 10) {
                    Icon(check.ok ? .check : .info, size: 16, color: check.ok ? Theme.Color.success : Theme.Color.warning)
                        .padding(.top, 2)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(check.title)
                            .scaledFont(14.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        if let body = check.body { MailQuietText(body) }
                        if let action = check.action, let act = act(for: action) {
                            Button { act() } label: {
                                Text(action.label)
                                    .scaledFont(13.5, weight: .semibold)
                                    .foregroundStyle(Theme.Color.business)
                                    .frame(minHeight: 36)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("mailOffers.composer.check.\(action.kind)")
                        }
                    }
                }
                .accessibilityElement(children: .contain)
            }
        }
    }

    private func act(for action: MailForecastDTO.Check.Action) -> (@MainActor () -> Void)? {
        switch action.kind {
        case "change_day": { viewModel.deliver(on: action.change) }
        case "ordering_settings": viewModel.setsOrdering ? onOrderingSettings : nil
        default: nil
        }
    }
}
