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
    @Environment(RootTabModel.self) private var tabs
    @Environment(\.openURL) private var openURL
    /// The answer's page is open. It opens once the question over Today has gone.
    @State private var showsPage = false

    private var title: String {
        FindingChoice.all().first { $0.id == model.want?.rawValue }?.title ?? ""
    }

    /// Over Today: the question, or "Looking nearby…" before the first answer.
    private var asksHere: Bool {
        !showsPage && !model.hasPage && (model.question != nil || model.isSlow)
    }

    func body(content: Content) -> some View {
        content
            .panelBesideOrSheet(
                isPresented: Binding(get: { asksHere }, set: { if !$0, asksHere { model.close() } }),
                idealWidth: 420,
                onSheetDismiss: { open() },
                panel: { inPanel in
                    IdeaQuestionScreen(model: model, title: title, inPanel: inPanel) { model.close() }
                }
            )
            .onChange(of: model.hasPage) { _, _ in
                // With no sheet in the way it opens at once; a sheet says when it has gone.
                if model.hasPage { Task { await openSoon() } }
                // Closed from outside (another tab, another account): the page goes too.
                if model.want == nil { showsPage = false }
            }
            // A stored value, as for every page here, never a binding made in this `body`.
            .navigationDestination(isPresented: $showsPage) {
                OneIdeaView(model: model, title: title, onBack: leave, onRun: run)
                    .panelBesideOrSheet(
                        isPresented: Binding(get: { model.question != nil }, set: { if !$0 { model.closeQuestion() } }),
                        idealWidth: 420
                    ) { inPanel in
                        IdeaQuestionScreen(model: model, title: title, inPanel: inPanel) { model.closeQuestion() }
                    }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
            }
            // Back, or anything else that took the page away: the answer closes and the place goes with it.
            .onChange(of: showsPage) { _, shows in if !shows { model.close() } }
            .onChange(of: FindingThingsFlags.shared.isOn) { _, on in if !on { leave() } }
    }

    private func open() {
        if model.hasPage { showsPage = true }
    }

    private func openSoon() async {
        try? await Task.sleep(for: .milliseconds(350))
        open()
    }

    private func leave() {
        showsPage = false
        model.close()
    }

    private func run(_ action: IdeaActionDTO) {
        switch action.known {
        case .change, .signIn: leave()
        case .tryAgain: model.tryAgain()
        case .useLocation, .typePlace:
            model.askWhere()
            if action.known == .typePlace { model.asksForTown = true }
        default: IdeaOpener(tabs: tabs, openURL: openURL, onAsk: onAsk).run(action)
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
