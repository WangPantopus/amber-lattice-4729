//
//  MailComposerBudgetStep.swift
//  Pantopus
//
//  The composer's last step (Wave E, Surface 1): a hard budget cap, the delivery morning and the notice about the
//  lock and the automatic refund, above the "Fund … & schedule" button. A customer note shows a short review instead:
//  it is free and goes on the next 7:00 AM round.
//

import SwiftUI

@MainActor
struct MailComposerBudgetStep: View {
    @Bindable var viewModel: MailCampaignComposerViewModel
    @State private var opensOrdering = false

    /// What the forecast is about: read again a moment after either changes.
    private var forecastKey: String {
        "\(viewModel.budgetCents ?? 0)|\(viewModel.deliversNextRound ? "" : MailOffersFormat.dayKey(viewModel.deliverDate))"
            + (viewModel.pausesWhenSoldOut ? "|pauses" : "")
    }

    var body: some View {
        if viewModel.isNote {
            noteReview
        } else {
            if viewModel.fundingStarted {
                MailOffersNoteLine(
                    icon: .lock,
                    text: "Payment was started for this mailer, so it can\u{2019}t be changed now. Finish paying to schedule it."
                )
                .accessibilityIdentifier("mailOffers.composer.locked")
            }
            // On a wide sheet: the budget and the morning on the left, what they buy against paper and the lock notice
            // on the right. Elsewhere one column, in this order.
            WideColumns {
                VStack(spacing: Spacing.s3) {
                    budgetCard
                    if viewModel.sellItemId != nil { MailComposerPauseSoldOut(viewModel: viewModel) }
                }
                .disabled(viewModel.fundingStarted)
                .placeColumn(.leading, order: 0)
                deliveryCard
                    .disabled(viewModel.fundingStarted)
                    .padding(.top, Spacing.s3)
                    .placeColumn(.leading, order: 1, trimsTop: Spacing.s3)
                if !viewModel.fundingStarted {
                    MailComposerForecastCards(viewModel: viewModel) { opensOrdering = true }
                        .padding(.top, Spacing.s3)
                        .placeColumn(.trailing, order: 2, trimsTop: Spacing.s3)
                }
                lockNotice
                    .padding(.top, Spacing.s3)
                    .placeColumn(.trailing, order: 3, trimsTop: Spacing.s3)
            }
            .task(id: forecastKey) {
                try? await Task.sleep(nanoseconds: 500_000_000)
                guard !Task.isCancelled else { return }
                await viewModel.refreshForecast(saving: true)
            }
            .sheet(isPresented: $opensOrdering) {
                OrderingSettingsSheet(businessId: viewModel.businessId)
                    .presentationSizingPageOnIPad()
                    .onDisappear { Task { await viewModel.refreshForecast(saving: false) } }
            }
        }
    }

    // MARK: - Budget

    private var budgetCard: some View {
        MailOffersCard(title: "Budget", identifier: "mailOffers.composer.budgetCard") {
            MailOffersChoice(
                options: viewModel.budgetChoices.map(preset) + [.init(id: "custom", label: "Custom")],
                selection: viewModel.budgetChoice,
                identifier: "mailOffers.composer.budget"
            ) { viewModel.pickBudget($0) }
            if viewModel.budgetChoice == "custom" {
                PantopusTextField(
                    "Your budget (\(viewModel.budgetRangeText))",
                    text: $viewModel.customBudgetText,
                    placeholder: "75",
                    keyboardType: .decimalPad,
                    identifier: "mailOffers.composer.budget.customField",
                    leadingText: "$"
                )
            }
            if let cents = viewModel.budgetCents {
                Text("\(MailOffersFormat.dollars(cents: cents)) buys up to \(readsText(cents)) verified reads")
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("mailOffers.composer.budgetReads")
            }
            Text(
                "This is the most you can be charged. You pay \(MailOffersFormat.dollars(cents: viewModel.pricePerReadCents))"
                    + " only when a verified home opens and reads it."
            )
            .scaledFont(12.5)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func readsText(_ cents: Int) -> String {
        MailOffersFormat.count(viewModel.reads(forCents: cents))
    }

    /// "$100 · 500 reads".
    private func preset(_ cents: Int) -> ChipPicker.Option {
        ChipPicker.Option(
            id: "\(cents / 100)",
            label: "\(MailOffersFormat.shortDollars(cents: cents)) \u{00B7} \(readsText(cents)) reads"
        )
    }

    // MARK: - Delivery

    private var deliveryCard: some View {
        let first = MailCampaignComposerViewModel.tomorrow()
        let last = Calendar.current.date(byAdding: .day, value: 58, to: first) ?? first
        return MailOffersCard(title: "Delivery", identifier: "mailOffers.composer.deliveryCard") {
            MailOffersChoice(
                options: [.init(id: "next", label: "Next 7:00 AM Mail Day"), .init(id: "date", label: "Pick a morning")],
                selection: viewModel.deliversNextRound ? "next" : "date",
                identifier: "mailOffers.composer.delivery"
            ) { viewModel.deliversNextRound = $0 == "next" }
            if !viewModel.deliversNextRound {
                DatePicker(
                    "Delivery morning",
                    selection: $viewModel.deliverDate,
                    in: first...max(last, viewModel.deliverDate),
                    displayedComponents: .date
                )
                .datePickerStyle(.compact)
                .tint(Theme.Color.businessSolid)
                .accessibilityIdentifier("mailOffers.composer.delivery.datePicker")
            }
            MailOffersNoteLine(
                icon: .clock,
                text: viewModel.deliversNextRound
                    ? "Arrives with residents\u{2019} mail on the next 7:00 AM round."
                    : "Arrives at 7:00 AM on the morning you pick."
            )
        }
    }

    private var lockNotice: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.shieldCheck, size: 16, color: Theme.Color.business)
                .padding(.top, 1)
                .accessibilityHidden(true)
            Text(
                "Creative locks once funded so residents receive exactly what was approved. Pause or stop anytime\u{2014}"
                    + "every unspent dollar refunds automatically to your card when the campaign closes."
            )
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.businessBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mailOffers.composer.lockNotice")
    }

    // MARK: - A customer note's review

    /// On a wide sheet the note as people will get it on the left, its review beside it; elsewhere one under the other.
    private var noteReview: some View {
        WideColumns {
            LocalOfferTicket(model: viewModel.previewTicket)
                .accessibilityIdentifier("mailOffers.composer.preview")
                .placeColumn(.leading, order: 0)
            noteFacts
                .padding(.top, Spacing.s3)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s3)
            MailOffersNoteLine(icon: .lock, text: "Once it\u{2019}s sent, a note can\u{2019}t be changed.")
                .padding(.top, Spacing.s3)
                .placeColumn(.trailing, order: 2, trimsTop: Spacing.s3)
        }
    }

    private var noteFacts: some View {
        MailOffersCard(title: "Review", identifier: "mailOffers.composer.noteReview") {
            row("Goes to", viewModel.estimate?.recipientsText ?? "Your customers and followers")
            row("Arrives", "Next 7:00 AM round")
            row("Cost", "Free")
            if let left = viewModel.estimate?.sendsLeft {
                row("Notes left", "\(left) of \(viewModel.estimate?.sendsPerWindow ?? 2) in \(viewModel.estimate?.windowDays ?? 30) days")
            }
        }
    }

    private func row(_ label: String, _ value: String) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Text(label)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Spacer(minLength: Spacing.s2)
            Text(value)
                .scaledFont(13.5, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.trailing)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}
