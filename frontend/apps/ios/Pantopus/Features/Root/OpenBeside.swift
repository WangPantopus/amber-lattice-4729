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
//  That screen can't tell the difference. To it, its root's `path` has it on
//  the stack right after its list, as if it had been pushed: what it opens goes
//  on the stack over both, and when it leaves (Back, Delete, "Done", home gone)
//  it closes beside the list, where a plain pop would have taken the list away.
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

/// Closes the item open beside a list.
struct CloseOpenedBeside {
    let close: @MainActor () -> Void

    @MainActor
    func callAsFunction() {
        close()
    }
}

extension EnvironmentValues {
    /// The tab root's screens for a list to open beside itself: a `HubRoute`'s in the Place and Business Mode stacks (and
    /// the Mail tab as one stack), a `YouRoute`'s in the Profile stack. Nil where a list has no root to ask (another
    /// tab's stack, the Mail tab's two halves, a screen that is itself open beside a list): it pushes there as always,
    /// and shouldn't lay out a second column at all.
    @Entry var openBeside: OpenBeside?

    /// Closes the item open beside a list: `ListBesideDetail` sets it on the opened item.
    @Entry var closeOpenedBeside: CloseOpenedBeside?
}

extension ListOfRowsView {
    /// `opensBeside` with the tab root's own screens: `routes` gives a row's route in each stack the list lives in
    /// (`[HubRoute.billDetail(…), YouRoute.billDetail(…)]`), none for a row that keeps its own tap. Where there's no root
    /// to ask (nil) the list stays as it is, with no second column.
    func opensBeside(
        _ openBeside: OpenBeside?,
        placeholder: String,
        routes: @escaping @MainActor (RowModel) -> [AnyHashable]
    ) -> Self {
        guard let openBeside else { return self }
        return opensBeside(placeholder: placeholder) { openBeside.first(of: routes($0)) }
    }
}

/// Where a screen open beside a list stands: on the stack right after its list, as far as that screen can tell.
@MainActor
final class BesidePlace<Route: Hashable> {
    let route: Route
    /// The list's route; nil for a list that is the stack's root.
    private let list: Route?
    /// Closes the screen beside its list.
    fileprivate var close: CloseOpenedBeside?
    /// The change being made now took the screen off, so the rest of it ("back until My homes") sees the stack without
    /// it. Only for that change: a callback that comes later (a delete that finished after another row was opened) finds
    /// the screen on the stack again and takes that off, never the list.
    fileprivate private(set) var isOff = false

    fileprivate init(route: Route, list: Route?) {
        self.route = route
        self.list = list
    }

    /// Where the screen is among these routes: after its list, or last once the list is gone.
    fileprivate func index(in routes: [Route]) -> Int {
        guard let list else { return 0 }
        return routes.lastIndex(of: list).map { $0 + 1 } ?? routes.count
    }

    fileprivate func takeOff() {
        isOff = true
        Task { @MainActor [weak self] in self?.isOff = false }
        close?()
    }
}

/// The screens open beside a list on one stack, for what its root keeps only while a screen is there.
@MainActor
final class BesidePlaces<Route: Hashable> {
    private let open = NSHashTable<BesidePlace<Route>>.weakObjects()

    var routes: [Route] {
        open.allObjects.map(\.route)
    }

    /// False for a screen that is here already.
    func add(_ place: BesidePlace<Route>) -> Bool {
        guard !open.contains(place) else { return false }
        open.add(place)
        return true
    }
}

extension RouteStack {
    /// The stack as the screen at `place` sees it: with that screen on it. The stack itself for a pushed screen (nil).
    @MainActor
    func seen(from place: BesidePlace<Route>?) -> RouteStack {
        guard let place, !place.isOff else { return self }
        var seen = routes
        seen.insert(place.route, at: place.index(in: routes))
        var stack = self
        stack.replace(with: seen)
        return stack
    }

    /// Takes over what the screen at `place` made of the stack it sees. That screen itself never goes on the stack: taken
    /// off, it closes beside its list.
    @MainActor
    mutating func take(_ changed: RouteStack, from place: BesidePlace<Route>?) {
        guard let place, !place.isOff else {
            self = changed
            return
        }
        let index = place.index(in: routes)
        var kept = changed.routes
        if kept.indices.contains(index), kept[index] == place.route, kept.prefix(index) == routes.prefix(index) {
            kept.remove(at: index)
        } else {
            place.takeOff()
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
    @State private var place: BesidePlace<Route>
    private let screen: (BesidePlace<Route>) -> Screen
    @Environment(\.closeOpenedBeside) private var close

    /// `list`: the route of the list it opens from, nil for the stack's root. `screen` builds it as the root pushes it, on
    /// a copy of the root whose `path` is seen from the place given.
    init(route: Route, from list: Route?, @ViewBuilder screen: @escaping (BesidePlace<Route>) -> Screen) {
        _place = State(initialValue: BesidePlace(route: route, list: list))
        self.screen = screen
    }

    var body: some View {
        place.close = close
        return screen(place)
            // In the reading column, as when it is pushed: centered in its side of the screen.
            .readableColumn()
            // A list in it pushes, over both: two side by side is enough.
            .environment(\.openBeside, nil)
    }
}
