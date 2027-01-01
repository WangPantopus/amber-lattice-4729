//
//  MailTotalsView.swift
//  Pantopus
//
//  A business's mail added up over 90 days or all time: who is new, who came back, one pattern, and when people open.
//  Drawn from the page the server writes (`MailTotalsPageDTO`); nothing is worked out here.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class MailTotalsViewModel {
    private(set) var pages: [Bool: MailTotalsPageDTO] = [:]
    private(set) var error: String?
    /// The switch went off for this account: the host goes back.
    private(set) var isUnavailable = false
    var allTime = false

    let businessId: String
    private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    var page: MailTotalsPageDTO? {
        pages[allTime]
    }

    func load() async {
        let which = allTime
        error = nil
        do {
            let answer: MailTotalsResponse = try await api.request(MailCampaignsEndpoints.totals(businessId: businessId, allTime: which))
            pages[which] = answer.page
        } catch {
            guard !Task.isCancelled else { return }
            let failure = MailOffersFailure(error, fallback: "Couldn't add up your mail just now. Please try again.")
            if failure.isNotFound {
                await MailCampaignFlags.shared.recheck()
                isUnavailable = true
            } else if which == allTime {
                self.error = failure.message
            }
        }
    }
}

@MainActor
struct MailTotalsView: View {
    @State private var viewModel: MailTotalsViewModel
    /// Starts a coupon with this kind of discount; nil for someone who can't write one.
    private let onNewDraft: (@MainActor (String) -> Void)?
    private let onBack: @MainActor () -> Void

    init(businessId: String, onNewDraft: (@MainActor (String) -> Void)?, onBack: @escaping @MainActor () -> Void) {
        _viewModel = State(initialValue: MailTotalsViewModel(businessId: businessId))
        self.onNewDraft = onNewDraft
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: viewModel.allTime ? "All-time totals" : "90-day totals", onBack: onBack, action: nil)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    Picker("Which days", selection: $viewModel.allTime) {
                        Text("90 days").tag(false)
                        Text("All time").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .accessibilityIdentifier("mailTotals.period")
                    content
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s3)
                .padding(.bottom, Spacing.s10)
            }
            .refreshable { await Task { await viewModel.load() }.value }
        }
        .background(Theme.Color.appBg)
        .task(id: viewModel.allTime) { await viewModel.load() }
        .onChange(of: viewModel.isUnavailable) { _, gone in if gone { onBack() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mailTotals")
    }

    @ViewBuilder private var content: some View {
        if let page = viewModel.page {
            if let error = viewModel.error { MailOffersNoteLine(icon: .clock, text: error) }
            MailOffersCard(identifier: "mailTotals.happened") {
                Text(page.happened.text)
                    .scaledFont(20, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let note = page.happened.note { MailQuietText(note) }
            }
            WideColumns {
                ForEach(Array(page.cards.enumerated()), id: \.element.id) { index, card in
                    MailTotalsCardView(card: card, onNewDraft: onNewDraft)
                        .padding(.top, index == 0 ? Spacing.s0 : Spacing.s3)
                        .placeColumn(index < 2 ? .leading : .trailing, order: index, trimsTop: index == 0 ? Spacing.s0 : Spacing.s3)
                }
            }
            if let footer = page.footer {
                MailOffersNoteLine(icon: MailResultsStyle.icon(footer.icon) ?? .info, text: footer.text)
            }
        } else if let error = viewModel.error {
            ErrorState(headline: "Couldn\u{2019}t add up your mail", message: error) { await viewModel.load() }
                .padding(.top, Spacing.s6)
        } else {
            VStack(spacing: Spacing.s3) {
                ForEach([96, 190, 260, 130], id: \.self) { Shimmer(height: $0, cornerRadius: Radii.lg) }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Adding up your mail")
        }
    }
}

/// One card of the totals: a sentence and its bar, tiles, lines and rows, whichever the server gave it.
@MainActor
private struct MailTotalsCardView: View {
    let card: MailTotalsPageDTO.Card
    let onNewDraft: (@MainActor (String) -> Void)?

    var body: some View {
        MailOffersCard(title: card.title, identifier: "mailTotals.\(card.key)") {
            if let text = card.text {
                Text(text)
                    .scaledFont(18, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let fraction = card.fraction { MailResultsBar(fraction: fraction, tint: Theme.Color.success, height: 8) }
            if !card.tiles.isEmpty { MailResultsTiles(tiles: card.tiles) }
            ForEach(card.lines, id: \.self) { MailQuietText($0) }
            ForEach(Array(card.rows.enumerated()), id: \.offset) { _, row in MailResultsRow(row: row) }
            if let note = card.note { MailOffersNoteLine(icon: MailResultsStyle.icon(note.icon) ?? .info, text: note.text) }
            if let action = card.action, action.kind == "new_draft", let kind = action.change, let onNewDraft {
                MailSuggestionButton(label: action.label) { onNewDraft(kind) }
            }
        }
    }
}

/// The card on top of Mail & Offers: the last 90 days in one sentence.
@MainActor
struct MailSummaryCardView: View {
    let summary: MailSummaryCardDTO
    let onOpen: @MainActor () -> Void

    var body: some View {
        MailOffersCard(title: summary.label, identifier: "mailOffers.ninetyDays") {
            Text(summary.text)
                .scaledFont(18, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            if !summary.tiles.isEmpty { MailResultsTiles(tiles: summary.tiles) }
            if let note = summary.note { MailQuietText(note) }
            GhostButton(title: summary.button) { onOpen() }
                .accessibilityIdentifier("mailOffers.seeTotals")
        }
    }
}

/// A quiet sentence under a number.
@MainActor
struct MailQuietText: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// The violet button of a suggestion. It opens a draft or a setting, and never sends anything.
@MainActor
struct MailSuggestionButton: View {
    let label: String
    var isActing = false
    let action: @MainActor () -> Void

    var body: some View {
        Button { action() } label: {
            ZStack {
                Text(label)
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.business)
                    .multilineTextAlignment(.center)
                    .opacity(isActing ? 0 : 1)
                if isActing { ProgressView().tint(Theme.Color.business) }
            }
            .padding(.horizontal, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .contentShape(Rectangle())
            .pointerLift()
        }
        .buttonStyle(.plain)
        .disabled(isActing)
    }
}
