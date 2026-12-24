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
    /// The answer's page is open. It opens once the question over Today has gone.
    @State private var showsPage = false
    /// Over Today: the question, or "Looking nearby…" before the first answer.
    @State private var asksHere = false

    private var wantsPanel: Bool {
        !showsPage && !model.hasPage && (model.question != nil || model.isSlow)
    }

    func body(content: Content) -> some View {
        content
            // Stored values, never bindings made here, and a page given the model alone: with new ones at every pass, Today
            // and the page over it drew each other again without end, and the app stood still (iPad and Duo, 2026-12-24).
            .panelBesideOrSheet(
                isPresented: $asksHere,
                idealWidth: 420,
                onSheetDismiss: { open() },
                panel: { inPanel in
                    IdeaQuestionScreen(model: model, title: model.title, inPanel: inPanel) { model.close() }
                }
            )
            .navigationDestination(isPresented: $showsPage) { IdeaPage(model: model) }
            .onChange(of: wantsPanel) { _, wants in asksHere = wants }
            // Swiped away: nothing is asked any more.
            .onChange(of: asksHere) { _, asks in if !asks, wantsPanel { model.close() } }
            .onChange(of: model.hasPage) { _, has in
                // With no sheet in the way it opens at once; a sheet says when it has gone.
                if has { Task { await openSoon() } }
            }
            // Closed from its page, or by another tab or account: the page goes too.
            .onChange(of: model.want == nil) { _, closed in if closed { showsPage = false } }
            // Back, or anything else that took the page away: the answer closes and the place goes with it.
            .onChange(of: showsPage) { _, shows in if !shows { model.close() } }
            .onChange(of: FindingThingsFlags.shared.isOn) { _, on in if !on { model.close() } }
            .onAppear { model.onAsk = onAsk }
    }

    private func open() {
        if model.hasPage { showsPage = true }
    }

    private func openSoon() async {
        try? await Task.sleep(for: .milliseconds(350))
        open()
    }
}

/// The answer's page. It is given the model and nothing else, so it is drawn again only when the model changes, not each
/// time Today is. "Use another place" asks in a sheet over it on an iPhone, and on the page itself on an iPad and the Duo:
/// with a side panel on this page, the first opening after a cold start laid the screen out for seconds on end in one of
/// two starts (2026-12-24).
struct IdeaPage: View {
    let model: OneIdeaModel
    @State private var asks = false
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(\.openURL) private var openURL

    var body: some View {
        OneIdeaView(model: model, title: model.title, onBack: { model.close() }, onRun: run)
            .sheet(isPresented: $asks) {
                IdeaQuestionScreen(model: model, title: model.title, inPanel: false) { model.closeQuestion() }
            }
            .onChange(of: model.question != nil, initial: true) { _, open in asks = open && !WideLayout.mayBeBigScreen }
            .onChange(of: asks) { _, asks in
                if !asks, !WideLayout.mayBeBigScreen, model.question != nil { model.closeQuestion() }
            }
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
    }

    private func run(_ action: IdeaActionDTO) {
        switch action.known {
        case .change, .signIn: model.close()
        case .tryAgain: model.tryAgain()
        case .useLocation, .typePlace:
            model.askWhere()
            if action.known == .typePlace { model.asksForTown = true }
        default: IdeaOpener(tabs: tabs, openURL: openURL, onAsk: { model.onAsk?($0) }).run(action)
        }
    }
}

/// What a button does that is the same everywhere an idea shows.
@MainActor
struct IdeaOpener {
    let tabs: RootTabModel?
    let openURL: OpenURLAction
    var onAsk: (String?) -> Void = { _ in }

    func run(_ action: IdeaActionDTO) {
        switch action.known {
        case .directions:
            IdeaDirections.open(action)
        case .open:
            guard let link = action.link else { return }
            if let tabs { tabs.openLink(link) } else { DeepLinkRouter.shared.handle(path: link) }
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
