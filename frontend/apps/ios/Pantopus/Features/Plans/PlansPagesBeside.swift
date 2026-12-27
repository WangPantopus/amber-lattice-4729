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
//  both the page is pushed over the plan, as on a phone, and stays there until
//  its Back when the screen gets wide: nothing typed in it, and no sheet open
//  over it, goes.
//
//  A page open beside the plan stays open when the screen gets too narrow for
//  both (the iPhone Duo folded, an iPad window made small): it covers the
//  plan, with what is typed in it, and its Back or a swipe from the left edge
//  goes back to the plan. Made wide again, the plan is beside it again.
//
//  A page with changes that aren't saved (a new time, a bring list) stays
//  under the page opened after it. It stays beside the list too, once its plan
//  is left, with the plan's name under its title. It never stands beside
//  another plan: opening one asks "Discard changes?" first, and so does a tap
//  on the map while such a page is still over its plan in the column.
//
//  A page with a person's profile open beside its list needs more room than is
//  left beside the plan on most iPads: for as long as the person is open the
//  plan steps aside, its name under the page's title, and it is back when they
//  are closed.
//

import SwiftUI

/// The pages open beside the plan in the Plans column, held by `PlansTabRoot` and opened by the plan (`PlanScreen`).
@Observable
@MainActor
final class PlansPagesBeside {
    /// A page opened from the plan, and the screens opened from it.
    struct Page: Identifiable {
        let id: Int
        let route: PlansRoute
        /// The plan it is about.
        let plan: String?
        fileprivate(set) var over: [PlansRoute] = []
    }

    /// The last one shows. Under it are only pages with changes that aren't saved.
    private(set) var stack: [Page] = []
    /// The tab has room for a page beside the column. Without it no page keeps the plan aside: one with a person still
    /// open asks again once there is room.
    var hasRoom = false {
        didSet { if !hasRoom { aside = nil } }
    }

    /// The plan in the column; nil while the list is there.
    private(set) var columnPlan: String?
    /// The plan whose chat is asked for again ("Message guests" on Today) while the plan is open without it: its screen
    /// opens the chat (`opensChatAskedAgain`).
    var chatAsked: String?
    /// Counts up when the chat is asked for while it is open: a profile opened from it closes, and the chat shows.
    private(set) var chatCalls = 0
    /// The page that has the plan's room too, a person open beside its list (`PlanPageRoom`).
    private var aside: Page.ID?
    /// The pages that said they hold changes that aren't saved (`tellsPlanPages(unsaved:)`).
    @ObservationIgnored private var unsaved: Set<Page.ID> = []
    /// So did the page on top of the column's own stack, pushed there before the screen got wide.
    @ObservationIgnored private var columnUnsaved = false
    @ObservationIgnored private var made = 0

    var isOpen: Bool {
        !stack.isEmpty
    }

    /// The plan is out of the way of the page that shows, which has the whole tab.
    var isPlanAside: Bool {
        hasRoom && aside != nil && aside == stack.last?.id
    }

    /// A page of `plan` opens here rather than over the plan in the column: beside it, or over its pages that cover it.
    func takes(pageOf plan: String) -> Bool {
        hasRoom || stack.last?.plan == plan
    }

    /// Opens a page beside what the column shows. One that is open already comes back to the front as it was, on its first
    /// screen; `again` makes it anew, for a link that brings news of it.
    func open(_ route: PlansRoute, beside column: [PlansRoute], again: Bool = false) {
        // What was being typed in the page it covers is no longer what the keyboard types in.
        if isOpen { Keyboard.close() }
        columnPlan = Self.plan(in: column)
        let plan = route.planOfPage ?? columnPlan
        let ofPlan = stack.filter { $0.plan == plan }
        let before = again ? nil : ofPlan.first { $0.route == route }
        var page = before ?? newPage(route, of: plan)
        // One of your posts being edited over it stays, too.
        if !isEditingPost(over: page) { page.over = [] }
        stack = ofPlan.filter { $0.route != route && isUnsaved($0) } + [page]
    }

    /// A screen over the page that shows, on its own stack: a plan tapped in its chat.
    func push(_ route: PlansRoute) {
        if isOpen { stack[stack.count - 1].over.append(route) }
    }

    func close() {
        if isOpen { stack = [] }
    }

    /// The column shows another plan, or the list: a page goes with its plan. One with changes that aren't saved stays
    /// beside the list, so the plan's own Back takes nothing typed with it.
    func columnChanged(to column: [PlansRoute]) {
        columnPlan = Self.plan(in: column)
        columnUnsaved = false
        if columnPlan == nil { chatAsked = nil }
        let left = stack.filter { columnPlan == nil ? isUnsaved($0) : $0.plan == columnPlan }
        if left.count != stack.count { stack = left }
    }

    /// Changes that aren't saved go when only the pages of `plan` stay (nil: none), or when the column shows something
    /// else. A phone's stack goes without a question, as its Back does.
    func losesChanges(keeping plan: String?, andColumn keepsColumn: Bool) -> Bool {
        stack.contains { $0.plan != plan && isUnsaved($0) } || (!keepsColumn && hasRoom && columnUnsaved)
    }

    /// A page beside the plan holds changes that aren't saved. Not one of your posts being edited over it: the tab, tapped
    /// again, asks about that one by itself, and only where something was changed.
    var holdsUnsavedPage: Bool {
        stack.contains { unsaved.contains($0.id) }
    }

    /// The chat of `plan` is what shows, whatever was opened from it: back to its messages.
    func callChat() {
        chatCalls += 1
        if !stack.isEmpty { stack[stack.count - 1].over = [] }
    }

    /// The plan that a stack of the column shows.
    static func plan(in column: [PlansRoute]) -> String? {
        column.compactMap(\.openedPlan).last
    }

    private func newPage(_ route: PlansRoute, of plan: String?) -> Page {
        made += 1
        return Page(id: made, route: route, plan: plan)
    }

    /// The page said so, or one of your posts is being edited over it.
    private func isUnsaved(_ page: Page) -> Bool {
        unsaved.contains(page.id) || isEditingPost(over: page)
    }

    private func isEditingPost(over page: Page) -> Bool {
        page.over.contains { route in
            if case .editPost = route { true } else { false }
        }
    }
}

// MARK: - What the page that is drawn tells and asks

private extension PlansPagesBeside {
    func tell(_ id: Page.ID, unsaved isUnsaved: Bool) {
        if isUnsaved { unsaved.insert(id) } else { unsaved.remove(id) }
    }

    func tell(_ id: Page.ID, needsPlansRoom: Bool) {
        if needsPlansRoom { aside = id } else if aside == id { aside = nil }
    }

    func tellColumn(unsaved isUnsaved: Bool) {
        columnUnsaved = isUnsaved
    }

    func over(_ id: Page.ID) -> [PlansRoute] {
        stack.first { $0.id == id }?.over ?? []
    }

    /// Another page is open over it.
    func isUnder(_ id: Page.ID) -> Bool {
        stack.dropLast().contains { $0.id == id }
    }

    /// What a page shows from now on: itself and the screens over it. Without itself it closes, wherever it is.
    func show(_ path: [PlansRoute], in id: Page.ID) {
        guard let index = stack.firstIndex(where: { $0.id == id }) else { return }
        if path.first == stack[index].route {
            stack[index].over = Array(path.dropFirst())
        } else {
            stack.remove(at: index)
        }
    }
}

/// What is in the column beside a plan's page, or under one that covers the list.
enum PlanPageNextTo {
    case itsPlan, theList
}

/// How wide a page beside the plan is, and with the plan out of the way.
struct PlanPageRoom {
    let beside: CGFloat
    let alone: CGFloat
    /// Has the plan step aside, or come back.
    var takesPlansRoom: @MainActor (Bool) -> Void = { _ in }
}

extension EnvironmentValues {
    /// Nil where the page is over the plan (pushed, or covering it): phones always.
    @Entry var planPageNextTo: PlanPageNextTo?
    /// Nil where the page isn't beside anything.
    @Entry var planPageRoom: PlanPageRoom?
    /// Takes whether the page holds changes that aren't saved. Nil where nothing asks about them.
    @Entry fileprivate var planPageUnsaved: (@MainActor (Bool) -> Void)?
}

extension View {
    /// The column's own stack: a plan on it opens its pages beside it.
    func plansColumn(_ pages: PlansPagesBeside) -> some View {
        environment(pages).environment(\.planPageUnsaved) { pages.tellColumn(unsaved: $0) }
    }

    /// Opens the plan's chat when it is asked for again (`PlansPagesBeside.chatAsked`), once the plan is read: its
    /// screen opens the chat by itself only the first time.
    func opensChatAskedAgain(for planId: String, isRead: Bool, open: @escaping @MainActor () -> Void) -> some View {
        modifier(PlanChatAskedAgain(planId: planId, isRead: isRead, open: open))
    }

    /// On a plan's page: whether it holds changes that aren't saved, so it stays under the next page and another plan
    /// asks before it goes (`PlansPagesBeside`).
    func tellsPlanPages(unsaved: Bool) -> some View {
        modifier(PlanPageUnsaved(isUnsaved: unsaved))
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

private struct PlanPageUnsaved: ViewModifier {
    let isUnsaved: Bool
    @Environment(\.planPageUnsaved) private var tell

    func body(content: Content) -> some View {
        content
            // Again on the way back from a screen over it: the column forgets with every push.
            .onAppear { tell?(isUnsaved) }
            .onChange(of: isUnsaved) { _, isUnsaved in tell?(isUnsaved) }
    }
}

// MARK: - The page

/// What a screen over a page beside the plan is made from (`pushedPage`): `path` reads the page under it and its room.
private struct ScreenBeside: Hashable {
    let route: PlansRoute
    let under: PlansRoute
    let beside: Bool
}

/// A page beside the plan, and the screens it pushes. Laid over the plan where there is no room for both, where
/// `PlansTabRoot` slides it in and out.
struct PlansPageBeside: View {
    /// A value, so it is still drawn while it slides away.
    let page: PlansPagesBeside.Page
    let pages: PlansPagesBeside
    /// Its room beside the plan; nil: it covers the plan.
    let room: PlanPageRoom?
    let onHost: (PlansHostStart?) -> Void
    /// How far a swipe from the left edge has moved it off the plan it covers.
    @State private var swipe: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var beside: Bool {
        room != nil
    }

    var body: some View {
        NavigationStack(path: pushed) {
            PlansDestination(route: page.route, path: path, onHost: onHost)
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                // From below the page's own bar, whose Back takes every tap on it.
                .overlayPreferenceValue(PlanListIsCovered.self, alignment: .leading) { isCovered in
                    if !beside, !isCovered { edgePull.padding(.top, Spacing.s16) }
                }
                .swipesBackFromEdge()
                .navigationDestination(for: PlansRoute.self) { route in
                    PlansDestination(route: route, path: path, onHost: onHost)
                        .pushedPage(ScreenBeside(route: route, under: page.route, beside: beside))
                        .readableColumn()
                }
        }
        .environment(\.plansListBesideMap, beside)
        .environment(\.planPageNextTo, nextTo)
        .environment(\.planPageRoom, room.map { room in
            PlanPageRoom(beside: room.beside, alone: room.alone) { pages.tell(page.id, needsPlansRoom: $0) }
        })
        .environment(\.planPageUnsaved) { pages.tell(page.id, unsaved: $0) }
        .environment(pages)
        .background(Theme.Color.appBg.ignoresSafeArea())
        .offset(x: beside ? 0 : swipe)
        .onChange(of: beside) { swipe = 0 }
        .accessibilityElement(children: .contain)
        .accessibilityAction(.escape) { path.wrappedValue.removeLast() }
        .accessibilityIdentifier("plansPageBeside")
        // Under another page it keeps everything, and nothing in it is reached.
        .disabled(pages.isUnder(page.id))
        .keysRest(while: pages.isUnder(page.id))
        .accessibilityHidden(pages.isUnder(page.id))
    }

    /// Covering the list (the Duo folded) it still says whose page it is, as beside the list.
    private var nextTo: PlanPageNextTo? {
        guard beside || pages.columnPlan != page.plan else { return nil }
        return pages.columnPlan == page.plan ? .itsPlan : .theList
    }

    /// Over the plan, the page goes back with a swipe from the left edge, as a pushed screen does. The screens over it
    /// have the stack's own.
    private var edgePull: some View {
        PlansListEdgePull { moved in
            swipe = moved
        } onEnd: { completes in
            withAnimation(reduceMotion ? nil : PlansListStow.animation) {
                if completes { pages.show([], in: page.id) }
                swipe = 0
            }
        }
    }

    /// The page and the screens over it. Over the plan it leaves as a pushed screen does; beside it, the map (or the page
    /// under it) is simply back.
    private var path: Binding<[PlansRoute]> {
        Binding(
            get: { [page.route] + pages.over(page.id) },
            set: { new in
                if new.first != page.route, !beside, !reduceMotion {
                    withAnimation(PlansListStow.animation) { pages.show(new, in: page.id) }
                } else {
                    pages.show(new, in: page.id)
                }
            }
        )
    }

    /// The screens over the page. Pushes go through `path`; a swipe back drops them off its end.
    private var pushed: Binding<[PlansRoute]> {
        Binding(
            get: { pages.over(page.id) },
            set: { pages.show([page.route] + $0, in: page.id) }
        )
    }
}
