//
//  NeedsYouPage.swift
//  Pantopus
//
//  Everything that needs the person, behind Today's "2 more": the server's order under the server's headings ("Before
//  8:00", "Today"), one line about what can't wait. It is Today's own list (`NeedsYouNowModel`), so what is done on one
//  is done on the other. On a big screen the tapped one opens beside the list with its buttons
//  (`ListBesideDetail`); on a phone a tap opens the thing itself.
//

import SwiftUI

struct NeedsYouPage: View {
    let model: NeedsYouNowModel
    /// Nothing it opened lies over it.
    var isOnTop = true
    let onBack: () -> Void
    let onOpen: (NeedsYouThing) -> Void
    let onAct: (NeedsYouThing, NeedsYouAct) -> Void
    /// The one open beside the list. Nil until the person picks one: the first shows meanwhile.
    @State private var picked: String?
    /// The one that leads was opened beside the list by itself: a narrower screen goes back to the list.
    @State private var pickedItself = false
    /// The one whose buttons stand under its row, where nothing stands beside the list.
    @State private var unfolded: String?

    private var bar: TakenCareTopBar {
        TakenCareTopBar(title: NeedsYouSentences.title, subtitle: model.answer?.pageLine, onBack: onBack, titleScrolls: true)
    }

    var body: some View {
        ListBesideDetail(
            opened: Binding(get: { openedId }, set: { pick($0) }),
            hasRows: !model.things.isEmpty,
            isNew: model.things.isEmpty,
            list: { beside in
                VStack(spacing: Spacing.s0) {
                    bar
                    list(beside: beside)
                }
            },
            detail: { id in pane(id) },
            placeholder: {
                BesideListNote(
                    icon: .listChecks,
                    title: NeedsYouSentences.title,
                    line: NeedsYouSentences.pickOne,
                    identifier: "needsYou.besidePlaceholder"
                )
            }
        )
        .background(Theme.Color.appBg)
        // It covers Today, whose own updates rest meanwhile.
        .task { if !model.isRecent { await model.load(.shown) } }
        .refreshesOnStoreChange { await model.load(.changed) }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .needsYouToasts(model, isOnTop: isOnTop)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("needsYou.page")
    }

    /// Only a big screen opens one here; on a phone nothing is ever open beside the list.
    private var openedId: String? {
        guard let picked else { return nil }
        return model.things.contains { $0.id == picked } ? picked : nil
    }

    private struct Group: Identifiable {
        let title: String?
        var things: [NeedsYouThing]

        var id: String {
            things.first?.id ?? title ?? ""
        }
    }

    /// The server's headings in the server's order.
    private var groups: [Group] {
        model.things.reduce(into: []) { groups, thing in
            if groups.last?.title == thing.group, !groups.isEmpty {
                groups[groups.count - 1].things.append(thing)
            } else {
                groups.append(Group(title: thing.group, things: [thing]))
            }
        }
    }

    private func list(beside: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                bar.scrolling
                if model.things.isEmpty { nothing }
                ForEach(groups) { group in
                    if let title = group.title {
                        Text(title)
                            .scaledFont(15, weight: .semibold)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .accessibilityAddTraits(.isHeader)
                            .padding(.horizontal, 2)
                            .padding(.top, Spacing.s5)
                            .padding(.bottom, 10)
                    }
                    PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                        ForEach(group.things) { thing in
                            if thing.id != group.things.first?.id { TakenCareDivider() }
                            NeedsYouRow(
                                thing: thing,
                                isOpen: beside && openedId == thing.id,
                                unfolding: beside ? nil : model.unfolding(thing, in: $unfolded, onAct: onAct)
                            ) {
                                guard !model.hasJustChanged else { return }
                                if beside { pick(thing.id) } else { onOpen(thing) }
                            }
                        }
                    }
                    .padding(.top, group.title == nil ? Spacing.s4 : 0)
                }
                if model.isMissingSome { NeedsYouMissingSome(model: model).padding(.top, Spacing.s4) }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s10)
        }
        .refreshable { await model.load(.shown) }
        .onChange(of: SideState(isBeside: beside, opened: openedId, waits: model.finishing != nil), initial: true) { _, side in
            if side.isBeside, side.opened == nil, !side.waits {
                // The one whose buttons were showing, else the first; the next once one is done and its Undo time is over.
                let shown = model.things.contains { $0.id == unfolded } ? unfolded : nil
                picked = shown ?? model.lead?.id
                pickedItself = shown == nil
            } else if !side.isBeside, pickedItself {
                picked = nil
            }
        }
    }

    /// What decides whether the side beside the list opens something by itself.
    private struct SideState: Equatable {
        let isBeside: Bool
        let opened: String?
        /// One was just marked done, and Undo can still bring it back.
        let waits: Bool
    }

    private func pick(_ id: String?) {
        picked = id
        pickedItself = false
    }

    /// The last one was done here.
    @ViewBuilder private var nothing: some View {
        if let quiet = model.quiet {
            NeedsYouQuietCard(words: quiet)
                .padding(.top, Spacing.s4)
        } else if let problem = model.problem {
            NeedsYouUnreadCard(words: problem, isTrying: model.isReading) { Task { await model.load(.shown) } }
                .padding(.top, Spacing.s4)
        } else if let elsewhere = model.elsewhere {
            NeedsYouElsewhereCard(words: elsewhere)
                .padding(.top, Spacing.s4)
        } else if model.isWaitingForAnswer {
            NeedsYouSkeleton()
                .padding(.top, Spacing.s4)
        }
    }

    @ViewBuilder
    private func pane(_ id: String) -> some View {
        if let thing = model.things.first(where: { $0.id == id }) {
            let bar = TakenCareTopBar(title: thing.title, onBack: { pick(nil) }, titleScrolls: true)
            VStack(spacing: Spacing.s0) {
                bar
                ScrollView {
                    bar.scrolling
                        .padding(.horizontal, Spacing.s4)
                    PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                        NeedsYouLead(
                            thing: thing,
                            isNamedAbove: true,
                            busyAct: model.busyAct(of: thing),
                            canSend: NetworkMonitor.shared.isOnline,
                            onOpen: { onOpen(thing) },
                            onAct: { onAct(thing, $0) }
                        )
                    }
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, Spacing.s4)
                    .padding(.bottom, Spacing.s10)
                }
            }
            .background(Theme.Color.appBg)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("needsYou.pane")
        }
    }
}

extension View {
    /// "Done" with its Undo, and what a button's request came to, at the bottom of the page that shows the list.
    /// `isOnTop`: no page over it shows the same list and asks the same question.
    func needsYouToasts(_ model: NeedsYouNowModel, isOnTop: Bool) -> some View {
        modifier(NeedsYouToasts(model: model, isOnTop: isOnTop))
    }
}

private struct NeedsYouToasts: ViewModifier {
    @Bindable var model: NeedsYouNowModel
    let isOnTop: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottom) {
                Group {
                    if model.finishing != nil {
                        ToastView(
                            message: ToastMessage(text: NeedsYouSentences.done, kind: .success),
                            action: ToastAction(title: NeedsYouSentences.undo, accessibilityIdentifier: "needsYou.undo") { model.undo() }
                        )
                    } else if let toast = model.toast {
                        ToastView(message: toast)
                            .dismissToast(after: toast) { model.toast = nil }
                    }
                }
                .padding(.bottom, Spacing.s6)
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            }
            .tellsGroup(Binding(get: { isOnTop ? model.telling : nil }, set: { model.telling = $0 })) {
                Task { await model.load(.shown) }
            }
            .alert(
                model.lettingGo.flatMap { TableMoves.question(for: .letGo, isOffer: $0.isOffer)?.title } ?? "",
                isPresented: Binding(get: { isOnTop && model.lettingGo != nil }, set: { if !$0 { model.lettingGo = nil } }),
                presenting: model.lettingGo
            ) { asked in
                let words = TableMoves.question(for: .letGo, isOffer: asked.isOffer)
                Button(words?.yes ?? "", role: asked.isOffer ? nil : .destructive) {
                    guard !TableMoves.isTooSoon(after: asked.askedAt) else { return }
                    Task { await model.answerTable(asked.thing, asked.act, .letGo, requestId: asked.requestId) }
                }
                Button(words?.no ?? "", role: .cancel) {}
            }
            // The plan page's own question before it takes someone out ("Can't make it?").
            .alert(
                "Can\u{2019}t make it?",
                isPresented: Binding(get: { isOnTop && model.leaving != nil }, set: { if !$0 { model.leaving = nil } }),
                presenting: model.leaving
            ) { leaving in
                Button("Cancel", role: .cancel) {}
                Button("I can\u{2019}t make it", role: .destructive) {
                    Task { await model.answerStillComing(leaving.thing, leaving.act, planId: leaving.planId, coming: false) }
                }
            } message: { _ in
                Text("We\u{2019}ll tell the host, and your spot goes to the next person waiting. "
                    + "You\u{2019}ll lose the exact place, the note and the chat.")
            }
            .animation(.easeInOut(duration: 0.2), value: model.finishing)
            .animation(.easeInOut(duration: 0.2), value: model.toast)
    }
}
