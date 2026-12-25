//
//  ListingItemSections.swift
//  Pantopus
//
//  What a listing says about its item, and what it doesn't (`docs/product/deal-agent/12-eight-screens.html`, 29), under its
//  description. A listing without this block looks as it did, with no empty part.
//

import SwiftUI

struct ListingItemSections: View {
    let block: ListingItemBlock
    let listingId: String
    let isMine: Bool
    /// What a buyer ticks to ask about.
    let asking: ItemAskModel
    /// The seller changes it; with a fact, that one comes into sight.
    let onChange: (String?) -> Void
    /// A buyer asked: the listing says what became of it.
    let onAsked: () async -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            if !block.facts.isEmpty { facts }
            if isMine, !block.missing.isEmpty { missing }
            if !isMine, asks { ItemAskSection(block: block, listingId: listingId, model: asking, onAsked: onAsked) }
            if isMine || block.handoff != nil { handoff }
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, 22)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("listingItem")
    }

    /// There is something to ask, or something that was asked.
    private var asks: Bool {
        block.canAsk == true && !block.missing.isEmpty || block.missing.contains { $0.asked != nil }
    }

    private var facts: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealOverline(text: isMine ? "What you confirmed" : "About this item")
            ForEach(block.facts) { DealCheckLine(text: $0.text) }
            if !isMine, let note = block.factsNote { DealNote(text: note) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("listingItem.confirmed")
    }

    private var missing: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealOverline(text: "What it doesn\u{2019}t say")
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(Array(block.missing.enumerated()), id: \.element.id) { index, fact in
                    if index > 0 { PlaceRowDivider() }
                    DealRow(label: fact.label, value: "Add it", opens: true, identifier: "listingItem.add.\(fact.key)") {
                        onChange(fact.key)
                    }
                }
            }
        }
    }

    private var handoff: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DealOverline(text: "Pickup and delivery")
            if let handoff = block.handoff {
                if let pickup = handoff.pickup { DealCheckLine(text: pickup.line, line: isMine ? sellersLoading : handoff.loadingLine) }
                if let delivery = handoff.delivery {
                    DealCheckLine(text: delivery.line, line: isMine ? delivery.when : brought(delivery))
                }
                if !isMine { DealNote(text: "The seller shares the exact address after saying yes.") }
            } else {
                DealNote(text: "You haven\u{2019}t said when it can be picked up or delivered.")
            }
            if isMine {
                Button { onChange(nil) } label: {
                    HStack(spacing: Spacing.s1) {
                        Text(block.handoff == nil && block.facts.isEmpty ? "Add facts and hours" : "Change facts and hours")
                            .scaledFont(15, weight: .semibold)
                        Icon(.chevronRight, size: 14, strokeWidth: 2.25, color: Theme.Color.primaryInk)
                    }
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("listingItem.change")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("listingItem.when")
    }

    /// "Sat · 10–11 AM. They bring it to you."
    private func brought(_ delivery: ListingItemBlock.Delivery) -> String {
        [delivery.when, delivery.reachLine].compactMap(\.self).joined(separator: ". ")
    }

    /// The server's line speaks to the buyer.
    private var sellersLoading: String? {
        switch block.handoff?.loading {
        case "buyer": "The buyer loads it."
        case "seller": "You help load."
        default: block.handoff?.loadingLine == nil ? nil : "You left open who loads it."
        }
    }
}

/// Something that is so, with a green check, and what goes with it.
struct DealCheckLine: View {
    let text: String
    var line: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            Icon(.check, size: 15, strokeWidth: 2.8, color: Theme.Color.success)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(text.dotsStay)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appText)
                if let line, !line.isEmpty {
                    Text(line.dotsStay)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
    }
}

/// What a seller changes on a listing that is up.
struct ListingItemEditing: Identifiable {
    let listingId: String
    let category: String
    let title: String
    let isFree: Bool
    let block: ListingItemBlock
    /// The fact it was opened for.
    let fact: String?

    var id: String {
        "\(listingId)|\(fact ?? "")"
    }
}

/// "Change facts and hours": the two parts of the form, over the listing.
struct ListingItemSheet: View {
    let editing: ListingItemEditing
    let onSaved: () -> Void
    let onClose: () -> Void
    @State private var model: ListingItemModel
    /// As it was opened, to tell what was changed.
    @State private var start: ListingItemDraft
    @State private var refusal: String?
    @State private var isSaving = false

    init(editing: ListingItemEditing, onSaved: @escaping () -> Void, onClose: @escaping () -> Void) {
        self.editing = editing
        self.onSaved = onSaved
        self.onClose = onClose
        let model = ListingItemModel()
        model.isFree = editing.isFree
        model.open(editing.block, category: editing.category)
        _model = State(initialValue: model)
        _start = State(initialValue: model.draft)
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Facts and hours", isBusy: isSaving, onClose: onClose)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s5) {
                    if model.list == nil, !model.isUnread {
                        DealSkeleton(rows: 4)
                    } else {
                        ListingFactFields(model: model)
                    }
                    ListingHandoffFields(model: model)
                    if let refusal {
                        DealCard(title: refusal, tone: .warning, identifier: "listingItem.refusal").id(RefusalInSight.place)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(refusal)
            .bringsProblemIntoSight(model.stoppedAt)
            DealBottomBar(primary: DealAct(
                title: "Save",
                isEnabled: isTouched && NetworkMonitor.shared.isOnline,
                isBusy: isSaving,
                identifier: "listingItem.save"
            ) { save() })
        }
        .background(Theme.Color.appBg)
        .task(id: model.draft.kind) { await read() }
        .keepsTypedWords(isTouched, isBusy: isSaving)
        .closesOnEscape(enabled: !isTouched && !isSaving, perform: onClose)
        .cardIdealHeight(740)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("listingItem.sheet")
    }

    private var isTouched: Bool {
        model.draft != start
    }

    private func read() async {
        let isFirst = model.list == nil
        await model.read(category: editing.category, words: editing.title)
        guard isFirst, let key = editing.fact, let fact = model.facts.first(where: { $0.key == key }) else { return }
        model.stoppedAt = DealProblemPlace(id: "item.at.\(key)", words: fact.question, tries: 1)
    }

    private func save() {
        Keyboard.close()
        refusal = nil
        guard model.check(isTrying: true) else { return }
        isSaving = true
        Task {
            let went = await model.save(listingId: editing.listingId, category: editing.category)
            isSaving = false
            start = model.draft
            switch went {
            case .saved: onSaved()
            case let .refused(words): refusal = words
            }
        }
    }
}
