//
//  VisitRequestView.swift
//  Pantopus
//
//  A private request for one more visit, at every step, for the two people it is between: the poster's "Your request" and the
//  helper's "Request from Pat". Nothing here ever becomes a public task by itself.
//

import SwiftUI

struct VisitRequestView: View {
    /// What opens over the request.
    private enum Over: Hashable {
        case task(String)
        case askAgain(String)
        case request(String)
    }

    @State private var model: VisitRequestModel
    @State private var isSplit = false
    @State private var isDeclining = false
    @State private var isChanging = false
    @State private var takesBack = false
    @State private var isChoosingCard = false
    @State private var over: Over?
    @State private var post: PublicTaskStart?
    @Environment(\.scenePhase) private var scenePhase
    private let onBack: @MainActor () -> Void

    init(id: String, onBack: @escaping @MainActor () -> Void) {
        _model = State(initialValue: VisitRequestModel(id: id))
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: model.request?.pageTitle ?? "Request", onBack: onBack)
            ScrollView {
                content
                    .wideColumnsMargins()
                    .padding(.top, Spacing.s1)
                    .padding(.bottom, Spacing.s8)
            }
            .refreshable { await model.read() }
            .bringsRefusalIntoSight(model.refusal)
            if let request = model.request, !isSplit { buttons(request, isInline: false) }
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .task { await model.read() }
        .task(id: model.request?.answerBy) { await model.readWhenTimeIsUp() }
        .task(id: model.request?.state) { await model.readWhileHolding() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.read() } } }
        .onChange(of: model.wentOn) { isChoosingCard = false }
        .onChange(of: over) { before, now in if before != nil, now == nil { Task { await model.read() } } }
        .sheet(isPresented: $isDeclining) { VisitDeclineSheet(model: model) { isDeclining = false } }
        .sheet(isPresented: $isChanging) {
            if let request = model.request { VisitChangeSheet(model: model, request: request) { isChanging = false } }
        }
        .sheet(isPresented: $isChoosingCard) { if let request = model.request { cardSheet(request) } }
        .alert(model.request?.takeBackTitle ?? "", isPresented: $takesBack) {
            Button("Take it back", role: .destructive) { Task { _ = await model.send(.takeBack) } }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text(model.request?.takeBackLine ?? "")
        }
        .navigationDestination(item: $over) { page in
            opened(page)
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage(page)
        }
        .opensPublicTask($post)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("visitRequest")
    }

    @ViewBuilder
    private func opened(_ page: Over) -> some View {
        switch page {
        case let .task(id):
            GigDetailView(
                viewModel: GigDetailViewModel(gigId: id),
                onBack: { over = nil },
                onOpenChat: { chat in
                    if case let .room(room) = chat.mode { DeepLinkRouter.shared.handle(path: "pantopus://chat/\(room)") }
                },
                onOpenProfile: { DeepLinkRouter.shared.handle(path: "pantopus://user/\($0)") }
            )
        case let .askAgain(gigId):
            BookAgainView(gigId: gigId, onBack: { over = nil }, onSent: { over = .request($0) })
        case let .request(id):
            VisitRequestView(id: id) { over = nil }.id(id)
        }
    }

    // MARK: What it says

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading:
            DealSkeleton(rows: 5)
        case let .unread(words):
            DealUnread(words: words) { await model.read() }.padding(.top, Spacing.s16)
        case .gone:
            EmptyState(icon: .calendar, headline: VisitWords.gone, subcopy: "")
                .padding(.top, Spacing.s16)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("visitRequest.gone")
        case .ready:
            if let request = model.request {
                WideColumns {
                    visit(request).placeColumn(.leading, order: 0)
                    if hasMore(request) { beside(request).placeColumn(.trailing, order: 1) }
                }
            }
        }
    }

    private func visit(_ request: VisitRequest) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            let standing = request.standing
            DealCard(title: standing.title, line: standing.line, tone: standing.tone, identifier: "visitRequest.standing")
            if model.isStale {
                DealNote(text: "We couldn\u{2019}t check for news. Pull down to try again.").accessibilityIdentifier("visitRequest.stale")
            }
            if let other = request.other {
                VisitPersonRow(person: other, earlier: request.source.map(VisitWords.earlier))
            }
            DealHeading(text: request.title)
            if let words = request.description, !words.isEmpty { DealNote(text: words) }
            if request.showsWork { VisitItems(items: request.items) {} }
            // The server's own words, and they end once it is held.
            if request.state == "booked", let line = request.notHeld?.line {
                DealCard(title: line, tone: .info, identifier: "visitRequest.notHeld")
            }
            if let change = request.change, !request.isAgreed {
                VisitTimeRows(title: "What was asked for", time: request.askedTime)
                VisitTimeRows(
                    title: request.isHelpers ? "Your suggestion" : "\(request.otherName) can do",
                    time: VisitTime(change.terms, zone: request.timeZone),
                    showsPlace: true
                )
            } else {
                VisitTimeRows(
                    title: nil,
                    time: request.agreedTime,
                    showsPlace: true
                )
            }
            VisitMoneyRows(request: request, card: model.card, onCard: cardOpens(request))
            if let fits = VisitWords.fits(request.yourTime) {
                DealCard(
                    title: fits,
                    tone: request.yourTime == "free" ? .good : .warning,
                    identifier: "visitRequest.yourTime"
                )
            }
            VisitIncludes(rows: request.includes ?? [])
            if request.showsWork { VisitAnswers(answers: request.answers) }
        }
        .padding(.bottom, Spacing.s3)
    }

    /// Words of the two, what follows, or a button: without any of them one column is enough.
    private func hasMore(_ request: VisitRequest) -> Bool {
        let words = [request.note, request.change?.note, request.answer?.note, model.refusal].compactMap(\.self)
        // A step this version doesn't know has no way on here.
        guard request.isKnown else { return !words.isEmpty }
        return !words.isEmpty || !request.can.isEmpty || request.canAskAgain || request.taskId != nil
            || (request.state == "no_answer" && request.source != nil)
    }

    private func beside(_ request: VisitRequest) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            said(request.note, by: request.isHelpers ? "\(request.otherName) wrote" : "You wrote")
            said(request.change?.note, by: request.isHelpers ? "You wrote with your change" : "\(request.otherName) wrote")
            said(request.answer?.note, by: request.isHelpers ? "You wrote" : "\(request.otherName) wrote")
            if let words = model.refusal {
                DealCard(title: words, tone: .warning, identifier: "visitRequest.refusal").id(RefusalInSight.place)
            }
            if !request.isHelpers, request.state == "asked" {
                DealNote(text: "Nothing is booked until \(request.otherName) says yes. If \(request.otherName) can\u{2019}t, "
                    + "we ask you what\u{2019}s next. It never becomes a public task by itself.")
            }
            if request.isKnown, request.canAskAgain { next(request) }
            if request.isHelpers, request.state == "no_answer", request.endedBy == "helper", let source = request.source {
                DealCard(
                    title: "Still free then?",
                    line: "You can write to \(request.otherName) from your earlier job.",
                    opens: true,
                    identifier: "visitRequest.earlier"
                ) { over = .task(source.id) }
            }
            VisitButtonsInColumn(isSplit: $isSplit) { buttons(request, isInline: true) }
        }
        .padding(.bottom, Spacing.s3)
    }

    @ViewBuilder
    private func said(_ words: String?, by title: String) -> some View {
        if let words, !words.isEmpty { DealCard(title: title, line: words, identifier: "visitRequest.note") }
    }

    /// Nobody is booked, and the poster decides what follows.
    @ViewBuilder
    private func next(_ request: VisitRequest) -> some View {
        DealOverline(text: "What next?")
        if let source = request.source {
            DealCard(
                title: "Ask \(request.otherName) for another date",
                line: "Still private",
                opens: true,
                identifier: "visitRequest.askAgain"
            ) { over = .askAgain(source.id) }
        }
        DealCard(
            title: "Look for someone else",
            line: "You review a new public task first",
            opens: true,
            identifier: "visitRequest.post"
        ) {
            post = PublicTaskStart(
                title: request.title,
                words: request.description,
                category: request.category,
                includes: request.includes,
                minutes: request.asked.minutes,
                start: DealTimes.date(request.asked.start)
            )
        }
        DealCard(title: "Leave it for now", line: "Nothing is charged", opens: true, identifier: "visitRequest.leave", action: onBack)
    }
}

// MARK: Its buttons

private extension VisitRequestView {
    @ViewBuilder
    func buttons(_ request: VisitRequest, isInline: Bool) -> some View {
        if request.isKnown, let taskId = request.taskId {
            DealBottomBar(
                primary: DealAct(title: "Open the visit", identifier: "visitRequest.open") { over = .task(taskId) },
                isInline: isInline
            )
        } else if model.can(.pay) {
            let back = model.can(.takeBack) ? takeBack(request) : nil
            DealBottomBar(
                primary: request.needsAnotherCard ? otherCard("visitRequest.card") : pay(request),
                quiet: request.needsAnotherCard ? back : otherCard("visitRequest.otherCard"),
                last: request.needsAnotherCard ? nil : back,
                why: takesSeconds(request),
                isNextStep: true,
                isInline: isInline
            )
        } else if model.can(.yes) {
            DealBottomBar(
                primary: wantsCard(request) ? otherCard("visitRequest.card") : yes(request),
                quiet: second,
                last: model.can(.suggest) ? no(request) : nil,
                why: takesSeconds(request),
                isNextStep: true,
                isInline: isInline
            )
        } else if model.can(.takeBack) {
            DealBottomBar(quiet: takeBack(request), isInline: isInline)
        }
    }

    /// The bank may be asked before the answer is there.
    func takesSeconds(_ request: VisitRequest) -> String? {
        guard let busy = model.busy, [.yes, .pay].contains(busy), request.agreedTime.terms.price > 0 else { return nil }
        return VisitMoneyWords.takesSeconds
    }

    func takeBack(_ request: VisitRequest) -> DealAct {
        DealAct(
            title: request.isHelpers ? "Take it back" : "Take back this request",
            isEnabled: model.busy == nil,
            isBusy: model.busy == .takeBack,
            isDestructive: true,
            identifier: "visitRequest.takeBack"
        ) { takesBack = true }
    }

    func yes(_ request: VisitRequest) -> DealAct {
        DealAct(
            title: request.isHelpers ? "Accept" : request.yesToChange,
            isEnabled: model.busy == nil && NetworkMonitor.shared.isOnline,
            isBusy: model.busy == .yes,
            identifier: "visitRequest.yes"
        ) {
            let card = request.isHelpers || request.agreedTime.terms.price <= 0 ? nil : model.card?.id
            answer(.yes, card: card)
        }
    }

    // MARK: Its card

    /// The same card once more, where the bank may say yes this time.
    func pay(_ request: VisitRequest) -> DealAct {
        DealAct(
            title: holdWords(request, card: request.card),
            isEnabled: model.busy == nil && NetworkMonitor.shared.isOnline,
            isBusy: model.busy == .pay,
            identifier: "visitRequest.pay"
        ) { answer(.pay, card: request.card?.id) }
    }

    func holdWords(_ request: VisitRequest, card: VisitCard?) -> String {
        VisitMoneyWords.book(request.otherName, request.agreedTime.terms, on: card)
    }

    /// An answer that didn't go because of the card leads to the choice of another one, with the reason.
    func answer(_ answer: VisitRequestModel.Answer, card: String?) {
        Task {
            let went = await model.send(answer, card: card)
            if !went, model.wantsCard { isChoosingCard = true }
        }
    }

    func otherCard(_ identifier: String) -> DealAct {
        DealAct(
            title: model.card == nil ? "Choose a card" : "Choose another card",
            isEnabled: model.busy == nil,
            identifier: identifier
        ) { chooseCard() }
    }

    func chooseCard() {
        model.forgetRefusal()
        isChoosingCard = true
    }

    /// The poster's yes to a price needs a card that is good until the visit is over.
    func wantsCard(_ request: VisitRequest) -> Bool {
        guard !request.isHelpers, request.agreedTime.terms.price > 0 else { return false }
        guard let card = model.card else { return true }
        return card.expired == true || !VisitMoneyWords.lasts(card, for: request.agreedTime.terms)
    }

    /// The card can be another one with the poster's next yes alone.
    func cardOpens(_ request: VisitRequest) -> (() -> Void)? {
        guard !request.isHelpers, model.can(.yes) || model.can(.pay), model.busy == nil else { return nil }
        return { chooseCard() }
    }

    /// Before a yes the card is only chosen; once both said yes, the money is asked for with it.
    func cardSheet(_ request: VisitRequest) -> some View {
        let pays = request.state == "unpaid"
        return VisitCardSheet(
            title: cardProblem(request),
            refusal: model.refusal,
            without: cantBeUsed(request) ? request.card?.id : nil,
            chosen: model.card?.id,
            known: [request.card].compactMap(\.self),
            button: { pays ? holdWords(request, card: $0) : "Use this card" },
            held: pays ? { VisitMoneyWords.held(request.agreedTime.terms, on: $0, .now) } : nil,
            isBusy: model.busy == .pay,
            isOpen: model.can(.pay) || model.can(.yes),
            onUse: { card in
                // It closes because the request went on: its button may say something else by now.
                guard isChoosingCard else { return }
                guard pays else {
                    model.choose(card)
                    isChoosingCard = false
                    return
                }
                Task { if await model.send(.pay, card: card.id) { isChoosingCard = false } }
            },
            onClose: { isChoosingCard = false }
        )
    }

    /// The card it is held on can't be, for this visit: it isn't offered again.
    func cantBeUsed(_ request: VisitRequest) -> Bool {
        request.agreedTime.terms.price > 0 && request.needsAnotherCard
    }

    func cardProblem(_ request: VisitRequest) -> String? {
        if let line = request.unpaid?.line { return line }
        guard wantsCard(request), let card = model.card else { return nil }
        return card.expired == true ? "\(card.name) has expired" : VisitMoneyWords.endsFirst
    }

    /// The helper's change where they still have one, else the no.
    var second: DealAct? {
        guard model.can(.suggest) else { return model.request.map(no) }
        return DealAct(title: "Suggest a change", isEnabled: model.busy == nil, identifier: "visitRequest.suggest") {
            model.forgetRefusal()
            isChanging = true
        }
    }

    func no(_ request: VisitRequest) -> DealAct {
        DealAct(
            title: request.isHelpers ? "Can\u{2019}t make it" : "No, thanks",
            isEnabled: model.busy == nil,
            isBusy: model.busy == .no,
            identifier: "visitRequest.no"
        ) {
            model.forgetRefusal()
            if request.isHelpers { isDeclining = true } else { Task { _ = await model.send(.no) } }
        }
    }
}

/// When, how long, for how much, and where: as asked, suggested or agreed.
struct VisitTimeRows: View {
    let title: String?
    let time: VisitTime
    var showsPlace = false

    var body: some View {
        if let title { DealOverline(text: title) }
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            DealRow(
                label: "When",
                value: time.when,
                note: DealTimes.note(zone: time.zone.identifier, place: "the visit"),
                identifier: "visit.when"
            )
            if let length = time.length {
                PlaceRowDivider()
                DealRow(label: "Length", value: length, identifier: "visit.length")
            }
            PlaceRowDivider()
            DealRow(label: "Price", value: time.price, identifier: "visit.price")
            if showsPlace {
                PlaceRowDivider()
                DealRow(label: "Where", value: VisitWords.samePlace, identifier: "visit.where")
            }
        }
    }
}
