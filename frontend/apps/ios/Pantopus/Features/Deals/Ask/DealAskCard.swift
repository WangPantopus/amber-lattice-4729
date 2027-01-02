//
//  DealAskCard.swift
//  Pantopus
//
//  The filled card in "Ask Pantopus" (`docs/product/deal-agent/17-review-screens.html`, 85): under what was understood stands the whole
//  permission, and only then its button. "Adjust preferences" opens the short sheet over the chat, with everything kept. Something
//  that isn't posted yet opens in the composer, where its own button posts it.
//

import SwiftUI

/// What stands between a card's rows and its button.
struct DealAskPermission: View {
    let deal: DealCardDTO

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            heading("What you allow")
            lines(deal.allowed, isNo: false)
            if !deal.never.isEmpty {
                heading("Never")
                lines(deal.never, isNo: true)
            }
            if let words = deal.othersSee {
                heading("What others see")
                Text([words, deal.privateLine].compactMap(\.self).joined(separator: " "))
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let line = deal.endsLine {
                Text(line)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("dealAsk.permission")
    }

    private func heading(_ words: String) -> some View {
        Text(words)
            .scaledFont(13, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .padding(.top, Spacing.s1)
            .accessibilityAddTraits(.isHeader)
    }

    private func lines(_ lines: [String], isNo: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            ForEach(lines, id: \.self) { line in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Icon(isNo ? .x : .check, size: 12, strokeWidth: 2.6, color: isNo ? Theme.Color.appTextSecondary : Theme.Color.success)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                        .accessibilityHidden(true)
                    Text(line)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// The quiet row under a card's button, and what stands in the button's place once the card is old.
struct DealAskWays: View {
    let deal: DealCardDTO
    /// Used elsewhere, too old, or changed: only a new reading can start anything.
    let isOld: Bool
    @Binding var opened: DealAskOpened?
    @State private var isComposing = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            if isOld {
                CompactButton(title: "Look at it again", variant: .primary, size: .footer) { opened = DealAskOpened(deal: deal) }
                    .accessibilityIdentifier("dealAsk.again")
            } else {
                if let review = deal.review {
                    CompactButton(title: review.label, variant: .primary, size: .footer) { isComposing = true }
                        .accessibilityIdentifier("dealAsk.review")
                }
                if let adjust = deal.adjust {
                    Button { opened = DealAskOpened(deal: deal) } label: {
                        HStack(spacing: Spacing.s1) {
                            Text(adjust.label).scaledFont(13, weight: .semibold)
                            Icon(.chevronRight, size: 13, strokeWidth: 2.4, color: Theme.Color.primaryInk).accessibilityHidden(true)
                        }
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 40)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("dealAsk.adjust")
                }
            }
        }
        .sheet(item: $opened) { DealAskSheet(opened: $0) { opened = nil } }
        .fullScreenCover(isPresented: $isComposing) {
            GigComposeWizardView(viewModel: GigComposeViewModel(initialState: .asked(deal))) { gigId in
                isComposing = false
                DeepLinkRouter.shared.handle(path: "pantopus://gigs/\(gigId)")
            }
            .sheetLeavesScreenColumn()
        }
    }
}

/// The card whose terms are looked at.
struct DealAskOpened: Identifiable, Equatable {
    let id = UUID()
    let deal: DealCardDTO

    /// `pantopus://deals/new?role=buyer&card=…`
    var cardId: String? {
        let items = deal.adjust?.link.flatMap(URLComponents.init(string:))?.queryItems
        let id = items?.first { $0.name == "card" }?.value
        return id.flatMap { UUID(uuidString: $0)?.uuidString.lowercased() }
    }
}

/// The short sheet over the chat, filled in with what the card was made of. A card that is over opens it with nothing in it.
private struct DealAskSheet: View {
    private enum Sheet {
        case buyer(FindItemModel), helper(FindWorkModel), poster(LetPantopusModel), seller(SellModel)
    }

    private enum Stage {
        case reading, unread(String), ready(Sheet)
    }

    let opened: DealAskOpened
    let onClose: () -> Void
    @State private var stage = Stage.reading

    var body: some View {
        Group {
            switch stage {
            case .reading: waiting { DealSkeleton(rows: 6) }
            case let .unread(words): waiting { DealUnread(words: words) { await read() } }
            case let .ready(sheet): content(sheet)
            }
        }
        .task { await read() }
    }

    private func waiting(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Adjust preferences", onClose: onClose)
            ScrollView { content().padding(Spacing.s4) }
        }
        .background(Theme.Color.appBg)
        .presentationDetentsFittingContentOnIPad([.large])
    }

    @ViewBuilder
    private func content(_ sheet: Sheet) -> some View {
        switch sheet {
        case let .buyer(model):
            FindItemView(model: model, isSheet: true, onBack: onClose, onFound: started)
                .keepsTypedWords(model.isTouched, isBusy: model.reader.isSaving)
                .presentationSizingPageOnIPad()
                .sheetLeavesScreenColumn()
        case let .helper(model):
            FindWorkView(model: model, isSheet: true, onBack: onClose, onFound: started)
                .keepsTypedWords(model.isTouched, isBusy: model.isSaving)
                .presentationSizingPageOnIPad()
                .sheetLeavesScreenColumn()
        case let .poster(model):
            LetPantopusSheet(model: model, onUse: { _ in use(model) }, onManual: onClose, onClose: onClose)
        case let .seller(model):
            SellSheet(model: model, onOn: { _ in onClose() }, onClose: onClose)
        }
    }

    /// Whether I may also book is asked on the page of the instructions.
    private func use(_ model: LetPantopusModel) {
        guard let next = model.bookingAsk else { return onClose() }
        HoldAsk.after(next.id)
        started(next.id)
    }

    /// The search is on: its page opens, and Back returns to the chat.
    private func started(_ id: String) {
        onClose()
        DeepLinkRouter.shared.handle(path: "pantopus://deals/\(id)")
    }

    private func read() async {
        if case .ready = stage { return }
        stage = .reading
        // Nothing of it is on the server yet: the card has what the sheet starts from.
        if let task = opened.deal.task {
            stage = .ready(.poster(LetPantopusModel(
                draft: opened.deal.terms,
                requirements: [],
                starts: DealTimes.date(task.scheduledStart),
                closes: nil,
                task: DealTaskDraft(asked: task)
            )))
            return
        }
        guard let id = opened.cardId else { return empty() }
        do {
            let card: DealCardTerms = try await APIClient.shared.request(DealEndpoints.card(id: id))
            fill(card)
        } catch {
            guard !Task.isCancelled else { return }
            if DealWords.refused(error) != nil || DealWords.words(for: error) == DealWords.gone { return empty() }
            stage = .unread(DealWords.reading(error))
        }
    }

    private func fill(_ card: DealCardTerms) {
        switch card.terms {
        case let .buyer(terms): stage = .ready(.buyer(FindItemModel(asked: terms, said: card.said)))
        case let .helper(terms): stage = .ready(.helper(FindWorkModel(asked: terms, said: card.said)))
        case let .poster(terms):
            guard let gigId = card.subject?.id else { return empty() }
            stage = .ready(.poster(LetPantopusModel(gigId: gigId, asked: terms, said: card.said)))
        case let .seller(terms):
            guard let listingId = card.subject?.id else { return empty() }
            stage = .ready(.seller(SellModel(listingId: listingId, title: "", kept: terms)))
        }
    }

    /// The card is over: the sheet begins anew, where it doesn't need one of their own things.
    private func empty() {
        switch opened.deal.role {
        case "buyer": stage = .ready(.buyer(FindItemModel()))
        case "helper": stage = .ready(.helper(FindWorkModel()))
        default: stage = .unread(DealWords.gone)
        }
    }
}

extension DealTaskDraft {
    /// The task a card was made for, as it is read for its instructions.
    init(asked task: DealCardTask) {
        self.init(
            title: task.title,
            category: task.category ?? "",
            requirements: task.requirements?.map { GigRequirementChoice(key: $0.key, by: .helper) },
            estimatedDuration: task.estimatedDuration,
            scheduleType: task.scheduledStart == nil ? "flexible" : "scheduled",
            scheduledStart: task.scheduledStart,
            timeWindowEnd: task.timeWindowEnd,
            engagementMode: "quotes",
            payType: "offers",
            price: nil,
            location: nil
        )
    }
}

extension GigComposeFormState {
    /// The composer, filled in with what was said in the chat. Everything is read and changed there, and only its own button posts it.
    static func asked(_ deal: DealCardDTO) -> GigComposeFormState {
        var form = GigComposeFormState.empty
        guard let task = deal.task else { return form }
        form.title = task.title ?? ""
        form.description = task.description ?? ""
        form.describeText = [task.title, task.description].compactMap(\.self).joined(separator: ". ")
        form.category = task.category.flatMap { name in GigComposeCategory.allCases.first { $0.backendLabel == name } }
        form.requirements = task.requirements?.map { GigRequirementChoice(key: $0.key, by: .helper) }
        form.requirementsCategory = form.category
        form.scheduleType = DealTimes.date(task.scheduledStart) == nil ? .flexible : .oneTime
        // The composer reads whole seconds only: a time as the server writes it would count as none.
        form.scheduledStartISO = DealTimes.date(task.scheduledStart).map(DealTimes.iso)
        form.windowEndISO = DealTimes.date(task.timeWindowEnd).map(DealTimes.iso)
        if let hours = task.estimatedDuration { form.pricing.length = GigTaskLength.nearest(to: hours) }
        // What such a card starts is comparing bids.
        form.pricing.style = .quotes
        form.instructions = deal.terms ?? PosterTerms()
        // Its kind is known: what was said is looked over from the step after the words, and isn't read by a model again.
        if form.category != nil {
            form.composeMode = .manual
            form.step = GigComposeStep.fillGaps.rawValue
        }
        return form
    }
}
