//
//  LetPantopusSheet.swift
//  Pantopus
//
//  The one sheet for what Pantopus may do for a poster (`docs/product/deal-agent/03-seven-screens.html`, 12, the design's
//  01B before negotiation exists). It is prefilled, changed in place, and says what the helpers see.
//

import SwiftUI

struct LetPantopusSheet: View {
    @Bindable var model: LetPantopusModel
    /// "Use these instructions": for a draft with the terms to keep, for a posted task once they are on.
    let onUse: (PosterTerms) -> Void
    /// "Keep it manual".
    let onManual: () -> Void
    let onClose: () -> Void
    @State private var seesRunning = false

    var body: some View {
        if let whole = model.whole {
            DealReviewSheet(model: whole, onStarted: { onUse(PosterTerms()) }, onChange: onClose, onClose: onClose)
        } else {
            sheet
        }
    }

    private var sheet: some View {
        VStack(spacing: Spacing.s0) {
            DealSheetBar(title: "Let Pantopus handle it", isBusy: model.isSaving, onClose: onClose)
            ScrollView {
                Group {
                    switch model.stage {
                    case .reading: DealSkeleton()
                    case let .unread(words): DealUnread(words: words) { await model.read() }
                    case let .full(words): DealUnread(words: words, isFull: true) { await model.read() }
                    case .ready: rows
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.refusal)
            .bringsProblemIntoSight(model.stoppedAt)
            // What it may do is read before it is allowed: then the buttons stand under it.
            if model.stage == .ready, !model.negotiation.isOn { buttons }
        }
        .background(Theme.Color.appBg)
        .task { await model.read() }
        .task(id: model.readBackKey) { await model.readBack() }
        .keepsTypedWords(model.isTouched, isBusy: model.isSaving)
        .closesOnEscape(enabled: !model.isTouched && !model.isSaving, perform: onClose)
        .cardIdealHeight(740)
        .presentationDetentsFittingContentOnIPad([.large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("letPantopus")
    }

    private var rows: some View {
        let negotiates = model.negotiation.isOn
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            if let changed = model.changedElsewhere {
                DealCard(title: changed, tone: .warning, identifier: "letPantopus.changed").id(DealProblemPlace.changedElsewhere)
            }
            DealHeading(text: "What can I do for you?")
            if !negotiates { DealNote(text: DealWords.promise) }
            DealLevels(choices: levels, chosen: model.negotiation.level, identifier: "letPantopus") { level in
                Keyboard.close()
                withAnimation(.easeInOut(duration: 0.2)) { model.negotiation.level = level }
            }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                limit.id(LetPantopusModel.Row.limit.place)
                if negotiates { NegotiatePrices(model: model) }
                if !model.requirements.isEmpty {
                    PlaceRowDivider()
                    must.id(LetPantopusModel.Row.must.place)
                }
                if negotiates { NegotiateTrades(model: model, onToggle: toggle) }
                PlaceRowDivider()
                until.id(LetPantopusModel.Row.until.place)
            }
            DealOverline(text: "What matters most")
            DealSegments(choices: DealPriority.allCases, chosen: $model.priority, identifier: "letPantopus.priority") { $0.label }
            if negotiates {
                permission
            } else {
                DealNote(text: "Only you see this limit. Helpers see the task and the time window.")
                DealCard(title: "You\u{2019}ll pick and pay.", line: model.startsWords, tone: .info, identifier: "letPantopus.pay")
            }
            if let refusal = model.refusal {
                DealCard(title: refusal, tone: .warning, identifier: "letPantopus.refusal").id(RefusalInSight.place)
                if model.isFull {
                    DealQuietButton(act: DealAct(title: DealWords.seeRunning, identifier: "letPantopus.running") { seesRunning = true })
                        .showsWhatRuns($seesRunning) { await model.readAgain() }
                } else if negotiates, model.permission == nil {
                    DealQuietButton(act: DealAct(title: DealWords.tryAgain, identifier: "letPantopus.readAgain") {
                        Task { await model.readAgain() }
                    })
                }
            }
            if negotiates { buttons }
        }
    }

    /// Before the server said which there are, the one that is always there, and the one that was chosen.
    private var levels: [DealLevelChoice] {
        guard model.levels.isEmpty else { return model.levels }
        let assist = DealWords.assist(isOffers: model.speaksOfOffers)
        let first = DealLevelChoice(id: .assist, title: "Assist me", line: assist, isOffered: true)
        return model.negotiation.isOn ? [first, .negotiate] : [first]
    }

    /// 23B: what it may do and never does, in full, and what helpers see.
    @ViewBuilder private var permission: some View {
        if let words = model.permission {
            // While newer terms are read back, these are about the older ones.
            DealPermissionLists(words: words, others: "What helpers see")
                .opacity(model.isReadBack ? 1 : 0.45)
            DealCard(
                title: "You\u{2019}ll pick and pay.",
                line: [model.startsWords, words.endsLine].compactMap(\.self).joined(separator: " "),
                tone: .info,
                identifier: "letPantopus.pay"
            )
            DealNote(text: DealWords.promise)
        } else if model.refusal == nil {
            DealSkeleton(rows: 3)
        }
    }

    private var limit: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealAmountRow(
                label: "Total limit, with fees",
                placeholder: "None",
                text: $model.limit,
                wholeOnly: true,
                problem: model.problems[.limit],
                identifier: "letPantopus.limit"
            )
        }
    }

    private var must: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Must include",
                value: model.mustText,
                problem: model.problems[.must],
                opens: true,
                isOpen: model.open == .must,
                identifier: "letPantopus.must"
            ) { toggle(.must) }
            if model.open == .must {
                ForEach(model.requirements) { item in
                    DealTickRow(title: item.label, isOn: model.must.contains(item.id), identifier: "letPantopus.must.\(item.id)") {
                        model.must.formSymmetricDifference([item.id])
                    }
                }
                .padding(.bottom, Spacing.s1)
            }
        }
    }

    private var until: some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "Compare until",
                value: [DealTimes.moment(model.until, zone: model.zone), DealTimes.name(of: model.zone, at: model.until)]
                    .compactMap(\.self).joined(separator: " "),
                problem: model.problems[.until],
                opens: true,
                isOpen: model.open == .until,
                identifier: "letPantopus.until"
            ) { toggle(.until) }
            if model.open == .until {
                DatePicker(
                    "Compare until",
                    selection: Binding(get: { model.until }, set: { model.pickedUntil = $0 }),
                    in: Self.range(until: model.latest, showing: model.until),
                    displayedComponents: [.date, .hourAndMinute]
                )
                .datePickerStyle(.compact)
                .environment(\.timeZone, model.zone)
                .environment(\.calendar, DealTimes.calendar(model.zone))
                .labelsHidden()
                .tint(Theme.Color.primary600)
                .padding(.bottom, Spacing.s3)
                .accessibilityIdentifier("letPantopus.until.date")
            }
        }
    }

    /// From now until the task starts; what stands there is always in it.
    private static func range(until latest: Date?, showing shown: Date) -> ClosedRange<Date> {
        let first = min(Date(), shown)
        return first...max(latest ?? Date().addingTimeInterval(60 * 24 * 3600), shown)
    }

    private func toggle(_ row: LetPantopusModel.Row) {
        Keyboard.close()
        withAnimation(.easeInOut(duration: 0.2)) { model.open = model.open == row ? nil : row }
    }

    private var buttons: some View {
        DealBottomBar(
            primary: DealAct(
                title: "Use these instructions",
                isEnabled: model.negotiation.isOn ? model.isReadBack && NetworkMonitor.shared.isOnline
                    : model.subject == .draft || NetworkMonitor.shared.isOnline,
                isBusy: model.isSaving,
                identifier: "letPantopus.use"
            ) { use() },
            quiet: DealAct(
                title: model.isChange ? "Keep them as they are" : "Keep it manual",
                identifier: "letPantopus.manual",
                run: onManual
            ),
            isInline: model.negotiation.isOn
        )
    }

    private func use() {
        Keyboard.close()
        guard model.subject != .draft else {
            if model.mayKeep() { onUse(model.terms) }
            return
        }
        Task { if await model.save() { onUse(model.terms) } }
    }
}
