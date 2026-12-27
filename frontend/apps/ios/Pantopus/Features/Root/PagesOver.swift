//
//  PagesOver.swift
//  Pantopus
//
//  A table, a plan or an order opened from a page opens over that page, in the same tab, and Back returns to it (after the
//  fresh check of December 24, 2026): "Needs you", "Taken care of", a plan, a table, one idea. Only a notification or a link
//  from outside the app changes the tab, and what isn't one of these goes where it went.
//

import SwiftUI

/// What opens over a page.
enum PageOver: Hashable {
    /// `known`: what the server just said of it, so the page never comes up empty.
    case table(id: String, known: TableRequestDTO? = nil)
    case order(id: String)
    case plan(PlansRoute)
    /// "Home while you're away"; `id` for one of two trips.
    case away(id: String?)
    /// A Crew Day's invitation, a visit, or Your Crew Days.
    case crewDay(CrewDayRoute)

    /// Nil for a link to anything else.
    @MainActor
    // swiftlint:disable:next cyclomatic_complexity
    init?(link: String) {
        let router = DeepLinkRouter.shared
        guard router.canResolve(path: link), let url = URL(string: DeepLinkRouter.normalizeIncoming(link)) else { return nil }
        let destination = router.resolve(url: url)
        switch destination {
        case let .table(id): self = .table(id: id)
        case let .order(id): self = .order(id: id)
        case let .homeAway(id): self = .away(id: id)
        case .crewDayInvitation, .crewDayVisit, .crewDays, .crewDayAsk:
            guard let route = CrewDayRoute(destination) else { return nil }
            self = .crewDay(route)
        case let .plan(id, invite, open, spot):
            guard PlansFlags.shared.plans else { return nil }
            self = .plan(.plan(id: id, intent: PlanOpenIntent(invite: invite, open: open, spot: spot)))
        case let .planRequests(id):
            guard PlansFlags.shared.plans else { return nil }
            self = .plan(.requests(planId: id))
        case .planGuests, .planCheck, .planChange:
            guard PlansFlags.shared.plans, let route = PlansRoute.screen(over: destination) else { return nil }
            self = .plan(route)
        default: return nil
        }
    }

    /// The same table, order or plan, whatever else came along with its link.
    func isSame(as other: PageOver) -> Bool {
        switch (self, other) {
        case let (.table(one, _), .table(two, _)): one.lowercased() == two.lowercased()
        case let (.order(one), .order(two)): one.lowercased() == two.lowercased()
        case let (.plan(.plan(one, _)), .plan(.plan(two, _))): one.lowercased() == two.lowercased()
        default: self == other
        }
    }
}

/// The page open over this one. A page's own buttons find it in the environment.
@Observable
@MainActor
final class PagesOver {
    fileprivate(set) var page: PageOver?
    /// The page this one lies over, and the way back to it.
    @ObservationIgnored fileprivate var beneath: PageOver?
    @ObservationIgnored fileprivate var goBack: (() -> Void)?

    var isOpen: Bool {
        page != nil
    }

    func open(_ next: PageOver) {
        // "Open the plan" on a table opened from that plan goes back to it, not to a second one on top.
        if let beneath, let goBack, beneath.isSame(as: next) { goBack() } else { page = next }
    }

    func close() {
        page = nil
    }

    /// A page's link: over it where it is one of these, else where it always went, and Back from there comes back too.
    static func open(_ link: String, over pages: PagesOver?, tabs: RootTabModel?) {
        if let pages, let next = PageOver(link: link) {
            pages.open(next)
        } else if let tabs {
            tabs.openLink(link, chatsToo: true)
        } else {
            DeepLinkRouter.shared.handle(path: link)
        }
    }
}

extension PagesOver {
    /// The request's own page, once the café was asked: it has the answer already.
    static func openTable(_ request: TableRequestDTO, over pages: PagesOver?) {
        if let pages {
            pages.open(.table(id: request.id, known: request))
        } else {
            DeepLinkRouter.shared.handle(path: "/tables/\(request.id)")
        }
    }
}

/// What a page opened over another one lies on, for a plan, whose screens have pages over them each.
struct PageBeneath: Equatable {
    let page: PageOver?
    let goBack: () -> Void

    static func == (one: PageBeneath, two: PageBeneath) -> Bool {
        one.page == two.page
    }
}

extension EnvironmentValues {
    @Entry var pageBeneath: PageBeneath?
}

extension View {
    /// Its tables, plans and orders open over it. Put it last, so that the page's own sheets find it too.
    func opensPagesOver(from page: PageOver? = nil, onReturn: @escaping () -> Void = {}) -> some View {
        modifier(OwnPagesOver(from: page, beneath: nil, goBack: nil, onReturn: onReturn))
    }

    /// The same for a plan's screen, which knows from the environment what it was opened from.
    func opensPagesOverPlan(_ route: PlansRoute) -> some View {
        modifier(PlanPagesOver(route: route))
    }

    /// The same for a screen that keeps `pages` itself.
    func opens(_ pages: PagesOver, from page: PageOver? = nil, onReturn: @escaping () -> Void = {}) -> some View {
        modifier(OpensPagesOver(pages: pages, from: page, onReturn: onReturn))
    }
}

private struct PlanPagesOver: ViewModifier {
    let route: PlansRoute
    @Environment(\.pageBeneath) private var beneath

    func body(content: Content) -> some View {
        content.modifier(OwnPagesOver(from: .plan(route), beneath: beneath?.page, goBack: beneath?.goBack))
    }
}

private struct OwnPagesOver: ViewModifier {
    let from: PageOver?
    let beneath: PageOver?
    let goBack: (() -> Void)?
    var onReturn: () -> Void = {}
    @State private var pages = PagesOver()

    func body(content: Content) -> some View {
        content
            .modifier(OpensPagesOver(pages: pages, from: from, onReturn: onReturn))
            .onAppear {
                pages.beneath = beneath
                pages.goBack = goBack
            }
    }
}

private struct OpensPagesOver: ViewModifier {
    @Bindable var pages: PagesOver
    let from: PageOver?
    let onReturn: () -> Void

    func body(content: Content) -> some View {
        content
            .environment(pages)
            .navigationDestination(item: $pages.page) { page in
                PageOverScreen(page: page, beneath: from) { pages.close() }
                    .pushedPage(OpenedOver(page: page, from: from))
            }
            .onChange(of: pages.page) { before, after in
                if before != nil, after == nil { onReturn() }
            }
    }
}

/// What the page over another one is made from: it stays the same page as long as neither changes.
private struct OpenedOver: Hashable {
    let page: PageOver
    let from: PageOver?
}

private struct PageOverScreen: View {
    let page: PageOver
    let beneath: PageOver?
    let onBack: () -> Void

    var body: some View {
        switch page {
        case let .table(id, known): framed(TablePage(id: id, known: known, onBack: onBack))
        case let .order(id): framed(OrderTrackerView(orderId: id) { onBack() })
        case let .crewDay(route): framed(CrewDayOver(route: route, onBack: onBack))
        case let .plan(route):
            PlanOver(route: route, onBack: onBack)
                .environment(\.pageBeneath, PageBeneath(page: beneath, goBack: onBack))
        case let .away(id):
            HomeAwayPage(tripId: id, onBack: onBack)
                .environment(\.pageBeneath, PageBeneath(page: beneath, goBack: onBack))
        }
    }

    private func framed(_ screen: some View) -> some View {
        screen
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            .modifier(OwnPagesOver(from: page, beneath: beneath, goBack: onBack))
    }
}

/// A plan, and the screens it opens, each over the one before.
private struct PlanOver: View {
    let onBack: () -> Void
    private let first: PlansRoute
    @State private var path: [PlansRoute]

    init(route: PlansRoute, onBack: @escaping () -> Void) {
        first = route
        self.onBack = onBack
        _path = State(initialValue: [route])
    }

    var body: some View {
        PlanOverLevel(depth: 0, route: first, path: $path)
            // Its own Back took it off.
            .onChange(of: path.isEmpty) { _, isEmpty in if isEmpty { onBack() } }
    }
}

private struct PlanOverLevel: View {
    let depth: Int
    /// Kept while it slides away.
    let route: PlansRoute
    @Binding var path: [PlansRoute]
    @Environment(RootTabModel.self) private var tabs: RootTabModel?

    var body: some View {
        PlansDestination(route: path.indices.contains(depth) ? path[depth] : route, path: $path) { start in
            // The composer belongs to the Plans tab.
            PlansNavigator.shared.pendingHost = PlansHostRequest(start: start)
            tabs?.selected = .plans
        }
        .readableColumn()
        .navigationDestination(item: $path[over: depth + 1]) { next in
            PlanOverLevel(depth: depth + 1, route: next, path: $path)
                .environment(\.pageBeneath, nil)
                .pushedPage(next)
        }
    }
}

private extension [PlansRoute] {
    /// The screen at this depth; taken away, everything over it goes too. A binding made of closures would be another one at
    /// every pass, and the stack would start over.
    subscript(over depth: Int) -> PlansRoute? {
        get { indices.contains(depth) ? self[depth] : nil }
        set { if newValue == nil, count > depth { removeSubrange(depth...) } }
    }
}
