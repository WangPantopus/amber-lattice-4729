//
//  CrewDayHomeView.swift
//  Pantopus
//
//  One home for its crew, beside its day on a big screen and on its own on a phone. On the day one next step is large, and
//  what to do when it can't be done stands under it.
//

import SwiftUI

struct CrewDayHomeView: View {
    @State private var model: CrewDayHomeModel
    @State private var minutes = 20
    /// Opened to write to the household: the page goes to the conversation once it is read.
    @State private var showsMessages: Bool
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.besideList) private var besideList
    private let hidesMoney: Bool
    private let onBack: @MainActor () -> Void
    private let reports = CrewDayReports.shared
    private static let thread = "crewDay.home.thread"
    private static let top = "crewDay.home.top"
    /// Stop, where this page can't be read.
    @State private var isStopping = false

    init(
        homeId: String,
        opens: CrewDayHomeOpening? = nil,
        hidesMoney: Bool = false,
        onBack: @escaping @MainActor () -> Void
    ) {
        _model = State(initialValue: CrewDayHomeModel(homeId: homeId, opens: opens))
        _showsMessages = State(initialValue: opens == .messages)
        self.hidesMoney = hidesMoney
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: model.page?.home.label ?? "Home", onBack: onBack, action: nil, scalesType: true)
            if let page = model.page {
                ScrollViewReader { proxy in
                    CrewDayColumns(onRefresh: model.load) { sections(page) }
                        .onChange(of: showsMessages, initial: true) { _, shows in
                            guard shows else { return }
                            showsMessages = false
                            withAnimation { proxy.scrollTo(Self.thread, anchor: .top) }
                        }
                        // What the stop became stands at the top, wherever the page was.
                        .onChange(of: reports.stops.waits(model.homeId)) { _, waits in
                            if waits { withAnimation { proxy.scrollTo(Self.top, anchor: UnitPoint(x: 0.5, y: 0.05)) } }
                        }
                }
            } else {
                VStack(spacing: Spacing.s3) {
                    CrewDayKeptReports(homeId: model.homeId)
                    if reports.placesToStop().contains(where: { $0.homeId == model.homeId }) {
                        CrewDayProblemButton(title: "Stop work or report a problem") { isStopping = true }
                    }
                }
                .padding(Spacing.s4)
                CrewDayPhaseNote(phase: model.phase, gone: "This home isn't available") { await model.load() }
            }
        }
        .background(Theme.Color.appBg)
        .readsAgain { if model.sheet == nil { await model.load() } }
        .onAppear { model.workStart.show() }
        .onDisappear {
            model.workStart.leave()
            if model.sheet == nil { model.forgetPhotoReview() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { model.forgetPhotoReview() }
        }
        .onReceive(NotificationCenter.default.publisher(for: CrewDayAccessLoss.notification)) { note in
            if let refusal = note.object as? CrewDayAccessLoss { model.closeIfAffected(refusal) }
        }
        .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in model.clearPage() }
        .onChange(of: model.page == nil) { _, closed in if closed { isStopping = false } }
        .onChange(of: reports.asked) { _, _ in model.checkPhotoReader() }
        .onReceive(NotificationCenter.default.publisher(for: .crewDaysChanged)) { _ in Task { await model.load() } }
        .crewDayToast($model.toast)
        .crewDayStopping($isStopping, homeId: model.homeId)
        .sheet(item: $model.sheet) { sheet in
            if let page = model.page { over(sheet, page).calendarReview(model.calendarReview) }
        }
        // The server has the report: back to the day, which shows the next stop.
        .onChange(of: reports.sent.contains(model.homeId)) { _, isSent in
            guard isSent else { return }
            if let besideList { besideList.close() } else { onBack() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.home")
    }

    @ViewBuilder
    private func over(_ sheet: CrewDayHomeModel.Sheet, _ page: CrewDayHomePageDTO) -> some View {
        switch sheet {
        case let .answer(step): CrewDayCaseSheet(step: step, page: page, model: model)
        case let .extra(prices, suggestion): CrewDayExtraSheet(page: page, prices: prices, model: model, suggestion: suggestion)
        case .scope:
            if let package = page.home.package { CrewDayScopeSheet(home: page.home, package: package, model: model) }
        case let .step(step): CrewDayHomeSheet(step: step, page: page, model: model)
        case .stopReport: CrewDayStopReportSheet(page: page, model: model)
        case .damage: CrewDayDamageSheet(page: page, model: model)
        case let .takeOut(review): CrewDayPhotoOutSheet(review: review, page: page, model: model).id(review.id)
        case .finish:
            CrewDayFinishSheet(
                work: .init(page.home, dayId: page.day.id, asked: page.included),
                isLate: page.home.isAfterItsDay(in: page.day.timezone),
                onUnfinished: tellWhatIsLeft,
                onClose: model.close
            )
        case .problem:
            CrewDayProblemSheet(home: page.home, dayId: page.day.id, onClose: model.close) { picked in
                model.start(picked, on: page)
                showsMessages = picked == .messages
            }
        }
    }

    /// Unfinished work isn't reported: the home hears what is left, in the worker's words.
    private func tellWhatIsLeft() {
        tellTheHome()
        model.toast = ToastMessage(text: "Not reported. Tell the home here what's left.", kind: .neutral)
    }

    /// Something is left: the conversation, instead of a report.
    private func tellTheHome() {
        model.close()
        showsMessages = true
    }

    // MARK: The sections

    @ViewBuilder
    private func sections(_ page: CrewDayHomePageDTO) -> some View {
        let home = page.home
        header(home).id(Self.top).crewDaySection(.leading, 0)
        if let kept = reports.report(of: home.id) {
            CrewDayReportCard(report: kept) { model.sheet = .finish }.crewDaySection(.leading, 1)
        }
        stopped(page)
        packageCard(home)
        CrewDayHomeAsks(asks: page.asks, model: model).crewDaySection(.leading, 1)
        // Stopped on this phone and not sent yet: nothing here asks to go on.
        if !reports.stops.waits(home.id) {
            steps(home).crewDaySection(.leading, 1)
            extra(home)
            if isVisit(home), !others(home).isEmpty || home.offers("stop") { ifOff(home).crewDaySection(.leading, 2) }
        }
        CrewDayDamageNoted(damage: home.existingDamage).crewDaySection(.leading, 3)
        if home.note?.isEmpty == false || !page.requestPhotos.isEmpty {
            CrewDayPanel(title: "What they told you") {
                if let note = home.note, !note.isEmpty { CrewDayWords(text: note) }
                CrewDayPhotoGrid(photos: page.requestPhotos, label: "Photo from the household")
            }
            .crewDaySection(.leading, 3)
        }
        if let problem = home.problem { theCase(problem, page) }
        if !page.photos.isEmpty || home.proofNote != nil {
            CrewDayPanel(title: "Your report", identifier: "crewDay.home.report") {
                CrewDayPhotoGrid(photos: page.photos, label: "Photo of the finished work", leads: true, takeOut: takeOut(page))
                CrewDayShownProof(photos: page.photos, proof: home.proof, note: home.proofNote)
                if let summary = page.summary { CrewDayWords(text: summary) }
            }
            .crewDaySection(.leading, 5)
        }
        if ["reserved", "ready", "reported"].contains(home.state.group) || home.isStopped, !page.included.isEmpty {
            CrewDayPanel(title: "What they agreed", identifier: "crewDay.home.agreed") { CrewDayChecks(items: page.included) }
                .crewDaySection(.trailing, 6)
        }
        if let price = home.priceCents, !hidesMoney, home.seesMoney != false {
            // A home that left or was released earns nothing.
            self.price(home, price, net: home.state.group == "ended" ? nil : page.netCents).crewDaySection(.trailing, 7)
        }
        CrewDayPanel(title: "Messages with \(home.label)", identifier: Self.thread) {
            CrewDayThread(items: page.thread, side: .crew, other: "the household", canWrite: page.canMessage) { await model.send($0) }
        }
        .id(Self.thread)
        .crewDaySection(.trailing, 8)
    }

    /// What the household reported, the crew's answer and what happened so far.
    @ViewBuilder
    private func theCase(_ problem: CrewDayProblemDTO, _ page: CrewDayHomePageDTO) -> some View {
        let isOpen = problem.status == "open"
        // Without a word from the household it was one press, or a report that came late: what happened stands below.
        let note = problem.note ?? ""
        let saysSomething = !note.isEmpty || !page.problemPhotos.isEmpty
        let title = saysSomething ? "What they reported" : isOpen ? "This payment waits" : "How it ended"
        let steps = CrewDayCaseStep.offered(problem.can, isReported: page.summary != nil)
        if isOpen || saysSomething || !steps.isEmpty {
            CrewDayPanel(title: title, identifier: "crewDay.case.report") {
                if saysSomething {
                    Text(problem.kindLabel).scaledFont(14.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                }
                if !note.isEmpty { CrewDayWords(text: note) }
                CrewDayPhotoGrid(photos: page.problemPhotos, label: "Photo from the report")
                if let outcome = problem.outcomeText, !outcome.isEmpty { CrewDayWords(text: outcome) }
                // After a stop everybody waits for a price for the finished part, once it's said what that is.
                let isPart = page.home.stop != nil
                let priceLeads = page.home.stop?.report != nil && steps.contains(.lowerPrice)
                if priceLeads {
                    PrimaryButton(title: CrewDayCaseStep.lowerPrice.title(isPart: true)) { model.open(.lowerPrice) }
                        .accessibilityIdentifier("crewDay.case.lower_price")
                }
                ForEach(steps.filter { !(priceLeads && $0 == .lowerPrice) }, id: \.self) { step in
                    CrewDayIconButton(title: step.title(isPart: isPart), icon: step.icon) { model.open(step) }
                        .accessibilityIdentifier("crewDay.case.\(step.rawValue)")
                }
                if isOpen { CrewDayWords(text: "Only this home's payment waits. Pantopus support sees both sides.", isQuiet: true) }
            }
            .crewDaySection(.leading, 4)
        }
        offered(problem, page)
        CrewDayCaseHistory(problem: problem).crewDaySection(.leading, 4)
    }
}

extension CrewDayHomeView {
    @ViewBuilder private func packageCard(_ home: CrewDayHomeDTO) -> some View {
        if let package = home.package {
            CrewDayPackageCard(package: package, check: scopeCheck(home))
                .crewDaySection(.leading, 1)
        }
    }

    private func scopeCheck(_ home: CrewDayHomeDTO) -> (@MainActor () -> Void)? {
        guard !reports.stops.waits(home.id) else { return nil }
        return { model.open(CrewDayHomeModel.Sheet.scope) }
    }

    /// Extra work, where it stands: waiting for the home, found by a worker, or how the last one ended.
    @ViewBuilder
    private func extra(_ home: CrewDayHomeDTO) -> some View {
        if let waiting = home.extra ?? home.extraWaiting {
            CrewDayExtraWaiting(extra: waiting, onEnd: model.load).crewDaySection(.leading, 1)
        } else if let last = home.extraLast, home.state.group == "ready" {
            CrewDayExtraLast(last: last).crewDaySection(.leading, 1)
        }
        if let note = home.extraNote {
            CrewDayExtraNotePanel(note: note, onPrice: pricer(home)).crewDaySection(.leading, 1)
        }
    }

    /// Pricing the extra, for whoever may.
    private func pricer(_ home: CrewDayHomeDTO) -> (@MainActor () -> Void)? {
        guard home.actions.contains(where: { $0.key == "extra" }) else { return nil }
        return { model.openExtra(prices: true) }
    }

    private func header(_ home: CrewDayHomeDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChip(text: home.state.label, tone: home.state.tone)
            Text(home.shownName)
                .scaledFont(22, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .textSelection(.enabled)
                .accessibilityAddTraits(.isHeader)
            CrewDayWords(text: [home.details, home.visitText].compactMap { $0 }.joined(separator: ", "), isQuiet: true)
            if let moved = home.movedText, moved != home.state.label { CrewDayWords(text: moved) }
            // A stopped home's card says it all, and what to do first.
            let line = hidesMoney || home.seesMoney == false ? home.state.line?.forWorker : home.state.line
            if home.stop == nil, let line { CrewDayWords(text: line) }
            CrewDayDue(home: home)
            if let short = home.timeText { CrewDayQuietLine(icon: .alertCircle, text: short) }
            if home.address == nil, let opens = home.opensText {
                CrewDayQuietLine(icon: .mapPin, text: opens)
            } else if home.address == nil, ["reserved", "ready", "waiting"].contains(home.state.group), home.priceCents != nil {
                CrewDayQuietLine(icon: .mapPin, text: "The address opens to the people on the route at 5 PM the evening before.")
            }
            if home.addressShared == false, home.actions.contains(where: { $0.key == "quote" }) {
                CrewDayQuietLine(
                    icon: .eyeOff,
                    text: "They haven't shared their address. Price from what they told you, or ask them to share it."
                )
            }
            if let note = home.accessNote, !note.isEmpty {
                CrewDayAccessNote(text: note)
            } else if home.hasAccessNote {
                CrewDayQuietLine(
                    icon: .lock,
                    text: "Access instructions added. " + (home.accessOpensText.map { "\($0)." } ?? "They open with the address.")
                )
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: What can be done

    private func isVisit(_ home: CrewDayHomeDTO) -> Bool {
        home.actions.contains { CrewDayPageModel.steps.contains($0.key) }
    }

    private func known(_ home: CrewDayHomeDTO) -> [CrewDayActionDTO] {
        // A finished report has its own card, with its own buttons.
        let isFinished = [.waiting, .needsYou].contains(reports.report(of: home.id)?.stage)
        return home.steps.filter { model.perform($0.key) != nil && !(isFinished && $0.key == "done") }.map { action in
            var action = action
            // After an accident nothing asks for a form as if it were the next thing to do.
            if home.stop?.waits == true { action.style = "secondary" }
            return action
        }
    }

    /// Every step of a visit but the next one.
    private func others(_ home: CrewDayHomeDTO) -> [CrewDayActionDTO] {
        known(home).filter { $0.style != "primary" }
    }

    /// On the day the next step alone, with the way there and "Problem" under it; before it, everything there is to do.
    private func steps(_ home: CrewDayHomeDTO) -> some View {
        let isVisit = isVisit(home)
        let shown = known(home).filter { !isVisit || $0.style == "primary" }
        return VStack(spacing: Spacing.s3) {
            if model.sheet == nil {
                CrewDayStepProblem(text: model.problem, home: home, code: model.problemCode, next: model.problemNext) {
                    model.perform($0)?()
                }
            }
            CrewDayBeforePhoto(home: home)
            ForEach(shown) { action in
                if action.key == "on_the_way" {
                    CrewDayArrivalPicker(minutes: $minutes, agreed: home.agreedUntilText)
                    CrewDayActionButton(action: action, busy: model.busy) {
                        Task {
                            await model.run(
                                action.key,
                                CrewDayHomeModel.onTheWay(home: home.id, minutes: minutes),
                                done: "They know when to expect you."
                            )
                        }
                    }
                } else {
                    CrewDayActionButton(action: action, busy: model.busy) { model.perform(action.key)?() }
                }
            }
            if home.openAddress != nil || isVisit {
                CrewDayBeside(alignment: .center) {
                    if let address = home.openAddress {
                        MapsAsk { ask in
                            CrewDayIconButton(title: "Directions", icon: .navigation) { ask(.words(address.whole, byCar: true)) }
                                .accessibilityIdentifier("crewDay.home.directions")
                        }
                    }
                    if isVisit { CrewDayProblemButton(home: home) { model.sheet = .problem } }
                }
            }
        }
    }

    /// What to do when the next step can't be done, each in the server's words.
    private func ifOff(_ home: CrewDayHomeDTO) -> some View {
        CrewDayPanel(title: "If something's off", identifier: "crewDay.home.off") {
            // Without signal nobody can tap Start, and it is easily forgotten: finished work can be reported all the same.
            // A server that takes a report without a Start offers it by itself.
            if home.actions.contains(where: { $0.key == "start" }), !home.actions.contains(where: { $0.key == "done" }),
               reports.report(of: home.id) == nil {
                CrewDayIconButton(title: "We already did this one", icon: .check) { model.sheet = .finish }
                    .accessibilityIdentifier("crewDay.home.alreadyDone")
            }
            ForEach(others(home)) { action in
                let perform = { model.perform(action.key)?() ?? () }
                if let icon = CrewDayStepIcon.of[action.key] {
                    CrewDayIconButton(title: action.label, icon: icon, isBusy: model.busy == action.key, perform: perform)
                        .disabled(model.busy != nil)
                        .accessibilityIdentifier("crewDay.action.\(action.key)")
                } else {
                    CrewDayActionButton(action: action, busy: model.busy, perform: perform)
                }
            }
            // A server that takes a stop takes this too; it has no action of its own.
            if home.offers("stop") {
                CrewDayIconButton(title: "Damage that was already here", icon: .alertCircle) { model.open(.damage) }
                    .accessibilityIdentifier("crewDay.step.damage")
            }
        }
    }
}

private extension CrewDayHomeView {
    func price(_ home: CrewDayHomeDTO, _ cents: Int, net: Int?) -> some View {
        var rows: [CrewDayRows.Row] = []
        // Only what is back already: the server counts no refund that is still on its way.
        if ["paid", "refunded"].contains(home.status), let now = home.paysNowCents, now >= 0, now < cents {
            rows.append(.init(label: "Home pays", value: CrewDayMoney.text(cents), under: home.scope ?? home.details))
            rows.append(.init(label: "Went back to them", value: CrewDayMoney.text(now - cents)))
            if now > 0 { rows.append(.init(label: "They pay now", value: CrewDayMoney.text(now))) }
        } else {
            rows.append(.init(label: home.scope ?? home.details ?? "Total", value: CrewDayMoney.text(cents)))
        }
        if let net, home.feeNote == nil {
            let under = [home.fee?.text, home.fee?.taxInside == true ? "Sales tax is still inside." : nil].compactMap { $0 }
            rows += CrewDayRows.Row.collectedTax(home.fee?.taxWithheldCents ?? 0)
            rows.append(.init(
                label: "You keep",
                value: CrewDayMoney.text(net),
                isStrong: true,
                under: under.isEmpty ? nil : under.joined(separator: "\n")
            ))
        }
        return CrewDayPanel(title: "Price", identifier: "crewDay.home.price") {
            CrewDayRows(rows: rows)
            if let note = home.feeNote { CrewDayWords(text: "What you keep: \(note)") }
        }
    }

    /// The report's photos that the server says can be taken out, and the question that comes first.
    func takeOut(_ page: CrewDayHomePageDTO, ofReturn: Bool = false) -> CrewDayPhotoTakeOut? {
        guard let reader = model.photoReader, reader == reports.asked,
              let report = CrewDayPhotoReport(page, ofReturn: ofReturn, reader: reader) else { return nil }
        return CrewDayPhotoTakeOut(paths: Set(report.shown)) { photo in
            let needsPhoto = report.rules.only.contains(photo.path) || model.needsReplacement[report]?.contains(photo.path) == true
            let review = CrewDayPhotoReview(report: report, photo: photo, needsPhoto: needsPhoto)
            Task { await model.reviewPhoto(review) }
        }
    }

    /// What the crew offered and, once it went back, what it reports of that visit.
    @ViewBuilder
    func offered(_ problem: CrewDayProblemDTO, _ page: CrewDayHomePageDTO) -> some View {
        if let offer = problem.offer, offer.status != "replaced" {
            let out = takeOut(page, ofReturn: true)
            CrewDayCaseOffer(problem: problem, offer: offer, isHousehold: false, isPaid: false, takeOut: out)
                .crewDaySection(.leading, 4)
        }
    }

    /// Work that stopped here: on this phone still, or with the server, and what was done until then.
    @ViewBuilder
    func stopped(_ page: CrewDayHomePageDTO) -> some View {
        let home = page.home
        if CrewDayKeptStops.any(homeId: home.id, homes: [home]) {
            VStack(spacing: Spacing.s3) { CrewDayKeptStops(homeId: home.id, homes: [home]) }.crewDaySection(.leading, 1)
        }
        if let stop = home.stop {
            CrewDayStoppedWork(stop: stop, dayId: page.day.id) { EmptyView() }.crewDaySection(.leading, 1)
            if let report = stop.report { CrewDayStoppedReport(report: report).crewDaySection(.leading, 2) }
        }
    }
}

/// How to get in, as the household wrote it.
struct CrewDayAccessNote: View {
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.keyRound, size: 16, color: Theme.Color.info).padding(.top, 2).accessibilityHidden(true)
            CrewDayWords(text: text).textSelection(.enabled)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.infoBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Access instructions: \(text)")
        .accessibilityIdentifier("crewDay.home.access")
    }
}

private enum CrewDayStepIcon {
    static let of: [String: PantopusIcon] = [
        "cant_get_in": .lock, "extra": .pencil, "extra_note": .pencil, "new_time": .calendar, "on_the_way": .clock, "start": .hammer,
        "done": .check, "here": .mapPin, "skip": .skipForward
    ]
}
