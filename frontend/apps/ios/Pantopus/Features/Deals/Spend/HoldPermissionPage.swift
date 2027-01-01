//
//  HoldPermissionPage.swift
//  Pantopus
//
//  "Reserve one match for me", then "Allow a hold automatically?" (`docs/product/deal-agent/design-revision-2.html`, 07A and 07B, and
//  `13-spending-design.html`, 2 of 5). Asking first is what each page offers as easily as the yes. The exact words come last, right
//  before the proof, and no button is pinned over them. A poster's, for booking one helper, is the same page with the server's words for it
//  (`21-hiring-hold-contract.md`, section 12): it opens on the second yes, since the first was the level.
//

import SwiftUI

struct HoldPermissionPage: View {
    @State private var model: HoldPermissionModel
    /// "Change hours", for what stands already.
    @State private var changing: HoursOfDeal?
    private let onBack: @MainActor () -> Void
    /// Allowed, in the words that say so.
    private let onAllowed: @MainActor (String) -> Void
    /// Taken back here, or with other hours: the search's page says so.
    private let onTakenBack: @MainActor (String) -> Void
    /// "Change instructions": the sheet they were given on.
    private let onChange: (@MainActor () -> Void)?
    /// The task, for what only it can change.
    private let gigId: String?
    @State private var editsTask = false

    init(
        dealId: String,
        gigId: String? = nil,
        onChange: (@MainActor () -> Void)? = nil,
        onBack: @escaping @MainActor () -> Void,
        onAllowed: @escaping @MainActor (String) -> Void,
        onTakenBack: @escaping @MainActor (String) -> Void
    ) {
        _model = State(initialValue: HoldPermissionModel(dealId: dealId))
        self.onChange = onChange
        self.gigId = gigId
        self.onBack = onBack
        self.onAllowed = onAllowed
        self.onTakenBack = onTakenBack
    }

    private var title: String {
        let labels = model.sheet?.labels
        let isTask = model.sheet?.isTask == true
        return switch model.step {
        case .reserve where isTask, .payment where isTask: labels?.page ?? "Booking permission"
        case .reserve: "Handle everything"
        case .payment: labels?.page ?? "Card hold permission"
        case .hours: labels?.hours ?? "When I may buy"
        case .words: labels?.words ?? "What you allow"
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
            saveHours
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
        .changesTask($editsTask, gigId: gigId) { await model.read() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("hold.permission")
    }

    private var changesTask: (@MainActor () -> Void)? {
        guard gigId != nil else { return nil }
        return { editsTask = true }
    }

    private func allow() {
        Task {
            guard let given = await model.allow() else { return }
            onAllowed(model.sheet?.labels?.allowed ?? given.title)
        }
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
                    HoldReserveStep(
                        model: model, sheet: sheet, onAsk: onBack, onChange: onChange, onTask: changesTask, onTakenBack: onTakenBack
                    ) {
                        changing = HoursOfDeal(id: model.dealId)
                    }
                case .payment: HoldPaymentStep(model: model, sheet: sheet, onAsk: onBack, onTakenBack: onTakenBack)
                case .hours: HoldHoursStep(words: sheet.hold.hours, draft: $model.draft, saysDefault: true)
                case .words:
                    if let words = model.words {
                        HoldWordsStep(
                            words: words,
                            isBusy: model.busy == .allowing,
                            refusal: model.refusal,
                            onYes: { allow() },
                            onBack: { _ = model.goBack() }
                        )
                    }
                }
            }
        }
    }
}

private extension HoldPermissionPage {
    /// Pinned under the hours alone: they count once they are saved, and nothing there has to be read first.
    @ViewBuilder var saveHours: some View {
        if model.stage == .ready, model.step == .hours, let words = model.sheet?.hold.hours {
            DealBottomBar(primary: DealAct(
                title: "Save hours",
                isEnabled: model.draft.isPossible(words),
                identifier: "hold.saveHours"
            ) { model.saveHours() })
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
    let onChange: (@MainActor () -> Void)?
    let onTask: (@MainActor () -> Void)?
    let onTakenBack: @MainActor (String) -> Void
    let onHours: @MainActor () -> Void

    var body: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let reserve = sheet.reserve {
                    DealHeading(text: reserve.title)
                    DealRowGroup(rows: reserve.rows, identifier: "hold.reserve.rows")
                } else {
                    DealHeading(text: sheet.hold.title)
                }
            }
            .padding(.bottom, Spacing.s3)
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let given = sheet.given, !model.isChanging {
                    stands(given)
                } else if let missing = sheet.blocked?.needsVerified {
                    NeedsVerifiedCard(blocked: missing, back: .deal(model.dealId)) { await model.read() }
                    DealBottomBar(quiet: DealAct(title: "Back", identifier: "hold.back") { onAsk() }, isInline: true)
                } else if let blocked = sheet.blocked {
                    DealCard(
                        title: blocked.line,
                        line: sheet.isTask && blocked.fix != nil ? "Until then I can\u{2019}t book by myself." : nil,
                        tone: .warning,
                        identifier: "hold.blocked"
                    )
                    back
                } else if let reserve = sheet.reserve {
                    DealCard(
                        title: reserve.option.title ?? "",
                        line: reserve.option.line,
                        isChosen: model.reserves,
                        isChoice: true,
                        identifier: "hold.reserve"
                    ) { model.reserves.toggle() }
                    HoldNote(words: reserve.note)
                    DealNote(text: reserve.footer)
                    HoldRefusal(words: model.refusedField == nil ? model.refusal : nil)
                    DealBottomBar(
                        primary: DealAct(title: reserve.next, isEnabled: model.reserves, identifier: "hold.next") {
                            model.edited()
                            model.step = .payment
                        },
                        quiet: DealAct(
                            title: model.isChanging ? "Keep it as it is" : reserve.ask,
                            identifier: "hold.askFirst"
                        ) { onAsk() },
                        why: model.reserves ? nil : "Tap \u{201C}\(reserve.option.title ?? "")\u{201D} first.",
                        isNextStep: true,
                        isInline: true
                    )
                }
            }
            .placeColumn(.trailing, order: 1)
        }
    }

    /// Nothing can be allowed now. For a task the way on is its instructions, where this page can open them.
    private var back: some View {
        let fix = sheet.blocked?.fix
        if fix == "instructions", let onChange {
            return DealBottomBar(
                primary: DealAct(title: sheet.labels?.change ?? "Change instructions", identifier: "hold.fix", run: onChange),
                isInline: true
            )
        }
        // The day, how long it takes, the place: they are the task's own, and its form opens over this.
        if fix == "task", let onTask {
            return DealBottomBar(primary: DealAct(title: "Change the task", identifier: "hold.fix", run: onTask), isInline: true)
        }
        return DealBottomBar(
            primary: DealAct(title: sheet.isTask ? "Back" : "Back to your search", identifier: "hold.back") { onAsk() }, isInline: true
        )
    }

    /// Something is allowed already: what, with the way to take it back right under it. Nothing here looks like a yes that is missing.
    @ViewBuilder
    private func stands(_ given: HoldPermission) -> some View {
        HoldPermissionCard(
            dealId: model.dealId, permission: given, isTask: sheet.isTask, takenBack: sheet.labels?.takenBack, onHours: onHours
        ) { words, kind in
            if kind == .success { onTakenBack(words) } else { model.say(words) }
        }
        if let text = given.text {
            DealOverline(text: "What you allowed")
            DealNote(text: text)
        }
        HoldRefusal(words: model.refusedField == nil ? model.refusal : nil)
        if sheet.blocked == nil {
            DealQuietButton(act: DealAct(title: "Allow something else instead", identifier: "hold.change") {
                model.startChange()
            })
        }
    }
}

/// 07B: one hold, on one card, inside their amounts and hours.
private struct HoldPaymentStep: View {
    @Bindable var model: HoldPermissionModel
    let sheet: HoldPermissionSheet
    /// "Ask me before I pay" of a task: nothing is sent, and it stays as it was. Where one stands already, that is taken back first.
    let onAsk: @MainActor () -> Void
    let onTakenBack: @MainActor (String) -> Void
    @State private var asksToTakeBack = false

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
                } else if let hours = model.hours, let night = HoldHoursDraft(hours).night(hold.hours) {
                    DealNote(text: night).accessibilityIdentifier("hold.hours.night")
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
                        isEnabled: sheet.isTask || NetworkMonitor.shared.isOnline,
                        identifier: "hold.askBeforeHold"
                    ) { askFirst() },
                    why: why,
                    isNextStep: NetworkMonitor.shared.isOnline,
                    isInline: true
                )
            }
            .placeColumn(.trailing, order: 1)
        }
        .onChange(of: [model.perPurchase, model.month, model.cardId ?? ""]) { model.edited() }
        .modifier(AsksToTakeBack(dealId: model.dealId, asked: $asksToTakeBack, confirm: sheet.given?.takeBack?.confirm) {
            onTakenBack(sheet.labels?.takenBack ?? HoldPermissionCard.taskTakenBack)
        } onFailed: { model.say($0) })
    }

    private func askFirst() {
        if !sheet.isTask { read(withHold: false) } else if sheet.given?.takeBack != nil { asksToTakeBack = true } else { onAsk() }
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
                label: sheet.labels?.perPurchase ?? "Per purchase",
                text: $model.perPurchase,
                problem: model.problem("per_purchase_cents"),
                identifier: "hold.perPurchase"
            )
            PlaceRowDivider()
            DealAmountRow(
                label: sheet.labels?.month ?? "Monthly cap",
                text: $model.month,
                problem: model.problem("month_cents"),
                identifier: "hold.month"
            )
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
                model.openHours()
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
