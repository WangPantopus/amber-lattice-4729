//
//  OpenBeside.swift
//  Pantopus
//
//  The tab roots' own screens, for a list that shows its opened item beside it
//  on a big screen (`ListBesideDetail`, `ListOfRowsView.opensBeside`). A list
//  knows its rows; the screens they open, and what those screens do next, are
//  wired in the tab roots. Through `\.openBeside` a list asks its root for the
//  screen it would have pushed and shows it beside itself.
//
//  That screen can't tell the difference. The root's `path` has it on the stack
//  right after its list, as if it had been pushed, for that screen and for the
//  ones opened over it: what it opens goes on the stack over both, and when it
//  leaves (Back, Delete, "Done", home gone) it closes beside the list, where a
//  plain pop would have taken the list away. The stack itself never has it.
//
//  Two things a pushed screen may do take the list along, so they are out:
//  `dismiss()` (it pops the page the list is on; the roots don't offer the
//  routes that leave that way, and the list pushes them) and hiding or naming
//  the navigation bar, which is the list's (`navigationBarHiddenUnlessBesideList`,
//  `navigationTitleUnlessBesideList`).
//

import SwiftUI

/// A tab root's screens by route, for a list on its stack to show beside itself.
struct OpenBeside {
    let screen: @MainActor (AnyHashable) -> AnyView?

    /// The screen this stack pushes for the route, with the same callbacks; nil for a route this stack doesn't have,
    /// where the list keeps pushing. A list that lives in more than one stack passes its item's route in each of them:
    /// `openBeside(HubRoute.billDetail(…), YouRoute.billDetail(…))`.
    @MainActor
    func callAsFunction(_ routes: AnyHashable...) -> AnyView? {
        first(of: routes)
    }

    @MainActor
    fileprivate func first(of routes: [AnyHashable]) -> AnyView? {
        for route in routes {
            if let view = screen(route) { return view }
        }
        return nil
    }
}

extension EnvironmentValues {
    /// The tab root's screens for a list to open beside itself: a `HubRoute`'s in the Place and Business Mode stacks, a
    /// `YouRoute`'s in the Profile stack. Nil where a list has no root to ask (another tab's stack, the Mail tab with its
    /// own two halves, a screen that is itself open beside a list): it pushes there as always, and shouldn't lay out a
    /// second column at all. A sheet or cover with a stack of its own inherits it: put `.environment(\.openBeside, nil)`
    /// on that stack, or what the item pushes lands under the cover.
    @Entry var openBeside: OpenBeside?
}

/// Reads `openBeside` in a view of its own, for a list that also opens a page itself (`homeFormPage`,
/// `navigationDestination(item:)`). The tab makes the opener anew at every pass: a page that reads it changes each time,
/// tells its stack, and the stack makes its pages anew again (2026-12-26).
struct ReadsOpenBeside<Content: View>: View {
    @ViewBuilder let content: (OpenBeside?) -> Content
    @Environment(\.openBeside) private var openBeside

    var body: some View {
        content(openBeside)
    }
}

extension ListOfRowsView {
    /// `opensBeside` with the tab root's own screens: `routes` gives a row's route in each stack the list lives in
    /// (`[HubRoute.billDetail(…), YouRoute.billDetail(…)]`), none for a row that keeps its own tap. Where there's no root
    /// to ask (nil) the list stays as it is, with no second column.
    func opensBeside(
        _ openBeside: OpenBeside?,
        placeholder: String,
        icon: PantopusIcon? = nil,
        opensOnlyRow: Bool = false,
        routes: @escaping @MainActor (RowModel) -> [AnyHashable]
    ) -> Self {
        guard let openBeside else { return self }
        return opensBeside(placeholder: placeholder, icon: icon, opensOnlyRow: opensOnlyRow) { openBeside.first(of: routes($0)) }
    }
}

extension View {
    /// Hides the stack's navigation bar for a screen with a header of its own. Beside a list the bar is the list's, its
    /// title and its Back, and stays.
    func navigationBarHiddenUnlessBesideList() -> some View {
        modifier(BarHiddenUnlessBesideList())
    }
}

private struct BarHiddenUnlessBesideList: ViewModifier {
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList

    func body(content: Content) -> some View {
        content.toolbar(isOpenedBesideList ? .automatic : .hidden, for: .navigationBar)
    }
}

/// Where a screen open beside a list stands: on the stack right after its list, as far as the root's screens can tell.
@MainActor
final class BesidePlace<Route: Hashable> {
    let route: Route
    /// The list's route; nil for a list that is the stack's root.
    fileprivate let list: Route?
    /// The list the screen is beside: closes the screen, and reads its rows again.
    fileprivate var besideList: BesideList?
    /// The screen itself, which alone keeps this: gone once another row is opened or the list is left.
    fileprivate weak var screen: BesideScreen<Route>?
    /// The change being made now took the screen off, so the rest of it ("back until My homes") sees the stack without
    /// it. Only for that change: a callback of the screen that comes later finds it on the stack again and takes that
    /// off, never the list.
    fileprivate private(set) var isOff = false
    private var isClosed = false

    fileprivate init(route: Route, list: Route?) {
        self.route = route
        self.list = list
    }

    /// What its root makes for this screen alone (a Mail screen's model), kept as long as the screen is.
    func keeps<Kept: AnyObject>(_ make: () -> Kept) -> Kept {
        if let kept = screen?.kept as? Kept { return kept }
        let made = make()
        screen?.kept = made
        return made
    }

    /// Beside its list on this stack now.
    fileprivate func isOpen(on routes: [Route]) -> Bool {
        screen != nil && !isClosed && hasList(in: routes)
    }

    fileprivate func hasList(in routes: [Route]) -> Bool {
        list.map { routes.contains($0) } ?? true
    }

    /// Where the screen is among these routes: after its list, or last once the list is gone.
    fileprivate func index(in routes: [Route]) -> Int {
        guard let list else { return 0 }
        return routes.lastIndex(of: list).map { $0 + 1 } ?? routes.count
    }

    /// `closing` false: its list goes too, and takes the screen along. Nothing closes for a screen that is gone already.
    fileprivate func takeOff(closing: Bool) {
        isOff = true
        Task { @MainActor [weak self] in self?.isOff = false }
        guard closing, !isClosed, screen != nil else { return }
        isClosed = true
        besideList?.close()
    }
}

/// A screen open beside a list, for as long as it is there.
@MainActor
private final class BesideScreen<Route: Hashable> {
    let place: BesidePlace<Route>
    /// What the root made for it (`BesidePlace.keeps`). Its callbacks lead back to the place, which doesn't lead here, so
    /// all of it goes with the screen.
    var kept: AnyObject?

    init(place: BesidePlace<Route>) {
        self.place = place
        place.screen = self
    }
}

/// The screens open beside the lists on one stack.
@MainActor
final class BesidePlaces<Route: Hashable> {
    private struct Entry {
        weak var place: BesidePlace<Route>?
    }

    private var entries: [Entry] = []

    fileprivate func add(_ place: BesidePlace<Route>) {
        entries.removeAll { $0.place == nil || $0.place === place }
        entries.append(Entry(place: place))
    }

    /// The ones on a stack of these routes, and the screen at `place` itself, for its own callbacks.
    fileprivate func onStack(of routes: [Route], asSeenFrom place: BesidePlace<Route>?) -> [BesidePlace<Route>] {
        var places = entries.compactMap(\.place).filter { $0 !== place && !$0.isOff && $0.isOpen(on: routes) }
        if let place, !place.isOff { places.append(place) }
        return places
    }
}

extension RouteStack {
    /// The stack with the screens open beside its lists on it, each after its list: what the root's screens see. The
    /// stack itself while there are none, as always on a phone. `place`: the screen open beside a list that asks.
    @MainActor
    func seen(from place: BesidePlace<Route>?, with places: BesidePlaces<Route>) -> RouteStack {
        let beside = places.onStack(of: routes, asSeenFrom: place)
        guard !beside.isEmpty else { return self }
        var stack = self
        stack.replace(with: seen(with: beside))
        return stack
    }

    @MainActor
    private func seen(with beside: some Collection<BesidePlace<Route>>) -> [Route] {
        beside.reduce(into: routes) { seen, place in
            seen.insert(place.route, at: place.index(in: seen))
        }
    }

    /// Takes over what a screen made of the stack it sees. The screens beside a list never go on the stack: taken off,
    /// they close beside their lists.
    @MainActor
    mutating func take(_ changed: RouteStack, from place: BesidePlace<Route>?, with places: BesidePlaces<Route>) {
        let beside = places.onStack(of: routes, asSeenFrom: place)
        guard !beside.isEmpty else {
            self = changed
            return
        }
        // A screen beside a list pops "the last one" when it leaves, and the person can use the list until then: when
        // something else is on top by now (a form the list opened), it is still the screen itself that goes.
        if let place, !place.isOff {
            let before = seen(with: beside.dropLast())
            if place.index(in: before) < before.count, changed.routes == seen(with: beside).dropLast() {
                place.takeOff(closing: true)
                return
            }
        }
        var kept = changed.routes
        for place in beside.reversed() {
            let hasList = place.hasList(in: kept)
            // Right after its list; where it stood, for a screen whose list had gone before.
            let index = place.hasList(in: routes) ? (hasList ? place.index(in: kept) : nil) : place.index(in: routes)
            if let index, kept.indices.contains(index), kept[index] == place.route {
                kept.remove(at: index)
            } else {
                place.takeOff(closing: hasList)
            }
        }
        // The smallest change, so the screens that stay keep their place.
        if kept.starts(with: routes) {
            for route in kept.dropFirst(routes.count) {
                append(route)
            }
        } else if routes.starts(with: kept) {
            removeLast(routes.count - kept.count)
        } else {
            replace(with: kept)
        }
    }
}

/// A tab root's screen for a route, open beside a list.
struct OpenedBesideScreen<Route: Hashable, Screen: View>: View {
    @State private var opened: BesideScreen<Route>
    private let places: BesidePlaces<Route>
    private let screen: (BesidePlace<Route>) -> Screen
    @Environment(\.besideList) private var besideList

    /// `list`: the route of the list it opens from, nil for the stack's root. `places`: the root's. `screen` builds it as
    /// the root pushes it, on a copy of the root that is told the place given.
    init(
        route: Route,
        from list: Route?,
        among places: BesidePlaces<Route>,
        @ViewBuilder screen: @escaping (BesidePlace<Route>) -> Screen
    ) {
        _opened = State(initialValue: BesideScreen(place: BesidePlace(route: route, list: list)))
        self.places = places
        self.screen = screen
    }

    var body: some View {
        screen(opened.place)
            // In the reading column, as when it is pushed: centered in its side of the screen.
            .readableColumn()
            // A list in it pushes, over both: two side by side is enough.
            .environment(\.openBeside, nil)
            // It doesn't grow out of its row, and a post keeps its pull to refresh, as beside the feed (`PulseSplitView`).
            .environment(\.itemZoomNamespace, nil)
            .onAppear {
                opened.place.besideList = besideList
                places.add(opened.place)
            }
    }
}
