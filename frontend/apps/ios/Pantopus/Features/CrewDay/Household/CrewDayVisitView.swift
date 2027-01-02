//
//  CrewDayVisitView.swift
//  Pantopus
//
//  One household's visit: the agreement as it stands, what happens next, whose move it is and by when, and the private
//  conversation. Once the work is reported it is the finished work to look at, and once paid it is the receipt. Everything
//  it says and offers is the server's; an action this app doesn't know is left out.
//

import SwiftUI

struct CrewDayVisitView: View {
    /// What the page is for now.
    private enum Stage {
        case visit, finished, receipt

        init(_ visit: CrewDayVisitDTO) {
            switch visit.status {
            case "done", "payment_failed": self = .finished
            case "paid", "refunded": self = .receipt
            default: self = .visit
            }
        }

        var title: String {
            switch self {
            case .visit: "Your visit"
            case .finished: "Finished work"
            case .receipt: "Receipt"
            }
        }
    }

    @State private var model: CrewDayVisitModel
    @State private var photos: CrewDayPhotoTray?
    @Environment(\.dynamicTypeSize) private var typeSize
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen
    private static let top = "crewDay.top"
    private static let thread = "crewDay.thread"

    init(visitId: String, reviews: Bool, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayVisitModel(id: visitId, reviews: reviews))
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        let docked = docked
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(
                title: model.visit.map(Self.title) ?? "Your visit",
                onBack: onBack,
                action: nil,
                scalesType: true
            )
            if let visit = model.visit {
                ScrollViewReader { proxy in
                    CrewDayColumns(onRefresh: model.load) { sections(visit, proxy: proxy) }
                        .onChange(of: model.stepped) { showTop(proxy) }
                        .onChange(of: model.moving.led) { withAnimation { proxy.scrollTo(CrewDayInstead.id, anchor: .top) } }
                        // The crew's report, or the payment, made it another page while it was open.
                        .onChange(of: Stage(visit)) { showTop(proxy) }
                }
                if !docked.isEmpty { dock(docked) }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "This visit isn't available") { await model.load() }
            }
        }
        .hidesTabBar(!docked.isEmpty)
        // While the bank is asked for a visit today, what became of it is looked at sooner.
        .readsAgain(every: .seconds(model.visit?.isAskingCard == true ? 6 : 20)) { await model.load() }
        .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in model.clearVisit() }
        .onChange(of: model.visit == nil) { _, closed in if closed { photos = nil } }
        .crewDayToast($model.toast)
        .sheet(item: $model.sheet) { sheet in
            if let visit = model.visit { CrewDayVisitSheet(sheet: sheet, visit: visit, model: model) }
        }
        .onChange(of: model.visit?.request != nil && Self.takesPhotos(model.visit), initial: true) { _, takes in
            guard takes, photos == nil, let visit = model.visit else { return }
            photos = CrewDayPhotoTray(place: .price(visitId: visit.id), most: 3, kept: visit.request?.photos ?? [])
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.visit")
        .opensCrewDayAsk()
    }

    /// Work that stopped is never called finished, also once there is a price for the part that was done.
    private static func title(_ visit: CrewDayVisitDTO) -> String {
        let stage = Stage(visit)
        return visit.stop != nil && stage == .finished ? "Work stopped" : stage.title
    }

    private func showTop(_ proxy: ScrollViewProxy) {
        withAnimation { proxy.scrollTo(Self.top, anchor: UnitPoint(x: 0.5, y: 0.05)) }
    }

    private static func takesPhotos(_ visit: CrewDayVisitDTO?) -> Bool {
        ["price_pending", "waitlisted"].contains(visit?.status ?? "")
    }

    // MARK: Paying or reporting, together at the foot

    /// Yes and no stay in reach together: Pay and "Something's wrong" while the work is looked at, and the two answers to
    /// extra work. At the accessibility text sizes they stand in the page, which they would half cover.
    private var docked: [CrewDayActionDTO] {
        guard let visit = model.visit, !typeSize.isAccessibilitySize else { return [] }
        for pair in [["looks_good", "report"], ["approve_extra", "decline_extra"]]
            where visit.actions.contains(where: { $0.key == pair[0] }) {
            // One that can't be pressed now leaves no empty bar behind.
            return visit.actions.filter { pair.contains($0.key) && model.step(for: $0.key) != nil }
        }
        return []
    }

    private func dock(_ actions: [CrewDayActionDTO]) -> some View {
        CrewDayDock {
            if model.sheet == nil { CrewDayProblemNote(text: model.problem) }
            CrewDayExtraCardButton(model: model)
            if model.unsure == nil, let pay = model.visit?.payBeside("looks_good"), actions.contains(where: { $0.key == "looks_good" }) {
                CrewDayPayWords(pay: pay)
            }
            // Beside each other on a big screen, which is wide and not tall: the photos keep the height.
            let layout = WideLayout.isBigScreen
                ? AnyLayout(HStackLayout(spacing: Spacing.s3)) : AnyLayout(VStackLayout(spacing: Spacing.s2))
            layout {
                ForEach(WideLayout.isBigScreen ? actions.reversed() : actions) { action in
                    if let perform = model.step(for: action.key) { docked(action, perform) }
                }
            }
        }
    }

    @ViewBuilder
    private func docked(_ action: CrewDayActionDTO, _ perform: @escaping @MainActor () -> Void) -> some View {
        if action.key == "report" {
            CrewDayIconButton(title: action.label, icon: .alertCircle, perform: perform)
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.action.report")
        } else {
            CrewDayActionButton(action: action, busy: model.busy, perform: perform)
        }
    }

    // MARK: The sections

    @ViewBuilder
    private func sections(_ visit: CrewDayVisitDTO, proxy: ScrollViewProxy) -> some View {
        switch Stage(visit) {
        case .visit: before(visit, proxy: proxy)
        case .finished: finished(visit, proxy: proxy)
        case .receipt: receipt(visit, proxy: proxy)
        }
        if let package = visit.package { CrewDayPackageCard(package: package).crewDaySection(.trailing, 4) }
        if visit.isGuest == false, let bank = visit.bank {
            CrewDayDebitPanel(model: model, visit: visit, bank: bank).crewDaySection(.leading, 2)
        }
    }

    @ViewBuilder
    private func before(_ visit: CrewDayVisitDTO, proxy: ScrollViewProxy) -> some View {
        let day = visit.day
        header(visit).id(Self.top).crewDaySection(.leading, 0)
        CrewDayUnsurePanel(model: model).crewDaySection(.leading, 0)
        // What waits for an answer comes first; what the household asked itself, after where the visit stands.
        asks(visit, waiting: true).crewDaySection(.leading, 0)
        // For apps that show no questions the server says the crew's as the visit's own state: once is enough.
        if visit.state.key != "late_asked" || !visit.asks.contains(where: { $0.isLive && $0.wantsAnswer }) {
            standing(visit).crewDaySection(.leading, 1)
        }
        asks(visit, waiting: false).crewDaySection(.leading, 1)
        if let extra = visit.extra {
            CrewDayExtraPanel(visit: visit, extra: extra, onEnd: model.load).crewDaySection(.leading, 2)
        } else if let last = visit.extraLast, visit.agreement != nil {
            CrewDayExtraLast(last: last).crewDaySection(.leading, 2)
        }
        if let problem = visit.problem { theCase(problem, visit: visit, order: 2) }
        CrewDayDamageNoted(damage: visit.existingDamage).crewDaySection(.leading, 2)
        // Work that was finished and costs nothing in the end: what the crew sent stays.
        if let work = visit.work { CrewDayWorkPanel(work: work, crew: crewName(visit)).crewDaySection(.leading, 2) }
        if hasSteps(visit) { steps(visit, proxy: proxy).crewDaySection(.leading, 3) }
        asked(visit)
        if !visit.steps.isEmpty, !visit.isAskingCard {
            CrewDayPanel(title: "Step by step", identifier: "crewDay.steps") { CrewDayStepList(steps: visit.steps) }
                .crewDaySection(.leading, 4)
        }
        if visit.quote != nil || visit.agreement != nil { price(visit).crewDaySection(.trailing, 5) }
        included(visit).crewDaySection(.leading, 6)
        if let crew = day.crew {
            CrewDayPanel { CrewDayCrewLine(crew: crew, onOpen: opener(of: crew)) }.crewDaySection(.trailing, 7)
        }
        messages(visit).crewDaySection(.trailing, 8)
        if visit.agreement != nil, !visit.whoSees.isEmpty, !visit.isAskingCard {
            CrewDayWhoSees(lines: visit.whoSees).crewDaySection(.trailing, 8)
        }
        if visit.calendar != nil || (day.canShare && day.card == nil) { keeping(visit).crewDaySection(.trailing, 9) }
        CrewDayOtherDays(visit: visit, model: model, isOff: false)
        CrewDayVisitAskLine(visit: visit).crewDaySection(.trailing, 10)
        if !Self.foot(visit).isEmpty { foot(visit).crewDaySection(.trailing, 10) }
    }

    private func asks(_ visit: CrewDayVisitDTO, waiting: Bool) -> some View {
        ForEach(visit.asks.filter { ($0.isLive && $0.wantsAnswer) == waiting }) { ask in
            if ask.isLive { CrewDayVisitAsk(ask: ask, model: model, photos: photos) } else { CrewDayAskEnded(ask: ask) }
        }
    }

    @ViewBuilder
    private func finished(_ visit: CrewDayVisitDTO, proxy: ScrollViewProxy) -> some View {
        VStack(spacing: Spacing.s4) {
            CrewDayUnsurePanel(model: model)
            // The server's card still asks for the very payment that nobody knows of.
            if model.unsure == nil || visit.status != "payment_failed" { state(visit) }
            if model.sheet == nil, saysProblemAtTop(visit) { CrewDayProblemNote(text: model.problem) }
        }
        .id(Self.top).crewDaySection(.leading, 0)
        if model.unsure == nil, let pay = visit.payBeside("pay") { CrewDayPayPanel(pay: pay, model: model).crewDaySection(.leading, 0) }
        if let another = anotherCardFirst(visit) {
            VStack(spacing: Spacing.s3) {
                if model.sheet == nil { CrewDayProblemNote(text: model.problem) }
                CrewDayActionButton(action: another, busy: model.busy) { model.open(.card) }
            }
            .crewDaySection(.leading, 0)
        }
        // What waits for an answer comes before what they have seen already.
        if let problem = visit.problem { theCase(problem, visit: visit, order: 1) }
        if let work = visit.work { CrewDayWorkPanel(work: work, crew: crewName(visit)).crewDaySection(.leading, 2) }
        CrewDayDamageNoted(damage: visit.existingDamage).crewDaySection(.leading, 2)
        if hasSteps(visit) { steps(visit, proxy: proxy).crewDaySection(.leading, 3) }
        CrewDayAgreedPanel(visit: visit).crewDaySection(.trailing, 4)
        CrewDayQuietLine(icon: .lock, text: "Only you, \(crewName(visit)) and Pantopus support see these photos.")
            .crewDaySection(.trailing, 5)
        messages(visit).crewDaySection(.trailing, 6)
        CrewDayVisitAskLine(visit: visit).crewDaySection(.trailing, 7)
        if !Self.foot(visit).isEmpty { foot(visit).crewDaySection(.trailing, 7) }
    }

    @ViewBuilder
    private func receipt(_ visit: CrewDayVisitDTO, proxy: ScrollViewProxy) -> some View {
        CrewDayPaidPanel(visit: visit) {
            // The first agreement's receipt and each extra's own.
            let receipts = visit.receipts.filter { $0.path != nil && !$0.invoiceId.isEmpty }
            if receipts.count > 1 {
                ForEach(receipts, id: \.invoiceId) { receipt in
                    CrewDayIconButton(title: "Receipt: \(receipt.label), \(CrewDayMoney.text(receipt.amountCents))", icon: .fileText) {
                        open(.invoice(id: receipt.invoiceId))
                    }
                    .accessibilityIdentifier("crewDay.receipt")
                }
            }
            ForEach(visit.actions.filter { $0.key == "receipt" && receipts.count <= 1 }) { action in
                if let perform = perform(action.key, visit: visit, proxy: proxy) {
                    CrewDayIconButton(title: action.label, icon: .fileText, perform: perform)
                        .accessibilityIdentifier("crewDay.action.receipt")
                }
            }
        }
        .id(Self.top)
        .crewDaySection(.leading, 0)
        if model.unsure?.needsCardStatus == true {
            CrewDayUnsurePanel(model: model).crewDaySection(.leading, 1)
        }
        CrewDayQuietLine(icon: .lock, text: "Private to you. Other people in your home can't see it.").crewDaySection(.leading, 1)
        if visit.problem != nil, !["paid", "refunded"].contains(visit.state.key) { state(visit).crewDaySection(.leading, 2) }
        if let problem = visit.problem { theCase(problem, visit: visit, order: 3) }
        if hasSteps(visit) { steps(visit, proxy: proxy).crewDaySection(.leading, 4) }
        if visit.status == "paid" {
            CrewDayHomeSave(visitId: visit.id).placeColumn(.leading, order: 5)
        }
        if visit.offersReminder { CrewDayRemind(visit: visit, model: model).crewDaySection(.leading, 5) }
        if let hear = visit.hearAgain { CrewDayHearAgain(hear: hear, model: model).crewDaySection(.leading, 5) }
        if let work = visit.work { CrewDayWorkPanel(work: work, crew: crewName(visit)).crewDaySection(.trailing, 6) }
        if let report = visit.actions.first(where: { $0.key == "report" }), let perform = model.step(for: report.key) {
            CrewDayPanel(title: "Something wrong?") {
                CrewDayWords(text: "Tell us and Pantopus support looks into this visit.")
                CrewDayIconButton(title: report.label, icon: .alertCircle, perform: perform)
                    .accessibilityIdentifier("crewDay.action.report")
            }
            .crewDaySection(.trailing, 7)
        }
        messages(visit).crewDaySection(.trailing, 8)
    }

    /// A report, what the crew offers about it, the household's answer and what happened so far.
    @ViewBuilder
    private func theCase(_ problem: CrewDayProblemDTO, visit: CrewDayVisitDTO, order: Int) -> some View {
        if let offer = problem.offer, offer.status != "replaced" {
            let isPaid = ["paid", "refunded"].contains(visit.status)
            CrewDayCaseOffer(problem: problem, offer: offer, isHousehold: true, isPaid: isPaid).crewDaySection(.leading, order)
        }
        if problem.can != nil { CrewDayCaseAnswer(problem: problem, model: model).crewDaySection(.leading, order) }
        // Without a word from the household only a charge that still waits is its doing: not a report that came late, where
        // paying is still open, and not a case that went on since or was opened again after the payment.
        // Nor where the crew stopped: nobody paused anything then.
        let isWaiting = visit.status == "done" && visit.stop == nil && !visit.actions.contains { $0.key == "looks_good" }
        let isPaused = isWaiting && problem.history.count < 2
        if problem.status != "open" || !problem.saysNothing || isPaused {
            CrewDayReportPanel(problem: problem).crewDaySection(.leading, order)
        }
        CrewDayCaseHistory(problem: problem).crewDaySection(.leading, order)
    }

    private func crewName(_ visit: CrewDayVisitDTO) -> String {
        visit.day.crew?.name ?? "the crew"
    }

    private func opener(of crew: CrewDayCrewDTO) -> (@MainActor () -> Void)? {
        guard let username = crew.username, !username.isEmpty else { return nil }
        return { open(.business(username: username)) }
    }

    private func header(_ visit: CrewDayVisitDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("\(visit.day.streetLabel), \(visit.day.city)")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Text(visit.day.title)
                .scaledFont(24, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            CrewDayWhen(text: visit.visit.text, isOff: visit.visit.off)
            CrewDayProblemNote(text: visit.needsPackageReview ? "Refresh or check your details to verify this package and price." : nil)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func standing(_ visit: CrewDayVisitDTO) -> some View {
        if let walk = visit.joining { CrewDayWalkUpCard(walk: walk, visit: visit) } else { state(visit) }
    }

    private func messages(_ visit: CrewDayVisitDTO) -> some View {
        let takesAccess = visit.actions.contains { $0.key == "access" }
        return CrewDayPanel(title: "Messages with \(crewName(visit))", identifier: Self.thread) {
            CrewDayThread(
                items: visit.thread,
                side: .household,
                other: crewName(visit),
                canWrite: visit.canMessage,
                hint: takesAccess ? "Keep gate codes out of messages. Save them with your access instructions." : nil
            ) { await model.send($0) }
        }
        .id(Self.thread)
    }
}

// MARK: - What the household can do

extension CrewDayVisitView {
    /// Once reserved, leaving and "Something's wrong" wait quietly at the end of the page, never among the main steps.
    private static func foot(_ visit: CrewDayVisitDTO) -> [CrewDayActionDTO] {
        guard visit.agreement != nil else { return [] }
        return ["report", "leave"].compactMap { key in visit.actions.first { $0.key == key && $0.style == "quiet" } }
    }

    private func foot(_ visit: CrewDayVisitDTO) -> some View {
        CrewDayBeside(spacing: Spacing.s3) {
            if visit.canAskDate != nil, !visit.isAskingCard {
                CrewDayQuietButton(title: "Ask for another day") { model.askForAnotherDay() }
                    .disabled(model.busy != nil)
                    .accessibilityIdentifier("crewDay.askDate")
            }
            ForEach(Self.foot(visit)) { action in
                if let perform = model.step(for: action.key) {
                    CrewDayQuietButton(title: action.label, isBusy: model.busy == action.key, perform: perform)
                        .disabled(model.busy != nil)
                        .accessibilityIdentifier("crewDay.action.\(action.key)")
                }
            }
        }
    }

    /// The actions that stand among the page's steps: the others are at its foot, or in a section of their own.
    private func offered(_ visit: CrewDayVisitDTO) -> [CrewDayActionDTO] {
        var elsewhere: [String] = (docked + Self.foot(visit)).map(\.key)
        if Stage(visit) == .receipt { elsewhere += ["receipt", "report"] }
        // A payment that waits has both its buttons in a panel of its own.
        if visit.payBeside("pay") != nil || visit.status == "payment_failed" { elsewhere.append("fix_card") }
        if model.unsure != nil { elsewhere += CrewDayUnsure.buttons }
        let shown = visit.stepsNow.filter { !elsewhere.contains($0.key) }
        // What leads stands first, wherever the server lists it.
        return shown.filter { $0.style == "primary" } + shown.filter { $0.style != "primary" }
    }

    /// With nothing to do or say the section goes, its gap with it.
    private func hasSteps(_ visit: CrewDayVisitDTO) -> Bool {
        !offered(visit).isEmpty || visit.day.card != nil || (model.problem != nil && saysProblemInSteps(visit))
    }

    /// What went wrong stands beside the button that was pressed: at the foot, with a waiting payment, or here.
    private func saysProblemInSteps(_ visit: CrewDayVisitDTO) -> Bool {
        docked.isEmpty && visit.payBeside("pay") == nil && anotherCardFirst(visit) == nil && !saysProblemAtTop(visit)
            && !visit.asks.contains { $0.id == model.failedAsk && $0.isLive }
    }

    /// Finished work whose payment is being looked at has no button to stand beside.
    private func saysProblemAtTop(_ visit: CrewDayVisitDTO) -> Bool {
        visit.status == "payment_failed" && (model.unsure != nil || (visit.payBeside("pay") == nil && anotherCardFirst(visit) == nil))
    }

    /// The card was refused: another one is the only thing left to do, so it stands right under those words.
    private func anotherCardFirst(_ visit: CrewDayVisitDTO) -> CrewDayActionDTO? {
        guard visit.status == "payment_failed", model.unsure == nil, visit.payBeside("pay") == nil, visit.mayChangeCard else { return nil }
        return visit.actions.first { $0.key == "fix_card" }
    }

    /// What the household can do now, the most useful first. While the day still needs homes, sharing it comes first.
    private func steps(_ visit: CrewDayVisitDTO, proxy: ScrollViewProxy) -> some View {
        VStack(spacing: Spacing.s3) {
            if model.sheet == nil, saysProblemInSteps(visit) {
                CrewDayProblemNote(text: model.problem, isNews: model.isNews)
                CrewDayExtraCardButton(model: model)
            }
            if visit.day.card != nil, visit.day.canShare {
                VStack(spacing: 6) {
                    CrewDayShareButton(offer: visit.day, isMain: true)
                    note("Only the public invitation is shared.").multilineTextAlignment(.center)
                }
            }
            ForEach(offered(visit)) { action in
                if let perform = perform(action.key, visit: visit, proxy: proxy) {
                    if action.key == "looks_good", let pay = visit.payBeside("looks_good") { CrewDayPayWords(pay: pay) }
                    CrewDayActionButton(action: action, busy: model.busy, mayBeMain: !visit.asksFirst, perform: perform)
                }
            }
        }
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func perform(_ key: String, visit: CrewDayVisitDTO, proxy: ScrollViewProxy) -> (@MainActor () -> Void)? {
        switch key {
        case "receipt":
            guard let receipt = visit.receipt, receipt.path != nil, !receipt.invoiceId.isEmpty else { return nil }
            return { open(.invoice(id: receipt.invoiceId)) }
        case "ask_another_day":
            return { withAnimation { proxy.scrollTo(Self.thread, anchor: .top) } }
        default:
            return model.step(for: key)
        }
    }
}

// MARK: - The parts of a visit to come

private extension CrewDayVisitView {
    /// Other days it may take, and what is asked while the price is worked out or waits for a yes.
    @ViewBuilder
    func asked(_ visit: CrewDayVisitDTO) -> some View {
        CrewDayOtherDays(visit: visit, model: model, isOff: true)
        if visit.canGoByItself { CrewDayVisitByItself(visit: visit).crewDaySection(.leading, 3) }
        if visit.quote != nil, let closed = visit.paidRoutes?.closedText {
            CrewDayPanel(identifier: "crewDay.paidRoutes") { CrewDayQuietLine(icon: .info, text: closed) }.crewDaySection(.leading, 3)
        }
        if visit.canShareAddress { CrewDaySharing(visit: visit, model: model).crewDaySection(.leading, 4) }
        // While one more is asked for, they stand with that question.
        if let photos, Self.takesPhotos(visit),
           !visit.asks.contains(where: { $0.offers("send_photo") }) {
            CrewDayPricePhotos(tray: photos, model: model).crewDaySection(.leading, 4)
        }
    }

    /// Before reserving, the price; after it, the agreement and its card.
    func price(_ visit: CrewDayVisitDTO) -> some View {
        CrewDayPanel(title: visit.agreement == nil ? "Your price" : "Your agreement", identifier: "crewDay.price") {
            CrewDayRows(rows: CrewDayPriceRows.rows(of: visit))
            if let credit = visit.credit { CrewDayCreditNotice(credit: credit) }
            if let scope = visit.quote?.scope ?? visit.agreement?.scope, !scope.isEmpty { CrewDayWords(text: scope) }
        }
    }

    func included(_ visit: CrewDayVisitDTO) -> some View {
        CrewDayPanel(title: "What's included") {
            CrewDayChecks(items: visit.day.included)
            if !visit.day.excluded.isEmpty { CrewDayLabelled(label: "Extra:", text: visit.day.excluded.joined(separator: ". ") + ".") }
            if let prep = visit.day.prepNote, !prep.isEmpty { CrewDayLabelled(label: "Before the visit:", text: prep) }
            if let rain = visit.day.rainDate { CrewDayLabelled(label: "Rain date:", text: rain.text) }
        }
    }

    /// The calendar and the invitation.
    func keeping(_ visit: CrewDayVisitDTO) -> some View {
        let shares = visit.day.canShare && visit.day.card == nil
        return VStack(spacing: Spacing.s2) {
            CrewDayBeside(alignment: .center) {
                if visit.calendar != nil {
                    CrewDayIconButton(title: "Calendar", icon: .calendarPlus) { model.open(.calendar) }
                        .accessibilityLabel("Add to calendar")
                        .accessibilityIdentifier("crewDay.calendar")
                }
                if shares { CrewDayShareButton(offer: visit.day, title: "Share invitation") }
            }
            if shares { note("Sharing shows the public offer, never your visit.").multilineTextAlignment(.center) }
        }
    }
}
