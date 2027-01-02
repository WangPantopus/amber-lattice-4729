//
//  DeliveryExampleCard.swift
//  Pantopus
//
//  "Try it on an order": one example order with the amounts as they stand on the page, saved or not. The server works out
//  every number.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class DeliveryExampleModel {
    private(set) var told: DeliveryExampleDTO?
    private(set) var problem: String?
    /// What is shown is about to change: the amounts moved on.
    private(set) var isSettling = false
    var withOffer = true
    /// Counted, to ask again after a failure.
    private(set) var tries = 0
    private let businessId: String
    private let api: APIClient

    init(businessId: String, api: APIClient = .shared) {
        self.businessId = businessId
        self.api = api
    }

    func tryAgain() {
        tries += 1
    }

    /// Asked at each pause in typing; a newer ask cancels this one.
    func work(out ask: DeliveryExampleAsk?) async {
        guard var ask else { return }
        ask.withOffer = withOffer
        isSettling = true
        problem = nil
        do {
            if told != nil { try await Task.sleep(for: .milliseconds(250)) }
            let answer: DeliveryExampleResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.deliveryExample(businessId: businessId, ask: ask), api: api
            )
            guard !Task.isCancelled else { return }
            told = answer.example
        } catch {
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            let fallback = "The example didn\u{2019}t load."
            problem = (error as? StorefrontFailure)?.message(or: fallback) ?? fallback
        }
        isSettling = false
    }
}

@MainActor
struct DeliveryExampleCard: View {
    @Bindable var model: DeliveryExampleModel
    /// Nil while an amount on the page is no amount.
    let ask: DeliveryExampleAsk?
    let isTaxed: Bool
    /// May change the amounts.
    let isMine: Bool
    /// The page it stands on: delivery's, or shipping's.
    var way = FulfillmentWay.delivery

    private var page: String {
        way == .shipping ? "shippingSettings" : "deliverySettings"
    }

    private struct Key: Hashable {
        let ask: DeliveryExampleAsk?
        let withOffer: Bool
        let tries: Int
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .firstTextBaseline) {
                Text("Try it on an order")
                    .scaledFont(17, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: Spacing.s2)
                Text("Example")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            content
        }
        .deliverySettingsCard()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("\(page).example")
        .task(id: Key(ask: ask, withOffer: model.withOffer, tries: model.tries)) { await model.work(out: ask) }
    }

    @ViewBuilder private var content: some View {
        if ask == nil {
            words(isMine ? "Finish the amounts to see an example order." : "There\u{2019}s no example until the prices are set.")
        } else if let problem = model.problem {
            words(problem)
            Button { model.tryAgain() } label: {
                Text("Try again").frame(minHeight: 44).pointerClickArea().pointerHighlightsWords()
            }
            .scaledFont(14, weight: .semibold)
            .foregroundStyle(Theme.Color.business)
            .accessibilityIdentifier("\(page).example.again")
        } else if let told = model.told {
            Toggle(isOn: $model.withOffer) {
                Text("With a \(told.offerText) Local Offer")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            .tint(Theme.Color.successSolid)
            .accessibilityIdentifier("\(page).example.offer")
            VStack(alignment: .leading, spacing: Spacing.s3) {
                verdict(told)
                if let rows = told.rows {
                    paid(rows)
                    if let keeps = told.keeps { kept(keeps) }
                }
            }
            .opacity(model.isSettling ? 0.6 : 1)
        } else {
            Shimmer(height: 280, cornerRadius: Radii.lg)
                .accessibilityLabel("Working out an example")
        }
    }

    private func words(_ text: String) -> some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func verdict(_ told: DeliveryExampleDTO) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                    counts(told).fixedSize()
                    Spacer(minLength: Spacing.s0)
                    answer(told).fixedSize()
                }
                VStack(alignment: .leading, spacing: 2) {
                    counts(told)
                    answer(told)
                }
            }
            .scaledFont(15, weight: .bold)
            if let note = told.note { words(note) }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            told.isFree ? Theme.Color.successLight : Theme.Color.appSurfaceSunken,
            in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("\(page).example.verdict")
    }

    private func counts(_ told: DeliveryExampleDTO) -> some View {
        Text("\(told.countsText) counts").foregroundStyle(Theme.Color.appText)
    }

    private func answer(_ told: DeliveryExampleDTO) -> some View {
        Text(told.verdict).foregroundStyle(told.isFree ? Theme.Color.success : Theme.Color.appTextSecondary)
    }

    private func paid(_ rows: DeliveryExampleDTO.Rows) -> some View {
        VStack(spacing: 10) {
            row("Items after specials", rows.itemsText)
            if let offer = rows.offerText { row("Local Offer", offer, ink: Theme.Color.success) }
            row(way == .shipping ? "Shipping" : "Delivery", rows.deliveryText)
            strong(isTaxed ? "Customer pays, before tax" : "Customer pays", rows.customerPaysText, size: 15)
        }
    }

    private func kept(_ keeps: DeliveryExampleDTO.Keeps) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Rectangle().fill(Theme.Color.appBorder).frame(height: 1)
            row(keeps.pantopusLabel, keeps.pantopusText)
            row("Card processing", keeps.cardText)
            strong("You keep", keeps.youKeepText, size: 18)
            words(keeps.deliveryNote)
            if let note = keeps.broughtNote { words(note) }
        }
    }

    private func row(_ label: String, _ amount: String, ink: Color? = nil) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            Text(label).foregroundStyle(ink ?? Theme.Color.appTextSecondary)
            Spacer(minLength: Spacing.s0)
            Text(amount).foregroundStyle(ink ?? Theme.Color.appText).wholePrice()
        }
        .scaledFont(14)
        .accessibilityElement(children: .combine)
    }

    private func strong(_ label: String, _ amount: String, size: CGFloat) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            Text(label)
            Spacer(minLength: Spacing.s0)
            Text(amount).wholePrice()
        }
        .scaledFont(size, weight: .bold)
        .foregroundStyle(Theme.Color.appText)
        .accessibilityElement(children: .combine)
    }
}
