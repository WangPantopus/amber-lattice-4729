//
//  PlanListBesideProfile.swift
//  Pantopus
//
//  A plan's requests and "Who's coming" with a person's profile beside them
//  (the big screens build, founder 2026-12-20: "their big screens are there for
//  a reason"): the host reads who is asking with the request still in view.
//  The list has the whole page until a person is tapped, then narrows to a
//  phone-wide column, and has the page back when the profile is closed. Where
//  the two fit only without the plan (most iPads, the open iPhone Duo held
//  sideways, a side of its fold each) the plan steps aside while a person is
//  open. Where they don't fit at all (a phone, the open Duo held upright, a
//  narrow iPad window) the profile is pushed over the list as before. A page
//  made narrow with a profile open keeps it as it is, over the list, until its
//  Back. What the host can answer that person (`PlanPersonAnswer`) is at the
//  foot of their profile.
//

import SwiftUI

extension EnvironmentValues {
    /// The person whose profile is open beside this list, so their card or row shows it.
    @Entry var planPersonBeside: String?
    /// The person the arrow keys are on in this list, while nobody's profile is open beside it.
    @Entry var planPersonOnKeys: String?
    /// A person opened from this list is beside it with everything else staying as it is: a list of people to answer
    /// may open its first one by itself.
    @Entry var planPersonFitsBeside = false
}

/// What the host can answer the person whose profile is open beside a list: the list says it, and the foot of the profile
/// shows it.
struct PlanPersonAnswer {
    let person: String
    let name: String
    let isWorking: Bool
    /// The list is being read again: nobody on it can be answered until it is in.
    let isResting: Bool
    /// Why the last answer didn't go through. The list says it, too, but may be scrolled away from it.
    let error: String?
    let decline: @MainActor () -> Void
    let accept: @MainActor () -> Void

    struct Key: PreferenceKey {
        static var defaultValue: PlanPersonAnswer? {
            nil
        }

        static func reduce(value: inout PlanPersonAnswer?, nextValue: () -> PlanPersonAnswer?) {
            value = value ?? nextValue()
        }
    }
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
    /// The open Duo's fold where it runs down the page, once the plan is out of the way.
    @State private var hinge: PlaceHinge?
    /// How far a swipe from the left edge has moved the profile off the list it covers.
    @State private var swipe: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.planPageRoom) private var pageRoom

    var body: some View {
        if WideLayout.mayBeBigScreen {
            wide
        } else {
            people({ push($0) }, { _, _ in })
        }
    }

    private var wide: some View {
        // The plan's room is the page's at once, not a layout later.
        let room = needsPlansRoom ? pageRoom?.alone ?? width : width
        let list = ListBesideDetailWidth.list(in: room, hinge: hinge)
        let foldGap = ListBesideDetailWidth.foldGap(in: room, hinge: hinge)
        return people({ id in if hasRoom { person = id } else { push(id) } }, { leave($0, for: $1) })
            .environment(\.planPersonBeside, person)
            .environment(\.planPersonFitsBeside, hasRoom && !fitsOnlyAlone)
            .frame(width: person != nil && hasRoom ? list : nil)
            .allowsHitTesting(!isCovered)
            .keysRest(while: isCovered)
            .accessibilityHidden(isCovered)
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            // In one place, beside the list or over it, so a turn or a narrower window makes nothing in it anew.
            .overlayPreferenceValue(PlanPersonAnswer.Key.self, alignment: .trailing) { answer in
                if let person {
                    PlanPersonProfile(userId: person, path: $path, closes: hasRoom) { close() }
                        .id(person)
                        // Someone blocked here is off the list at once, with their Accept.
                        .environment(\.besideList, BesideList(
                            close: { close() },
                            itemChanged: { PlansStoreReads.changed(planId: planId) }
                        ))
                        .safeAreaInset(edge: .bottom, spacing: 0) {
                            if let answer, answer.person == person { PlanPersonAnswerBar(answer: answer) }
                        }
                        .frame(width: hasRoom ? max(0, room - list - foldGap) : room)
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
            .readsPlaceHinge($hinge)
            // Again on the way back from a screen over it, which may have had the plan back.
            .onAppear { pageRoom?.takesPlansRoom(needsPlansRoom) }
            .onChange(of: needsPlansRoom) { _, needs in pageRoom?.takesPlansRoom(needs) }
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
        allowed && (pageRoom?.alone ?? width) >= ListBesideDetailWidth.minimumScreenWidth
    }

    /// The two fit, but not beside the plan with the list at its usual width: beside an open side menu that would be four
    /// narrow columns.
    private var fitsOnlyAlone: Bool {
        hasRoom && (pageRoom?.beside ?? width) < 360 + ListBesideDetailWidth.minimumDetail
    }

    private var needsPlansRoom: Bool {
        person != nil && fitsOnlyAlone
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

/// Decline and Accept under a person's profile, for the request beside it.
private struct PlanPersonAnswerBar: View {
    let answer: PlanPersonAnswer
    /// Just opened: the buttons stand where the last person's were, and a second tap on those isn't meant for this one.
    @State private var isNew = true

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let error = answer.error {
                Text(error)
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("planPersonAnswerError")
            }
            HStack(spacing: Spacing.s3) {
                Button("Decline", action: answer.decline)
                    .planButton(.secondary)
                    .accessibilityLabel("Decline \(answer.name)")
                    .accessibilityIdentifier("planPersonDecline")
                Button(action: answer.accept) {
                    PlanButtonLabel(title: "Accept", kind: .primary, isLoading: answer.isWorking)
                }
                .planButton(.primary)
                .accessibilityLabel("Accept \(answer.name)")
                .accessibilityIdentifier("planPersonAccept")
            }
            .disabled(answer.isWorking)
            // Not `disabled`: that draws them at half strength, and the bar would blink with every profile.
            .allowsHitTesting(!answer.isResting && !isNew)
            .task(id: answer.person) {
                isNew = true
                try? await Task.sleep(nanoseconds: 700_000_000)
                if !Task.isCancelled { isNew = false }
            }
        }
        .padBottomActionWidth()
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
    }
}

extension View {
    /// On a list of people: the one whose profile opens or closes beside it stays in view while its cards go into fewer
    /// or more columns, and an iPad's arrow keys go through them, the open profile following. `people` are those with a
    /// profile, line by line as they lie on the page; `card` gives the id of their card or row.
    @ViewBuilder func keepsOpenPersonInView(
        columns: Int,
        people: [[String]],
        card: @escaping @MainActor (_ person: String) -> String?,
        open: @escaping @MainActor (_ person: String) -> Void
    ) -> some View {
        if WideLayout.mayBeBigScreen {
            modifier(PlanOpenPersonInView(columns: columns, people: people, card: card, open: open))
        } else {
            self
        }
    }
}

private struct PlanOpenPersonInView: ViewModifier {
    let columns: Int
    let people: [[String]]
    let card: @MainActor (String) -> String?
    let open: @MainActor (String) -> Void
    @Environment(\.planPersonBeside) private var person
    @State private var onKeys: String?

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content
                .environment(\.planPersonOnKeys, person == nil ? onKeys : nil)
                .arrowKeysMove(selection: selection(proxy), through: people, open: open)
                .onChange(of: columns) { show(person, proxy) }
                .onChange(of: person) { closed, person in
                    // Nobody is marked once it is closed: the arrows start at the top.
                    onKeys = nil
                    guard person == nil else { return show(person, proxy) }
                    Task {
                        // The list has its columns back a layout later.
                        try? await Task.sleep(nanoseconds: 50_000_000)
                        show(closed, proxy)
                    }
                }
        }
    }

    /// With a profile open the arrows open the next person's; else they mark who ↩ would open.
    private func selection(_ proxy: ScrollViewProxy) -> Binding<String?> {
        Binding(
            get: { person ?? onKeys },
            set: { next in
                guard person != nil, let next else {
                    onKeys = next
                    return show(next, proxy)
                }
                open(next)
            }
        )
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
