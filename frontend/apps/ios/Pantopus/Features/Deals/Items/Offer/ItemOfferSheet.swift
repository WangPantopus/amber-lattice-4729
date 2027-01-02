//
//  ItemOfferSheet.swift
//  Pantopus
//
//  The form behind "Make offer" on an item (`docs/product/deal-agent/12-eight-screens.html`, 30) and its review
//  (`design-revision-2.html`, 05A). Only the review has the button that sends.
//

import SwiftUI

struct ItemOfferSheet: View {
    @State private var model: ItemOfferModel
    /// What of mine could be given instead of money.
    @State private var trade: TradeOfferModel?
    @State private var way = TradeWay.money
    private let onTraded: (String) -> Void
    /// It is with the seller, in words for the listing's own page.
    private let onSent: (String) -> Void
    /// The page behind it has moved on: it closes, and the words are said there.
    private let onOver: (String) -> Void
    private let onAddHome: () -> Void
    private let onClose: () -> Void

    init(
        model: ItemOfferModel,
        onSent: @escaping (String) -> Void,
        onOver: @escaping (String) -> Void,
        onAddHome: @escaping () -> Void,
        onClose: @escaping () -> Void,
        tradeFor: ListingDTO? = nil,
        onTraded: @escaping (String) -> Void = { _ in }
    ) {
        _model = State(initialValue: model)
        _trade = State(initialValue: tradeFor.map { TradeOfferModel(target: $0) })
        self.onTraded = onTraded
        self.onSent = onSent
        self.onOver = onOver
        self.onAddHome = onAddHome
        self.onClose = onClose
    }

    var body: some View {
        NavigationStack(path: $model.path) {
            root
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: ItemOfferModel.Page.self) { page in
                    ItemOfferReviewPage(model: model, onSent: onSent, onAddHome: onAddHome, onClose: close)
                        .toolbar(.hidden, for: .navigationBar)
                        .pushedPage(page)
                }
        }
        .task { await model.open() }
        .onChange(of: model.over) { _, words in if let words { onOver(words) } }
        .keepsTypedWords(isTouched, isBusy: isSending)
        .closesOnEscape(enabled: !isTouched && !isSending, perform: close)
        .cardIdealHeight(760)
        .modifier(OfferSheetSize(hasTrade: trade != nil))
        .accessibilityIdentifier("itemOffer.sheet")
    }

    private var isTouched: Bool {
        model.isTouched || trade?.isTouched == true
    }

    private var isSending: Bool {
        model.isSending || trade?.isSending == true
    }

    private func close() {
        guard !isSending else { return }
        Keyboard.close()
        onClose()
    }

    @ViewBuilder private var root: some View {
        if let trade, way == .trade {
            VStack(spacing: Spacing.s0) {
                DealSheetBar(title: "Make an offer", isBusy: trade.isSending, onClose: close)
                TradeOfferForm(model: trade, onSent: onTraded) { TradeWaySwitch(way: $way) }
            }
            .background(Theme.Color.appBg)
        } else if let form = model.form {
            ItemOfferFormPage(model: model, form: form, way: trade == nil ? nil : $way, onAddHome: onAddHome, onClose: close)
                .background(Theme.Color.appBg)
        } else {
            VStack(spacing: Spacing.s0) {
                DealSheetBar(title: "Your offer", onClose: close)
                ScrollView {
                    if case let .unread(words) = model.stage {
                        DealUnread(words: words) { Task { await model.open() } }
                    } else {
                        DealSkeleton(rows: 5).padding(.horizontal, Spacing.s4)
                    }
                }
            }
            .background(Theme.Color.appBg)
        }
    }
}

/// 30A, and 30B once the seller changed something meanwhile.
private struct ItemOfferFormPage: View {
    @Bindable var model: ItemOfferModel
    let form: ItemTermsModel
    /// Money or a trade, where the item is open to both.
    var way: Binding<TradeWay>?
    let onAddHome: () -> Void
    let onClose: () -> Void

    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: way == nil ? "Your offer" : "Make an offer", isBusy: model.isLooking, onClose: onClose)
            ScrollView {
                MoneyOfferFields(hinge: hinge, spacing: Spacing.s3) {
                    DealHeading(text: model.title)
                    if let way { TradeWaySwitch(way: way) }
                    if let changed = model.changed { ItemChangedCards(changed: changed) }
                    ItemTermsFields(model: form, onAddHome: onAddHome, identifier: "itemOffer")
                } note: {
                    openUntil
                    note
                    if let refusal = model.refusal {
                        ItemOfferRefusal(words: refusal, onAddHome: model.needsHome ? onAddHome : nil)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.path.isEmpty ? model.refusal : nil)
            .bringsProblemIntoSight(model.changed.map { .changed($0.words, after: nil) })
            buttons
                .padding(.leading, typeSize.isAccessibilitySize ? 0 : hinge?.maxX ?? 0)
        }
        .modifier(MoneyOfferColumn(maxWidth: way == nil ? .infinity : 640, hinge: $hinge))
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("itemOffer.form")
    }

    // MARK: How long it is open

    private var openUntil: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                if let until = model.until {
                    DatePicker(
                        "Offer open until",
                        selection: Binding(get: { until }, set: { model.until = $0 }),
                        in: min(Date(), until)...max(model.latest, until)
                    )
                    .padding(.vertical, Spacing.s2)
                    .environment(\.timeZone, model.zone)
                    .environment(\.calendar, DealTimes.calendar(model.zone))
                    .scaledFont(15)
                    .tint(Theme.Color.primary600)
                    .accessibilityIdentifier("itemOffer.until")
                    if let problem = model.untilProblem {
                        Text(problem)
                            .scaledFont(13, weight: .medium)
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.bottom, Spacing.s2)
                    }
                    PlaceRowDivider()
                    Button { withAnimation(.easeInOut(duration: 0.2)) { model.until = nil } } label: {
                        Text("As long as it can be")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .contentShape(Rectangle())
                            .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("itemOffer.until.longest")
                } else {
                    DealRow(label: "Offer open until", value: "As long as it can be", opens: true, identifier: "itemOffer.until") {
                        Keyboard.close()
                        withAnimation(.easeInOut(duration: 0.2)) { model.proposeUntil() }
                    }
                }
            }
            if let line = model.openLine { DealNote(text: line) }
        }
    }

    private var note: some View {
        TextField("", text: $model.note, prompt: Text("Add a note (optional)"), axis: .vertical)
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appText)
            .lineLimit(2...6)
            .onChange(of: model.note) { _, now in if now.count > 500 { model.note = String(now.prefix(500)) } }
            .padding(.vertical, 2)
            .typesInFieldOnTap()
            .dealBox()
            .accessibilityLabel("Add a note, optional")
            .accessibilityIdentifier("itemOffer.note")
    }

    private var buttons: some View {
        let isOnline = NetworkMonitor.shared.isOnline
        let missing = form.problem ?? model.untilProblem
        return DealBottomBar(
            primary: DealAct(
                title: "Review your offer",
                isEnabled: missing == nil && isOnline,
                isBusy: model.isLooking,
                identifier: "itemOffer.look"
            ) {
                Keyboard.close()
                Task { await model.look() }
            },
            quiet: DealAct(title: "Not now", identifier: "itemOffer.notNow", run: onClose),
            why: isOnline ? missing : DealWords.offline,
            isNextStep: isOnline
        )
    }
}

/// Where a trade can be offered too, the sheet is page-wide on an iPad, for the trade's two columns.
private struct OfferSheetSize: ViewModifier {
    let hasTrade: Bool

    func body(content: Content) -> some View {
        if hasTrade {
            content.presentationSizingPageFittedOnIPad([.large])
        } else {
            content.presentationDetentsFittingContentOnIPad([.large])
        }
    }
}

/// 05A: what is about to be sent, as the server reads it back.
private struct ItemOfferReviewPage: View {
    let model: ItemOfferModel
    let onSent: (String) -> Void
    let onAddHome: () -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Review your offer", isBusy: model.isSending, onBack: { model.path = [] }, onClose: onClose)
            ScrollView {
                if let review = model.review {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        VStack(alignment: .leading, spacing: Spacing.s1) {
                            DealHeading(text: review.title)
                            DealNote(text: [model.title, model.form?.askingLine].compactMap(\.self).joined(separator: ". "))
                        }
                        DealRowGroup(rows: review.rows, identifier: "itemOffer.rows")
                        if let words = DealTimes.note(zone: model.zone.identifier, place: "the item") { DealNote(text: words) }
                        if !model.note.isEmpty { note }
                        ForEach(Array((review.warnings ?? []).enumerated()), id: \.offset) { _, warning in
                            DealCard(title: warning.title, line: warning.line, tone: .warning, identifier: "itemOffer.warning")
                        }
                        if let words = review.note { DealNote(text: words) }
                        if let refusal = model.refusal {
                            ItemOfferRefusal(words: refusal, onAddHome: model.needsHome ? onAddHome : nil)
                        }
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s2)
                    .padding(.bottom, Spacing.s6)
                }
            }
            .bringsRefusalIntoSight(model.path.isEmpty ? nil : model.refusal)
            buttons
        }
        .background(Theme.Color.appBg)
        // Swiped back while it is on its way, the form would stand there as if nothing was sent.
        .navigationBarBackButtonHidden(model.isSending)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("itemOffer.review")
    }

    private var note: some View {
        Text("\u{201C}\(model.note.trimmingCharacters(in: .whitespacesAndNewlines))\u{201D}")
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .dealBox()
            .accessibilityIdentifier("itemOffer.said")
    }

    private var buttons: some View {
        DealBottomBar(
            primary: DealAct(
                title: model.review?.button ?? "Send",
                isEnabled: NetworkMonitor.shared.isOnline,
                isBusy: model.isSending,
                identifier: "itemOffer.send"
            ) {
                Task { if await model.send() { onSent(sent) } }
            },
            quiet: DealAct(title: "Change terms", identifier: "itemOffer.edit") { model.path = [] },
            why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline
        )
    }

    private var sent: String {
        guard let cents = model.review?.totalCents, cents > 0 else { return "Sent. The seller knows you\u{2019}re interested." }
        return "Sent. Your \(DealMoney.text(cents: cents)) offer is with the seller."
    }
}

/// What they had read or chosen beside what the seller changed. Their price and note are kept.
private struct ItemChangedCards: View {
    let changed: ItemOfferModel.Changed

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealCard(title: changed.words, tone: .warning, identifier: "itemOffer.changed").id(DealProblemPlace.changedElsewhere)
            ForEach(changed.rows) { row in
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    if let before = row.before { said(before.label, before.value) }
                    if row.before != nil { PlaceRowDivider() }
                    said("The seller changed", row.now, isNew: true)
                }
                .dealBox()
                .accessibilityElement(children: .combine)
            }
            DealNote(text: "Nothing was sent. Your price and note are still here.")
        }
    }

    private func said(_ label: String, _ words: String, isNew: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .scaledFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text(words.dotsStay)
                .scaledFont(15, weight: isNew ? .semibold : .regular)
                .foregroundStyle(Theme.Color.appText)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Why an offer couldn't be looked at or sent, above the buttons.
private struct ItemOfferRefusal: View {
    let words: String
    let onAddHome: (() -> Void)?

    var body: some View {
        VStack(spacing: Spacing.s3) {
            DealCard(title: words, tone: .warning, identifier: "itemOffer.refusal")
            if let onAddHome {
                DecisionButton(act: Decision.Act(id: "home", title: "Add your home", style: .outlined), action: onAddHome)
                    .accessibilityIdentifier("itemOffer.refusal.addHome")
            }
        }
        .id(RefusalInSight.place)
    }
}
