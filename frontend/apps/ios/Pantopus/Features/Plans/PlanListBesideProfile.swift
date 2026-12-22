//
//  PlanListBesideProfile.swift
//  Pantopus
//
//  A plan's requests and "Who's coming" with a person's profile beside them
//  (the big screens build, founder 2026-12-20: "their big screens are there for
//  a reason"): the host reads who is asking with the request still in view.
//  The list has the whole page until a person is tapped, then narrows to a
//  phone-wide column, and has the page back when the profile is closed. Where
//  the two don't fit (a phone, the open iPhone Duo, a narrow iPad window) the
//  profile is pushed over the list as before. A page made narrow with a
//  profile open keeps it as it is, over the list, until its Back.
//

import SwiftUI

extension EnvironmentValues {
    /// The person whose profile is open beside this list, so their card or row shows it.
    @Entry var planPersonBeside: String?
}

struct PlanListBesideProfile<People: View>: View {
    let planId: String
    @Binding var path: [PlansRoute]
    /// The list. It is told how to open a person's profile, and how to say that a person was answered or taken off: if
    /// theirs is the one open, the next person's takes its place, or the list has the page back.
    @ViewBuilder let people: (
        _ open: @escaping (String) -> Void,
        _ left: @escaping (_ person: String, _ next: String?) -> Void
    ) -> People

    @State private var person: String?
    @State private var width: CGFloat = 0
    /// How far a swipe from the left edge has moved the profile off the list it covers.
    @State private var swipe: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if WideLayout.mayBeBigScreen {
            wide
        } else {
            people({ push($0) }, { _, _ in })
        }
    }

    private var wide: some View {
        let list = ListBesideDetailWidth.list(in: width, hinge: nil)
        return people({ id in if hasRoom { person = id } else { push(id) } }, { leave($0, for: $1) })
            .environment(\.planPersonBeside, person)
            .frame(width: person != nil && hasRoom ? list : nil)
            .allowsHitTesting(!isCovered)
            .keysRest(while: isCovered)
            .accessibilityHidden(isCovered)
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            // In one place, beside the list or over it, so a turn or a narrower window makes nothing in it anew.
            .overlay(alignment: .trailing) {
                if let person {
                    PlanPersonProfile(userId: person, path: $path, closes: hasRoom) { close() }
                        .id(person)
                        // Someone blocked here is off the list at once, with their Accept.
                        .environment(\.besideList, BesideList(
                            close: { close() },
                            itemChanged: { PlansStoreReads.changed(planId: planId) }
                        ))
                        .frame(width: hasRoom ? max(0, width - list) : width)
                        .background(Theme.Color.appBg)
                        .overlay(alignment: .leading) {
                            if hasRoom {
                                Rectangle().fill(Theme.Color.appBorder).frame(width: 1).ignoresSafeArea()
                            } else {
                                // From below its bar, whose Back takes every tap on it.
                                edgePull.padding(.top, Spacing.s16)
                            }
                        }
                        .offset(x: hasRoom ? 0 : swipe)
                        .accessibilityElement(children: .contain)
                        .accessibilityAction(.escape) { close() }
                        .accessibilityIdentifier("planPersonBeside")
                        .transition(hasRoom ? .identity : .move(edge: .trailing))
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            // Over the list, a swipe back takes the profile away and leaves the list.
            .swipeBackDisabled(isCovered, onlyStepsBack: true)
            .preference(key: PlanListIsCovered.self, value: isCovered)
            // The list's cards and the profile take the page's whole width, not the reading column's.
            .readableColumnWidens(from: allowed ? ListBesideDetailWidth.minimumScreenWidth : .infinity)
    }

    private var edgePull: some View {
        PlansListEdgePull { moved in
            swipe = moved
        } onEnd: { completes in
            if completes { close() } else { withAnimation(leaving) { swipe = 0 } }
        }
    }

    /// Over the list it leaves as a pushed screen does; beside it, the list simply has the page back.
    private func close() {
        withAnimation(leaving) {
            person = nil
            swipe = 0
        }
    }

    private func leave(_ id: String, for next: String?) {
        guard person == id else { return }
        if let next, hasRoom { person = next } else { close() }
    }

    private var leaving: Animation? {
        hasRoom || reduceMotion ? nil : PlansListStow.animation
    }

    private var allowed: Bool {
        WideLayout.isBigScreen && !typeSize.isAccessibilitySize
    }

    private var hasRoom: Bool {
        allowed && width >= ListBesideDetailWidth.minimumScreenWidth
    }

    /// The profile is over the list: the page was made too narrow for both while it was open.
    private var isCovered: Bool {
        person != nil && !hasRoom
    }

    private func push(_ id: String) {
        path.append(.profile(userId: id))
    }
}

/// A profile covers this page's list, so a swipe from the left edge is the profile's.
struct PlanListIsCovered: PreferenceKey {
    static let defaultValue = false

    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value || nextValue()
    }
}

extension View {
    /// On the list: the person whose profile opens or closes beside it stays in view while its cards go into fewer or
    /// more columns. `card` gives the id of their card or row.
    @ViewBuilder func keepsOpenPersonInView(
        columns: Int,
        card: @escaping @MainActor (_ person: String) -> String?
    ) -> some View {
        if WideLayout.mayBeBigScreen {
            modifier(PlanOpenPersonInView(columns: columns, card: card))
        } else {
            self
        }
    }
}

private struct PlanOpenPersonInView: ViewModifier {
    let columns: Int
    let card: @MainActor (String) -> String?
    @Environment(\.planPersonBeside) private var person

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content
                .onChange(of: columns) { show(person, proxy) }
                .onChange(of: person) { closed, person in
                    guard person == nil else { return }
                    Task {
                        // The list has its columns back a layout later.
                        try? await Task.sleep(nanoseconds: 50_000_000)
                        show(closed, proxy)
                    }
                }
        }
    }

    /// Moves the list only as far as their card needs.
    private func show(_ person: String?, _ proxy: ScrollViewProxy) {
        if let person, let id = card(person) { proxy.scrollTo(id) }
    }
}

/// A person's profile in Plans: pushed over the page, or beside the list it was opened from (`closes`: an X instead of
/// Back).
struct PlanPersonProfile: View {
    let userId: String
    @Binding var path: [PlansRoute]
    var closes = false
    let onBack: @MainActor () -> Void

    var body: some View {
        PublicProfileView(
            userId: userId,
            onBack: onBack,
            onOpenMessages: { profile in path.append(.chat(.directMessage(with: profile))) },
            onOpenProfile: { otherId in path.append(.profile(userId: otherId)) },
            onOpenPost: { postId in path.append(.post(postId: postId)) },
            onClose: closes ? onBack : nil
        )
        .toolbar(.hidden, for: .navigationBar)
    }
}
