//
//  PlansPagesBeside.swift
//  Pantopus
//
//  A plan's own pages open beside the plan (the big screens build, founder
//  2026-12-20: "their big screens are there for a reason"). Where the Plans
//  tab has its list in a column beside the map, a page opened from the plan in
//  the column (its requests, who's coming, its chat, a new time, the check)
//  takes the map's place, so the plan stays in view and in use beside it. The
//  page's Back brings the map back where it was. Where there is no room for
//  both the page is pushed over the plan, as on a phone.
//
//  A page open beside the plan stays open when the screen gets too narrow for
//  both (the iPhone Duo folded, an iPad window made small): it covers the
//  plan, with what is typed in it, and its Back or a swipe from the left edge
//  goes back to the plan. Made wide again, the plan is beside it again.
//

import SwiftUI

/// The page open beside the plan in the Plans column, held by `PlansTabRoot` and read by the plan (`PlanScreen`).
@Observable
@MainActor
final class PlansPagesBeside {
    /// The page, then the screens opened from it; empty while the map shows.
    var path: [PlansRoute] = []
    /// The tab has room for a page beside the column.
    var hasRoom = false
    /// The plan whose chat is asked for again ("Message guests" on Today) while the plan is open without it: its screen
    /// opens the chat (`opensChatAskedAgain`).
    var chatAsked: String?
    /// What the column shows with the page.
    @ObservationIgnored private var column: [PlansRoute] = []

    var isOpen: Bool {
        !path.isEmpty
    }

    /// Opens `page` beside what the column shows, in place of the page there. The page already open there goes back to
    /// its first screen, and one being filled in (a new time, a bring list) stays under the new page, so nothing typed
    /// in it is lost.
    func open(_ page: PlansRoute, beside column: [PlansRoute]) {
        if let open = path.first, open != page, column == self.column, !open.movesBeside {
            path = [open, page]
        } else {
            show([page], beside: column)
        }
    }

    /// A page with the screens over it.
    func show(_ pages: [PlansRoute], beside column: [PlansRoute]) {
        self.column = column
        if path != pages { path = pages }
    }

    func close() {
        if isOpen { path = [] }
    }

    /// The page goes with what it was opened from: another plan, or the list, in the column brings the map back. One being
    /// filled in stays beside the list and beside its own plan, until its Back, so nothing typed goes with a tap there.
    func columnChanged(to column: [PlansRoute]) {
        if column.isEmpty { chatAsked = nil }
        guard isOpen, column != self.column else { return }
        if let form = path.first, !form.movesBeside, let plan = form.planOfPage, column.allSatisfy({ $0.openedPlan == plan }) {
            self.column = column
        } else {
            close()
        }
    }
}

extension View {
    /// Opens the plan's chat when it is asked for again (`PlansPagesBeside.chatAsked`), once the plan is read: its
    /// screen opens the chat by itself only the first time.
    func opensChatAskedAgain(for planId: String, isRead: Bool, open: @escaping @MainActor () -> Void) -> some View {
        modifier(PlanChatAskedAgain(planId: planId, isRead: isRead, open: open))
    }
}

private struct PlanChatAskedAgain: ViewModifier {
    let planId: String
    let isRead: Bool
    let open: @MainActor () -> Void
    @Environment(PlansPagesBeside.self) private var pages: PlansPagesBeside?

    func body(content: Content) -> some View {
        content.onChange(of: isRead && pages?.chatAsked == planId, initial: true) { _, asked in
            guard asked else { return }
            pages?.chatAsked = nil
            open()
        }
    }
}

/// The page beside the plan, and the screens it pushes. Laid over the plan where there is no room for both, where
/// `PlansTabRoot` slides it in and out.
struct PlansPageBeside: View {
    /// The page itself. A value, so it is still drawn while it slides away.
    let page: PlansRoute
    let pages: PlansPagesBeside
    /// The plan is beside it; false: it covers the plan.
    let beside: Bool
    let onHost: (PlansHostStart?) -> Void
    /// How far a swipe from the left edge has moved it off the plan it covers.
    @State private var swipe: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        NavigationStack(path: pushed) {
            PlansDestination(route: page, path: path, onHost: onHost)
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .overlay(alignment: .leading) { if !beside { edgePull } }
                .swipesBackFromEdge()
                .navigationDestination(for: PlansRoute.self) { route in
                    PlansDestination(route: route, path: path, onHost: onHost)
                        .readableColumn()
                }
        }
        .environment(\.plansListBesideMap, beside)
        .background(Theme.Color.appBg.ignoresSafeArea())
        .offset(x: beside ? 0 : swipe)
        .accessibilityElement(children: .contain)
        .accessibilityAction(.escape) { path.wrappedValue = Array(pages.path.dropLast()) }
        .accessibilityIdentifier("plansPageBeside")
    }

    /// Over the plan, the page goes back with a swipe from the left edge, as a pushed screen does. The screens over it
    /// have the stack's own.
    private var edgePull: some View {
        PlansListEdgePull { moved in
            swipe = moved
        } onEnd: { completes in
            withAnimation(reduceMotion ? nil : PlansListStow.animation) {
                if completes { pages.close() }
                swipe = 0
            }
        }
    }

    /// Over the plan it leaves as a pushed screen does; beside it, the map is simply back.
    private var path: Binding<[PlansRoute]> {
        Binding(
            get: { pages.path },
            set: { new in
                if new.isEmpty, !beside, !reduceMotion {
                    withAnimation(PlansListStow.animation) { pages.path = new }
                } else {
                    pages.path = new
                }
            }
        )
    }

    /// The screens over the page. Pushes go through `path`; a swipe back drops them off its end.
    private var pushed: Binding<[PlansRoute]> {
        Binding(
            get: { Array(pages.path.dropFirst()) },
            set: { new in
                guard pages.isOpen else { return }
                pages.path = [pages.path[0]] + new
            }
        )
    }
}
