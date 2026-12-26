//
//  GigPriceStep.swift
//  Pantopus
//
//  The price step both task composers share (docs/product/gigs-set-prices):
//  about how long the task takes, who names the price, the price beside a
//  typical range, and the saved card a Need now price is held on. The
//  composer keeps what was chosen (`GigPriceChoice`) in its own form.
//

import Observation
import SwiftUI

/// What the price step reads: the typical range and the poster's saved cards.
@Observable
@MainActor
final class GigPriceStepModel {
    /// The typical range for this kind of job and length; nil shows nothing.
    private(set) var range: GigPriceBenchmarkDTO?
    /// Cards a hold can go on, the default one first.
    private(set) var cards: [PaymentMethodDTO] = []
    private(set) var isLoadingCards = false
    private(set) var isAddingCard = false
    private(set) var cardError: String?

    private let api: APIClient
    /// The app's own saved cards, for its add-card sheet and an unfinished card setup it keeps.
    @ObservationIgnored private lazy var savedCards = PaymentsViewModel()
    private var rangeRequest = 0

    init(api: APIClient) {
        self.api = api
    }

    /// `GET /api/gigs/price-benchmark` for this kind of job and length. A failed read shows no range.
    func loadRange(category: String?, length: GigTaskLength?, latitude: Double?, longitude: Double?) async {
        rangeRequest += 1
        let request = rangeRequest
        range = nil
        guard let category, let hours = length?.hours else { return }
        let reply: GigPriceBenchmarkResponse? = try? await api.request(
            GigsEndpoints.priceBenchmark(category: category, lat: latitude, lng: longitude, durationHours: hours)
        )
        guard request == rangeRequest else { return }
        range = reply?.benchmark
    }

    func loadCards() async {
        guard !isLoadingCards else { return }
        isLoadingCards = true
        cardError = nil
        defer { isLoadingCards = false }
        do {
            let reply: PaymentMethodsResponse = try await api.request(PaymentsEndpoints.methods())
            cards = reply.paymentMethods.filter { $0.paymentMethodType == "card" && !Self.isExpired($0) }
        } catch {
            // Leaving the step stops the read; that is no failure to tell.
            guard !Task.isCancelled else { return }
            cardError = (error as? APIError)?.errorDescription ?? "Couldn't load your cards. Please try again."
        }
    }

    /// Adds a card with the sheet Payments uses. Answers the new card's id, or nil when none was added.
    func addCard() async -> String? {
        guard !isAddingCard else { return nil }
        isAddingCard = true
        defer { isAddingCard = false }
        let before = Set(cards.map(\.id))
        await savedCards.tapAddMethod()
        let problem = savedCards.actionError
        savedCards.clearActionError()
        await loadCards()
        let added = cards.first { !before.contains($0.id) }?.id
        if added == nil, let problem { cardError = problem }
        return added
    }

    /// "Visa ···· 4242"
    static func name(of card: PaymentMethodDTO) -> String {
        PaymentsViewModel.uiMethod(from: card).label.replacingOccurrences(of: " •• ", with: " ···· ")
    }

    /// A card is good through the last day of the month it names.
    private static func isExpired(_ card: PaymentMethodDTO) -> Bool {
        guard let year = card.cardExpYear, let month = card.cardExpMonth else { return false }
        let now = Calendar(identifier: .gregorian).dateComponents(in: .gmt, from: Date())
        return (year, month) < (now.year ?? 0, now.month ?? 0)
    }
}

struct GigPriceFields: View {
    /// What the typical range is asked for.
    struct Job: Hashable {
        var category: String?
        var latitude: Double?
        var longitude: Double?
    }

    let model: GigPriceStepModel
    @Binding var choice: GigPriceChoice
    /// The way that applies now: the poster's own choice, or the first one for the kind of work.
    let style: GigPriceStyle
    var styles = GigPriceStyle.choices
    let job: Job
    var priceError: String?
    var cardError: String?
    /// Off where the length has a row of its own.
    var asksLength = true
    /// The ways in other words, drawn as the deal agent's cards (`gig_scope`).
    var words: ((GigPriceStyle) -> (label: String, line: String))?

    @FocusState private var isTypingPrice: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if asksLength { GigLengthPicker(length: $choice.length) }
            VStack(spacing: Spacing.s2) {
                ForEach(styles, id: \.self) { option in way(option) }
            }
            if style.hasPostersPrice {
                priceField
            }
            if style == .needNow {
                GigHoldCardRow(model: model, choice: $choice, error: cardError)
            }
        }
        .task(id: RangeKey(job: job, length: choice.length)) {
            await model.loadRange(
                category: job.category, length: choice.length, latitude: job.latitude, longitude: job.longitude
            )
        }
    }

    @ViewBuilder
    private func way(_ option: GigPriceStyle) -> some View {
        let identifier = "gigPrice.style.\(option.rawValue)"
        if let said = words?(option) {
            DealCard(title: said.label, line: said.line, isChosen: option == style, identifier: identifier) { choice.style = option }
        } else {
            GigRadioRow(label: option.label, subcopy: option.subcopy, isSelected: option == style, identifier: identifier) {
                choice.style = option
            }
        }
    }

    private struct RangeKey: Hashable {
        let job: Job
        let length: GigTaskLength?
    }

    private var priceField: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            PantopusTextField(
                "Price",
                text: $choice.price,
                placeholder: "0",
                state: priceError.map { .error($0) } ?? .default,
                isRequired: true,
                keyboardType: .decimalPad,
                identifier: "gigPrice.amount",
                leadingText: "$"
            )
            .focused($isTypingPrice)
            suggestedPrices
            if let rangeLine {
                Text(rangeLine)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("gigPrice.range")
            }
        }
    }

    /// The server's amounts for this kind of job and length: a tap fills in the price, "Custom" goes to the field.
    @ViewBuilder private var suggestedPrices: some View {
        if let amounts = model.range?.suggested, !amounts.isEmpty {
            let chosen = amounts.first { $0 == choice.amount }.map(Self.typed)
            ChipPicker(
                options: amounts.map { ChipPicker.Option(id: Self.typed($0), label: GigOwnerBidsPanel.amountLabel($0)) }
                    + [ChipPicker.Option(id: Self.custom, label: "Custom")],
                selection: Binding(
                    get: { chosen ?? (choice.amount == nil ? nil : Self.custom) },
                    set: { picked in
                        if let picked, picked != Self.custom {
                            choice.price = picked
                        } else {
                            if chosen != nil { choice.price = "" }
                            if picked == Self.custom || chosen == nil { isTypingPrice = true }
                        }
                    }
                ),
                identifier: "gigPrice.suggested"
            )
        }
    }

    private static let custom = "custom"

    /// "65", as someone would type it.
    private static func typed(_ amount: Double) -> String {
        String(Int(amount))
    }

    /// It says what is typical; it never fills in the price or holds it back.
    private var rangeLine: String? {
        guard let range = model.range, let words = choice.length?.words else { return nil }
        let prices = "\(GigOwnerBidsPanel.amountLabel(range.low)) to \(GigOwnerBidsPanel.amountLabel(range.high)) for \(words)."
        switch range.source {
        case "local": return "People nearby paid \(prices)"
        case "estimate":
            return "Typical: \(prices) Our estimate, not prices from your area.\nFor one person. Materials and mileage are extra."
        default: return nil
        }
    }
}

/// "How long will it take?"
struct GigLengthPicker: View {
    @Binding var length: GigTaskLength?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("How long will it take?")
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appText)
            ChipPicker(
                options: GigTaskLength.allCases.map { ChipPicker.Option(id: $0.rawValue, label: $0.label) },
                selection: Binding(
                    get: { length?.rawValue },
                    set: { length = $0.flatMap(GigTaskLength.init(rawValue:)) }
                ),
                identifier: "gigPrice.length"
            )
        }
    }
}

/// The saved card a Need now price is held on once someone accepts.
private struct GigHoldCardRow: View {
    let model: GigPriceStepModel
    @Binding var choice: GigPriceChoice
    let error: String?

    private var card: PaymentMethodDTO? {
        model.cards.first { $0.id == choice.cardId }
    }

    private var line: String {
        let price = choice.amount.map(GigOwnerBidsPanel.amountLabel) ?? "The price"
        let card = card.map(GigPriceStepModel.name(of:)) ?? "your card"
        return "\(price) will be held on \(card) as soon as someone accepts. If nobody does, nothing is held."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(.creditCard, size: 18, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                Text(line)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("gigPrice.cardLine")
                Spacer(minLength: Spacing.s0)
                if card != nil { changeMenu }
            }
            if card == nil, model.isLoadingCards {
                Text("Loading your cards…")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else if card == nil {
                Button(model.isAddingCard ? "Adding card…" : "Add a card", action: addCard)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .buttonStyle(.plain)
                    .disabled(model.isAddingCard)
                    .accessibilityIdentifier("gigPrice.cardAdd")
            }
            if let problem = model.cardError ?? (card == nil ? error : nil) {
                Text(problem)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("gigPrice.cardError")
                if model.cards.isEmpty, model.cardError != nil {
                    Button("Try again") { Task { await loadCards() } }
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("gigPrice.cardRetry")
                }
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .task { await loadCards() }
    }

    private var changeMenu: some View {
        Menu {
            ForEach(model.cards) { card in
                Button(GigPriceStepModel.name(of: card)) { choice.cardId = card.id }
            }
            Divider()
            Button("Add a card", action: addCard)
        } label: {
            Text("Change")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.primaryInk)
                .frame(minWidth: 44, minHeight: 44, alignment: .topTrailing)
        }
        .disabled(model.isAddingCard)
        .accessibilityIdentifier("gigPrice.cardChange")
    }

    /// The card chosen before, while it can still be used; else the default one, shown in the line above.
    private func loadCards() async {
        await model.loadCards()
        if card == nil, !Task.isCancelled { choice.cardId = model.cards.first?.id }
    }

    private func addCard() {
        Task {
            if let added = await model.addCard() { choice.cardId = added }
            if card == nil { choice.cardId = model.cards.first?.id }
        }
    }
}
