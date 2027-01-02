//
//  BookAgainView.swift
//  Pantopus
//
//  "Book Sam again": one new visit, asked of a helper a person already had. Only that helper sees it, and nothing is booked
//  before they say yes.
//

import SwiftUI

struct BookAgainView: View {
    @State private var model: BookAgainModel
    @State private var opensTime = false
    @State private var isSplit = false
    @State private var asksToLeave = false
    @State private var isChoosingCard = false
    @State private var asksToPost = false
    @State private var post: PublicTaskStart?
    @Environment(\.scenePhase) private var scenePhase
    private let onBack: @MainActor () -> Void
    /// The request it became, or the one that waited already.
    private let onSent: @MainActor (String) -> Void

    init(gigId: String, onBack: @escaping @MainActor () -> Void, onSent: @escaping @MainActor (String) -> Void) {
        _model = State(initialValue: BookAgainModel(gigId: gigId))
        self.onBack = onBack
        self.onSent = onSent
    }

    private var canFill: Bool {
        model.stage == .ready && model.page?.canAsk == true
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            DealTopBar(title: model.page?.helper.map { "Book \($0.name) again" } ?? "Book again", onBack: leave)
            ScrollView {
                content
                    .wideColumnsMargins()
                    .padding(.top, Spacing.s1)
                    .padding(.bottom, Spacing.s8)
            }
            .scrollDismissesKeyboard(.interactively)
            .bringsRefusalIntoSight(model.refusal)
            if canFill, !isSplit { send(isInline: false) }
        }
        .background(Theme.Color.appBg)
        .wideColumnsScreen()
        .task { await read() }
        .task(id: model.price) { await model.readSums() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await read() } } }
        .sheet(isPresented: $isChoosingCard) { cardSheet }
        .alert("Leave without sending?", isPresented: $asksToLeave) {
            Button("Leave", role: .destructive, action: onBack)
            Button("Keep writing", role: .cancel) {}
        } message: {
            Text("What you wrote here is not kept.")
        }
        .alert("Post a new task instead?", isPresented: $asksToPost) {
            Button("Go on") { post = model.publicTask }
            Button("Stay here", role: .cancel) {}
        } message: {
            Text("Your title, description and time go along. The price and your note to \(model.name) don\u{2019}t.")
        }
        .opensPublicTask($post)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bookAgain")
    }

    private func read() async {
        await model.read()
        // One waits already: that is the page to be on.
        if let waiting = model.page?.requestId, model.stage == .ready, !model.isSending { onSent(waiting) }
    }

    private func leave() {
        if model.isTouched, canFill { asksToLeave = true } else { onBack() }
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading:
            DealSkeleton(rows: 5)
        case let .unread(words):
            DealUnread(words: words) { await read() }.padding(.top, Spacing.s16)
        case .gone:
            EmptyState(icon: .calendar, headline: VisitWords.gone, subcopy: "")
                .padding(.top, Spacing.s16)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("bookAgain.gone")
        case .ready:
            if let page = model.page {
                if page.canAsk { form(page) } else if page.requestId == nil { refused(page) } else { DealSkeleton(rows: 5) }
            }
        }
    }

    // MARK: The form

    private func form(_ page: BookAgainPage) -> some View {
        WideColumns {
            visit(page).placeColumn(.leading, order: 0)
            closing(page).placeColumn(.trailing, order: 1)
        }
    }

    private func visit(_ page: BookAgainPage) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let helper = page.helper { VisitPersonRow(person: helper, earlier: VisitWords.earlier(page.source)) }
            if let line = page.paid.line {
                DealCard(
                    title: line,
                    line: page.paid.allowed ? nil : "You can ask for a visit that is free.",
                    tone: .info,
                    identifier: page.paid.allowed ? "bookAgain.money" : "bookAgain.free"
                )
            }
            if model.needsCard {
                DealCard(
                    title: "Add a card",
                    line: model.expiredCard.map { "\($0.name) has expired" },
                    opens: true,
                    identifier: "bookAgain.addCard"
                ) { chooseCard() }
            }
            DealOverline(text: "The work")
            TextField("", text: $model.title, prompt: Text("What needs doing"), axis: .vertical)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .typesInFieldOnTap()
                .dealBox()
                .accessibilityLabel("What needs doing")
                .accessibilityIdentifier("bookAgain.title")
            TextField("", text: $model.words, prompt: Text("Describe the work"), axis: .vertical)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(2...10)
                .typesInFieldOnTap()
                .dealBox()
                .accessibilityLabel("Describe the work")
                .accessibilityIdentifier("bookAgain.words")
            VisitItems(items: page.startFrom.items) { goesAlong }
            VisitIncludes(rows: page.startFrom.includes ?? [])
            VisitAnswers(answers: page.startFrom.answers)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                time(page)
                if !model.canHavePrice {
                    PlaceRowDivider()
                    DealRow(label: "Price", value: VisitWords.price(0), identifier: "bookAgain.price")
                }
                PlaceRowDivider()
                DealRow(label: "Where", value: VisitWords.samePlace, identifier: "bookAgain.where")
            }
            if model.canHavePrice { money }
        }
        .padding(.bottom, Spacing.s3)
    }

    /// The list can't be changed here: a new task starts without it, and with the rest of what was written.
    @ViewBuilder private var goesAlong: some View {
        let canPost = LaunchFeatures.openGigs
        DealNote(text: "This list goes along as it was last time."
            + (canPost ? " If it doesn\u{2019}t fit, post a new task instead." : ""))
        if canPost {
            let act = DealAct(title: "Post a new task", identifier: "bookAgain.postNew") {
                Keyboard.close()
                if model.hasPriceOrNote { asksToPost = true } else { post = model.publicTask }
            }
            DealQuietButton(act: act, rests: model.isSending, leads: true)
        }
    }

    private func time(_ page: BookAgainPage) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            DealRow(
                label: "When",
                value: model.start.map {
                    VisitTime(VisitTerms(start: DealTimes.iso($0), minutes: model.minutes, price: 0), zone: page.timeZone).when
                } ?? "Choose a day and time",
                opens: true,
                isOpen: opensTime,
                identifier: "bookAgain.when"
            ) {
                Keyboard.close()
                model.proposeStart()
                withAnimation(.easeInOut(duration: 0.2)) { opensTime.toggle() }
            }
            if opensTime, let start = model.start {
                VisitTimeFields(
                    start: Binding(get: { start }, set: { model.start = $0 }),
                    minutes: $model.minutes,
                    range: model.range(),
                    zone: model.zone,
                    shortest: page.rules.shortestMinutes,
                    longest: page.rules.longestMinutes,
                    identifier: "bookAgain"
                )
            }
        }
    }

    // MARK: Its price

    /// The price, what comes of it, the card, and when that is asked for the money.
    @ViewBuilder private var money: some View {
        VisitPriceField(label: "Price", text: $model.price, identifier: "bookAgain.price")
        if model.amount == 0 {
            DealNote(text: "This visit is free.").accessibilityIdentifier("bookAgain.isFree")
        } else if model.amount != nil {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                if let sums = model.sums {
                    VisitSumRows(sums: sums, other: model.name, isHelpers: false)
                    PlaceRowDivider()
                }
                DealRow(label: "Card", value: model.card?.name ?? "Choose a card", opens: true, identifier: "bookAgain.card") {
                    chooseCard()
                }
            }
            if let terms = model.terms {
                DealNote(text: VisitMoneyWords.held(terms, on: model.card, .yes("\(model.name) says yes")))
                    .accessibilityIdentifier("bookAgain.held")
            }
        }
    }

    private func chooseCard() {
        Keyboard.close()
        model.forgetRefusal()
        isChoosingCard = true
    }

    private var cardSheet: some View {
        VisitCardSheet(
            title: model.expiredCard.map { "\($0.name) has expired" },
            refusal: model.wantsCard ? model.refusal : nil,
            chosen: model.card?.id,
            known: model.page?.paid.cards ?? [],
            button: { _ in "Use this card" },
            onUse: { card in
                isChoosingCard = false
                Task { await model.choose(card.id) }
            },
            onClose: { isChoosingCard = false }
        )
    }

    private func closing(_ page: BookAgainPage) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            DealOverline(text: "A note to \(model.name)")
            VisitNoteField(prompt: "Anything that is different this time", text: $model.note, identifier: "bookAgain.note")
            if !page.leftOut.isEmpty {
                DealCard(
                    title: "Not taken along from last time",
                    line: page.leftOut.map(\.label).joined(separator: ", ") + ".",
                    identifier: "bookAgain.leftOut"
                )
            }
            if let words = model.refusal {
                DealCard(title: words, tone: .warning, identifier: "bookAgain.refusal").id(RefusalInSight.place)
            }
            DealNote(text: "\(model.name) has up to \(page.rules.answerHours) hours to answer. "
                + "Nothing is booked until \(model.name) says yes.")
            DealNote(text: "Only \(model.name) sees this request.")
            VisitButtonsInColumn(isSplit: $isSplit) { send(isInline: true) }
        }
        .padding(.bottom, Spacing.s3)
    }

    private func send(isInline: Bool) -> some View {
        DealBottomBar(
            primary: DealAct(
                title: "Send to \(model.name)",
                isEnabled: model.missing == nil && NetworkMonitor.shared.isOnline,
                isBusy: model.isSending,
                identifier: "bookAgain.send"
            ) {
                Keyboard.close()
                Task {
                    if let id = await model.send() { onSent(id) } else if model.wantsCard { isChoosingCard = true }
                }
            },
            why: NetworkMonitor.shared.isOnline ? model.missing : DealWords.offline,
            isNextStep: NetworkMonitor.shared.isOnline,
            isInline: isInline
        )
    }

    // MARK: It can't be asked

    /// No reason is given, and none is guessed.
    private func refused(_ page: BookAgainPage) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let helper = page.helper { VisitPersonRow(person: helper, earlier: VisitWords.earlier(page.source)) }
            DealCard(
                title: "You can\u{2019}t send \(model.name) a request right now",
                line: "Your past job and receipt haven\u{2019}t changed. You can post this as a new task, or try again later.",
                tone: .warning,
                identifier: "bookAgain.refused"
            )
            DealBottomBar(
                primary: DealAct(title: "Post it as a new task", identifier: "bookAgain.post") {
                    post = PublicTaskStart(
                        title: page.startFrom.title,
                        words: page.startFrom.description,
                        category: page.startFrom.category,
                        includes: page.startFrom.includes,
                        minutes: page.startFrom.minutes,
                        start: nil
                    )
                },
                quiet: DealAct(title: "Back", identifier: "bookAgain.back", run: onBack),
                isInline: true
            )
        }
    }
}
