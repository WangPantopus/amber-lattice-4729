//
//  HoldPermissionPage.swift
//  Pantopus
//
//  "Reserve one match for me", then "Allow a hold automatically?" (`docs/product/deal-agent/design-revision-2.html`, 07A and 07B, and
//  `13-spending-design.html`, 2 of 5). Asking first is what each page offers as easily as the yes. The exact words come last, right
//  before the proof, and no button is pinned over them.
//

import SwiftUI

struct HoldPermissionPage: View {
    @State private var model: HoldPermissionModel
    /// "Change hours", for what stands already.
    @State private var changing: HoursOfDeal?
    private let onBack: @MainActor () -> Void
    /// Allowed, as the server says it.
    private let onAllowed: @MainActor (HoldPermission) -> Void
    /// Taken back here, or with other hours: the search's page says so.
    private let onTakenBack: @MainActor (String) -> Void

    init(
        dealId: String,
        onBack: @escaping @MainActor () -> Void,
        onAllowed: @escaping @MainActor (HoldPermission) -> Void,
        onTakenBack: @escaping @MainActor (String) -> Void
    ) {
        _model = State(initialValue: HoldPermissionModel(dealId: dealId))
        self.onBack = onBack
        self.onAllowed = onAllowed
        self.onTakenBack = onTakenBack
    }

    private var title: String {
        switch model.step {
        case .reserve: "Handle everything"
        case .payment: "Card hold permission"
        case .hours: "When I may buy"
        case .words: "What you allow"
        }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: title) { goBack() }
            ScrollViewReader { proxy in
                ScrollView {
                    content
                        .wideColumnsMargins()
                        .padding(.top, Spacing.s1)
                        .padding(.bottom, Spacing.s8)
                        .id("hold.top")
                }
                .scrollDismissesKeyboard(.interactively)
                // Each step is read from its top.
                .onChange(of: model.step) { proxy.scrollTo("hold.top", anchor: .top) }
                .bringsRefusalIntoSight(model.refusedField == nil ? model.refusal : nil)
            }
        }
        .background(Theme.Color.appBg)
        .toolbar(.hidden, for: .navigationBar)
        .wideColumnsScreen()
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.read() }
        .onChange(of: model.stage) { _, stage in
            if stage == .gone { Task { await DealAgentFlags.shared.recheck() } }
        }
        .changesHoldHours($changing) { words, kind in
            if kind == .success { return onTakenBack(words) }
            Task {
                await model.read()
                model.say(words)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("hold.permission")
    }

    private func goBack() {
        guard model.busy == nil else { return }
        Keyboard.close()
        if !model.goBack() { onBack() }
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading: DealSkeleton(rows: 5)
        case let .unread(words): DealUnread(words: words) { await model.read() }.padding(.top, Spacing.s10)
        case .gone:
            EmptyState(icon: .sparkles, headline: DealWords.gone, subcopy: "")
                .padding(.top, Spacing.s16)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("hold.gone")
        case .ready:
            if let sheet = model.sheet {
                switch model.step {
                case .reserve:
                    HoldReserveStep(model: model, sheet: sheet, onAsk: onBack, onTakenBack: onTakenBack) {
                        changing = HoursOfDeal(id: model.dealId)
                    }
                case .payment: HoldPaymentStep(model: model, sheet: sheet)
                case .hours: hours(sheet.hold.hours)
                case .words:
                    if let words = model.words {
                        HoldWordsStep(
                            words: words,
                            isBusy: model.busy == .allowing,
                            refusal: model.refusal,
                            onYes: { Task { if let given = await model.allow() { onAllowed(given) } } },
                            onBack: { _ = model.goBack() }
                        )
                    }
                }
            }
        }
    }
}

private extension HoldPermissionPage {
    func hours(_ words: HoldHoursWords) -> some View {
        HoldHoursStep(words: words, opensWith: model.hours ?? words.hours, saysDefault: true) { draft in
            DealBottomBar(
                primary: DealAct(title: "Save hours", isEnabled: draft.isPossible(words), identifier: "hold.saveHours") {
                    model.hours = draft.value
                    _ = model.goBack()
                },
                quiet: DealAct(title: "Back", identifier: "hold.hours.back") { _ = model.goBack() },
                isInline: true
            )
        }
    }
}

/// Why it couldn't go on. It stands over the buttons, unless a row says it.
struct HoldRefusal: View {
    let words: String?

    var body: some View {
        if let words {
            DealCard(title: words, tone: .warning, identifier: "hold.refusal").id(RefusalInSight.place)
        }
    }
}

/// 07A: what it may agree on by itself. The card comes after it, apart.
private struct HoldReserveStep: View {
    @Bindable var model: HoldPermissionModel
    let sheet: HoldPermissionSheet
    let onAsk: @MainActor () -> Void
    let onTakenBack: @MainActor (String) -> Void
    let onHours: @MainActor () -> Void

    var body: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                DealHeading(text: sheet.reserve.title)
                DealRowGroup(rows: sheet.reserve.rows, identifier: "hold.reserve.rows")
            }
            .padding(.bottom, Spacing.s3)
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let given = sheet.given, !model.isChanging {
                    stands(given)
                } else if let blocked = sheet.blocked {
                    DealCard(title: blocked.line, tone: .warning, identifier: "hold.blocked")
                    DealBottomBar(primary: DealAct(title: "Back to your search", identifier: "hold.back") { onAsk() }, isInline: true)
                } else {
                    DealCard(
                        title: sheet.reserve.option.title ?? "",
                        line: sheet.reserve.option.line,
                        isChosen: model.reserves,
                        isChoice: true,
                        identifier: "hold.reserve"
                    ) { model.reserves.toggle() }
                    HoldNote(words: sheet.reserve.note)
                    DealNote(text: sheet.reserve.footer)
                    HoldRefusal(words: model.refusedField == nil ? model.refusal : nil)
                    DealBottomBar(
                        primary: DealAct(title: sheet.reserve.next, isEnabled: model.reserves, identifier: "hold.next") {
                            model.edited()
                            model.step = .payment
                        },
                        quiet: DealAct(
                            title: model.isChanging ? "Keep it as it is" : sheet.reserve.ask,
                            identifier: "hold.askFirst"
                        ) { onAsk() },
                        why: model.reserves ? nil : "Tap \u{201C}\(sheet.reserve.option.title ?? "")\u{201D} first.",
                        isNextStep: true,
                        isInline: true
                    )
                }
            }
            .placeColumn(.trailing, order: 1)
        }
    }

    /// Something is allowed already: what, with the way to take it back right under it. Nothing here looks like a yes that is missing.
    @ViewBuilder
    private func stands(_ given: HoldPermission) -> some View {
        HoldPermissionCard(dealId: model.dealId, permission: given, onHours: onHours) { words, kind in
            if kind == .success { onTakenBack(words) } else { model.say(words) }
        }
        if let text = given.text {
            DealOverline(text: "What you allowed")
            DealNote(text: text)
        }
        HoldRefusal(words: model.refusedField == nil ? model.refusal : nil)
        if sheet.blocked == nil {
            DealQuietButton(act: DealAct(title: "Allow something else instead", identifier: "hold.change") {
                model.edited()
                model.isChanging = true
            })
        }
    }
}

/// 07B: one hold, on one card, inside their amounts and hours.
private struct HoldPaymentStep: View {
    @Bindable var model: HoldPermissionModel
    let sheet: HoldPermissionSheet

    private var hold: HoldPermissionSheet.Hold {
        sheet.hold
    }

    var body: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                DealHeading(text: hold.title)
                rows
                if let hours = model.hours, [hours.week, hours.weekend].contains(.any), let any = hold.hours.any {
                    HoldAnyTimeNote(words: any)
                }
                if hold.blocked == nil, let none = hold.noCard { addCard(none) }
            }
            .padding(.bottom, Spacing.s3)
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let blocked = hold.blocked {
                    DealCard(title: blocked.line, tone: .warning, identifier: "hold.resting")
                } else {
                    DealCard(
                        title: hold.option.title ?? "",
                        line: hold.option.line,
                        isChosen: model.holds,
                        isChoice: true,
                        identifier: "hold.allowOne"
                    ) { model.holds.toggle() }
                }
                // The one about the hours stands beside their row already.
                ForEach(hold.notes.filter { $0.title != nil && !($0.key == "hours" && hold.hours.about != nil) }, id: \.self) {
                    HoldNote(words: $0)
                }
                if let line = model.card?.line { DealNote(text: line).accessibilityIdentifier("hold.card.line") }
                ForEach(hold.notes.filter { $0.title == nil }, id: \.self) { DealNote(text: $0.line) }
                if hold.blocked == nil, let line = model.monthLine { HoldMonthNote(line: line) }
                HoldRefusal(words: model.refusedField == nil ? model.refusal : nil)
                DealBottomBar(
                    primary: DealAct(
                        title: hold.allow,
                        isEnabled: NetworkMonitor.shared.isOnline && model.holds && model.waitsFor == nil,
                        isBusy: model.busy == .words,
                        identifier: "hold.toWords"
                    ) { read(withHold: true) },
                    quiet: DealAct(
                        title: hold.ask,
                        isEnabled: NetworkMonitor.shared.isOnline,
                        identifier: "hold.askBeforeHold"
                    ) { read(withHold: false) },
                    why: why,
                    isNextStep: NetworkMonitor.shared.isOnline,
                    isInline: true
                )
            }
            .placeColumn(.trailing, order: 1)
        }
        .onChange(of: [model.perPurchase, model.month, model.cardId ?? ""]) { model.edited() }
    }

    private var why: String? {
        if !NetworkMonitor.shared.isOnline { return DealWords.offline }
        // Said in place of the choice, right above.
        if hold.blocked != nil { return nil }
        return model.waitsFor ?? (model.holds ? nil : "Tap \u{201C}\(hold.option.title ?? "")\u{201D} first.")
    }

    private func read(withHold: Bool) {
        Keyboard.close()
        Task { await model.readWords(withHold: withHold) }
    }

    private var rows: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if !hold.cards.isEmpty {
                DealRow(
                    label: "Payment method",
                    value: model.card?.label ?? "Choose",
                    opens: true,
                    isOpen: model.isChoosingCard,
                    identifier: "hold.card"
                ) {
                    Keyboard.close()
                    withAnimation(.easeInOut(duration: 0.2)) { model.isChoosingCard.toggle() }
                }
                if model.isChoosingCard { cards }
                PlaceRowDivider()
            }
            DealAmountRow(
                label: "Per purchase",
                text: $model.perPurchase,
                problem: model.problem("per_purchase_cents"),
                identifier: "hold.perPurchase"
            )
            PlaceRowDivider()
            DealAmountRow(label: "Monthly cap", text: $model.month, problem: model.problem("month_cents"), identifier: "hold.month")
            PlaceRowDivider()
            DealRow(label: "Used this month", value: hold.used.text, note: model.leftThisMonth, identifier: "hold.used")
            PlaceRowDivider()
            DealRow(
                label: "Hours",
                value: HoldClock.words(model.hours ?? hold.hours.hours),
                problem: model.problem("hours"),
                opens: true,
                identifier: "hold.hours"
            ) {
                Keyboard.close()
                model.edited()
                model.step = .hours
            }
            // Read before they agree, not only behind the row.
            if let about = hold.hours.about { HoldRowWords(text: about).accessibilityIdentifier("hold.hours.about") }
        }
    }

    private var cards: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(hold.cards) { card in
                DealCard(
                    title: card.label,
                    line: card.can ? nil : card.why,
                    isChosen: card.id == model.cardId,
                    isOff: !card.can,
                    identifier: "hold.card.\(card.id)"
                ) {
                    model.cardId = card.id
                    withAnimation(.easeInOut(duration: 0.2)) { model.isChoosingCard = false }
                }
            }
        }
        .padding(.bottom, Spacing.s3)
    }

    private func addCard(_ words: String) -> some View {
        DealCard(title: words, tone: .warning, opens: true, identifier: "hold.addCard") {
            DeepLinkRouter.shared.handle(path: "pantopus://settings/payments")
        }
    }
}

/// The exact words, then the proof.
struct HoldWordsStep: View {
    let words: HoldPermissionWords
    let isBusy: Bool
    let refusal: String?
    let onYes: @MainActor () -> Void
    let onBack: @MainActor () -> Void

    var body: some View {
        WideColumns {
            Text(words.text.dotsStay)
                .scaledFont(16)
                .foregroundStyle(Theme.Color.appText)
                .lineSpacing(3)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .dealBox()
                .accessibilityIdentifier("hold.words")
                .padding(.bottom, Spacing.s3)
                .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let line = words.line { HoldMonthNote(line: line) }
                if let line = words.hoursLine {
                    DealCard(title: line, tone: .warning, identifier: "hold.hoursLine")
                }
                DealNote(text: "Next you confirm that it\u{2019}s you: with your face, your finger, or your password.")
                HoldRefusal(words: refusal)
                DealBottomBar(
                    primary: DealAct(
                        title: words.button,
                        isEnabled: NetworkMonitor.shared.isOnline,
                        isBusy: isBusy,
                        identifier: "hold.allow"
                    ) { onYes() },
                    quiet: DealAct(title: "Not now", identifier: "hold.notNow") { onBack() },
                    why: NetworkMonitor.shared.isOnline ? nil : DealWords.offline,
                    isInline: true
                )
            }
            .placeColumn(.trailing, order: 1)
        }
    }
}

/// "$120 of your $500 is left this month. I hold nothing by myself that would pass it, before January 1."
private struct HoldMonthNote: View {
    let line: String

    var body: some View {
        DealCard(title: line, tone: .warning, identifier: "hold.monthLine")
    }
}

/// Something to know before a tap.
struct HoldNote: View {
    let words: HoldPermissionSheet.Words

    var body: some View {
        DealCard(title: words.title ?? words.line, line: words.title == nil ? nil : words.line, tone: .info, identifier: "hold.note")
    }
}
