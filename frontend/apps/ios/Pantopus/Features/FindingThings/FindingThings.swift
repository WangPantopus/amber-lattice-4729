//
//  FindingThings.swift
//  Pantopus
//
//  The four choices on Today for someone with no address (`docs/product/autopilot-v2/11-finding-things-contract.md`), and
//  what opens from them: the question over Today when the answer needs it, then the answer on a page of its own. Leaving
//  the answer forgets it, the place included. It shows only while both switches are on for the person.
//

import SwiftUI

/// One of the four, by the hour where it says one.
enum FindingChoice {
    static func all(at date: Date = Date()) -> [FirstVisitChoice] {
        [
            FirstVisitChoice(id: IdeaWant.eat.rawValue, look: .idea("food"), title: IdeaSentences.eat(at: date)),
            FirstVisitChoice(id: IdeaWant.do.rawValue, look: .idea("park"), title: "Something to do"),
            FirstVisitChoice(
                id: IdeaWant.done.rawValue,
                look: NeedsYouLook(.wrench, Theme.Color.primaryInk, Theme.Color.primary100),
                title: "Get something done"
            ),
            FirstVisitChoice(id: IdeaWant.friends.rawValue, look: .idea("people"), title: "See friends")
        ]
    }
}

/// Put on the page with the choices: it holds the one that is open.
struct FindsThings: ViewModifier {
    let model: OneIdeaModel
    /// Ask Pantopus with these words in its box, not sent.
    let onAsk: (String?) -> Void
    /// Ask Pantopus at once, with this above its empty box: there was nothing to suggest.
    let onAskAtOnce: (IdeaAnswerDTO.Message?) -> Void
    /// The answer's page, while it is open. It opens once the question over Today has gone.
    @State private var page: OpenedPage?
    /// Over Today: the question, or "Looking nearby…" before the first answer.
    @State private var asksHere = false

    /// Ask Pantopus, once "Looking nearby…" has gone, where that was showing.
    private func askAtOnce(_ message: IdeaAnswerDTO.Message?) {
        let waits = asksHere
        Task {
            if waits { try? await Task.sleep(for: .milliseconds(600)) }
            onAskAtOnce(message)
        }
    }

    private var wantsPanel: Bool {
        page == nil && !model.hasPage && (model.question != nil || model.isSlow)
    }

    func body(content: Content) -> some View {
        content
            .panelBesideOrSheet(
                isPresented: $asksHere,
                idealWidth: 420,
                onSheetDismiss: { open() },
                panel: { inPanel in
                    IdeaQuestionScreen(model: model, title: model.title, inPanel: inPanel) { model.close() }
                }
            )
            // By an item, never `isPresented:`: that one compares the page itself at every pass, and until the system knows
            // how (it learns in the background, the first time after a start), a page that holds a closure or a shared
            // object counts as new each time. On a busy device the app then laid itself out for seconds (2026-12-24).
            .navigationDestination(item: $page) { _ in IdeaPage(model: model) }
            .onChange(of: wantsPanel) { _, wants in asksHere = wants }
            // Swiped away: nothing is asked any more.
            .onChange(of: asksHere) { _, asks in if !asks, wantsPanel { model.close() } }
            .onChange(of: model.hasPage) { _, has in
                // With no sheet in the way it opens at once; a sheet says when it has gone.
                if has { Task { await openSoon() } }
            }
            // Closed from its page, or by another tab or account: the page goes too.
            .onChange(of: model.want == nil) { _, closed in if closed { page = nil } }
            // Back, or anything else that took the page away: the answer closes and the place goes with it.
            .onChange(of: page) { _, page in if page == nil { model.close() } }
            .onChange(of: FindingThingsFlags.shared.isOn) { _, on in if !on { model.close() } }
            .onAppear {
                model.onAsk = onAsk
                model.onAskAtOnce = askAtOnce
            }
            .environment(\.workingChoice, model.working)
    }

    private func open() {
        if model.hasPage { page = OpenedPage() }
    }

    private func openSoon() async {
        try? await Task.sleep(for: .milliseconds(350))
        open()
    }
}

extension EnvironmentValues {
    /// Of the four choices, the one that was tapped and is being asked about.
    @Entry var workingChoice: String?
}

/// The one page there is to open: always equal to itself.
struct OpenedPage: Hashable {}

/// The answer's page with its own question beside or over it. It is given the model and nothing else, so it is drawn again
/// only when the model changes, not each time Today is.
struct IdeaPage: View {
    let model: OneIdeaModel
    @State private var asks = false
    /// One order to look at, asked for from this answer. It is a question of its own: closing it leaves the answer as it was.
    @State private var orders = OneIdeaModel()
    @State private var isOrdering = false
    @State private var pages = PagesOver()
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        OneIdeaView(model: model, title: model.title, onBack: { model.close() }, onRun: run, onOrder: orderAction)
            .modifier(OrdersInstead(orders: orders, isOrdering: $isOrdering, onRun: run))
            .panelBesideOrSheet(isPresented: $asks, idealWidth: 420) { inPanel in
                IdeaQuestionScreen(model: model, title: model.title, inPanel: inPanel) { model.closeQuestion() }
            }
            .onChange(of: model.question != nil, initial: true) { _, open in
                // One panel at a time.
                if open { isOrdering = false }
                asks = open
            }
            .onChange(of: asks) { _, asks in if !asks, model.question != nil { model.closeQuestion() } }
            .onChange(of: scenePhase) { _, phase in
                guard phase == .active else { return }
                model.watchTime()
                orders.watchTime()
            }
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            .opens(pages)
    }

    /// Nil once suggesting an order went off for this person.
    private var orderAction: (() -> Void)? {
        orders.isOff ? nil : { order() }
    }

    private func order() {
        // One panel at a time.
        if model.question != nil { model.closeQuestion() }
        model.orderInstead(in: orders)
        isOrdering = true
    }

    private func run(_ action: IdeaActionDTO) {
        switch action.known {
        case .change, .signIn: model.close()
        case .tryAgain: model.tryAgain()
        case .useLocation, .typePlace:
            model.askWhere()
            if action.known == .typePlace { model.typesTown() }
        default: IdeaOpener(tabs: tabs, openURL: openURL, pages: pages) { model.onAsk?($0) }.run(action)
        }
    }
}

/// What a button does that is the same everywhere an idea shows.
@MainActor
struct IdeaOpener {
    let tabs: RootTabModel?
    let openURL: OpenURLAction
    /// Where a plan opens over the page the idea is on; nil in a conversation, which has its own way back.
    var pages: PagesOver?
    var onAsk: (String?) -> Void = { _ in }

    func run(_ action: IdeaActionDTO) {
        switch action.known {
        case .directions:
            IdeaDirections.open(action)
        case .checkout, .choose, .orderFrom:
            // Over what it was tapped in, which stays as it is.
            guard let link = action.link, !SuggestedShop.open(link, tabs: tabs) else { return }
            PagesOver.open(link, over: pages, tabs: tabs)
        case .open:
            if let link = action.link { PagesOver.open(link, over: pages, tabs: tabs) }
        case .web:
            if let url = action.url.flatMap(URL.init(string:)), url.scheme == "https" { openURL(url) }
        case .ask:
            onAsk(action.text)
        case .startPlan:
            DeepLinkRouter.shared.handle(path: "/plans/new")
        default:
            break
        }
    }
}

/// What Today's start card offered before the four choices: this city's Today, and an address.
struct FirstVisitStartRows: View {
    let onLocated: () -> Void
    let onTypeAddress: () -> Void
    private let store = TodayAreaStore.shared

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            TakenCareRow(
                look: NeedsYouLook(.cloudSun, Theme.Color.warning, Theme.Color.warmAmberBg),
                title: "Today starts where you are",
                line: store.wasRefused
                    ? "Location is off for Pantopus. You can type your address instead."
                    : "See the sun, weather and air for your city now.",
                identifier: "today.areaStart.useLocation"
            ) {
                guard !store.isLocating else { return }
                Task { if await store.locate() { onLocated() } }
            }
            TakenCareDivider()
            TakenCareRow(
                look: NeedsYouLook(.home, Theme.Color.home, Theme.Color.homeBg),
                title: "Add your address",
                line: "Pickup day, tax deadlines and alerts for your street.",
                identifier: "today.areaStart.typeAddress"
            ) { onTypeAddress() }
        }
    }
}
