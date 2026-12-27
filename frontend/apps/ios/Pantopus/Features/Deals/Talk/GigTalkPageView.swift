//
//  GigTalkPageView.swift
//  Pantopus
//
//  A discussion, as one of its two people reads it (`docs/product/deal-agent/06-six-screens.html`, 19, 20 and 27): who, where it
//  stands, what was offered before, the offer on the table whole, what it comes to for them, then the buttons. The buttons
//  come after all of it and are never pinned over it, so a yes is never to a price alone. Nothing is booked here.
//

import SwiftUI

/// Where a discussion's own ways out lead: what opened it knows.
struct GigTalkPlaces {
    let onBack: @MainActor () -> Void
    let onOpenProfile: @MainActor (String) -> Void
    let onOpenTask: @MainActor () -> Void
    /// Compare bids, on one of them where it is named.
    let onOpenBids: @MainActor (String?) -> Void
    /// Something was said here: a list beside it reads again.
    var onChanged: @MainActor () -> Void = {}
}

struct GigTalkPageView: View {
    @State private var model: GigTalkModel
    @State private var showsEarlier = false
    private let places: GigTalkPlaces
    @Environment(\.isOpenedBesideList) private var isBeside
    @Environment(\.scenePhase) private var scenePhase

    /// From this many earlier steps on, they fold into one row.
    private static let foldFrom = 3
    private static let top = "talk.top"

    init(model: GigTalkModel, places: GigTalkPlaces) {
        _model = State(initialValue: model)
        self.places = places
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if !isBeside { DealTopBar(title: model.page?.title ?? "Terms for discussion", onBack: places.onBack) }
            ScrollViewReader { proxy in
                ScrollView {
                    content
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, isBeside ? Spacing.s5 : Spacing.s1)
                        .padding(.bottom, Spacing.s8)
                        .id(Self.top)
                }
                .refreshable { await model.read() }
                .onChange(of: model.stepped) { goToTop(proxy, saying: model.page?.status.line) }
                .onChange(of: model.notice) { _, notice in if let notice { goToTop(proxy, saying: notice.words) } }
            }
            .overlay(alignment: .bottom) { toast }
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline && !isBeside)
        .task { await model.read() }
        .task { await model.follow() }
        .task(id: model.page?.answerBy) { await model.readWhenDue() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.read() } } }
        // Also when only its buttons changed: a settled bid that was sent moves no revision.
        .onChange(of: model.page.map { [String($0.revision), $0.state] + $0.controls.map(\.kind) }) { before, _ in
            if before != nil { places.onChanged() }
        }
        .onChange(of: model.stepped) { places.onChanged() }
        .modifier(GigTalkSheets(model: model))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("talk")
    }

    /// Where it stands now is at the top: the button that was tapped may be gone.
    private func goToTop(_ proxy: ScrollViewProxy, saying words: String?) {
        withAnimation(.easeInOut(duration: 0.3)) { proxy.scrollTo(Self.top, anchor: .top) }
        if let words { AccessibilityNotification.Announcement(words).post() }
    }

    @ViewBuilder private var toast: some View {
        if let message = model.toast {
            ToastView(message: message)
                .padding(.bottom, Spacing.s3)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message) { model.toast = nil }
                .accessibilityIdentifier("talk.toast")
        }
    }

    @ViewBuilder private var content: some View {
        switch model.stage {
        case .reading:
            DealSkeleton(rows: 5)
        case let .unread(words):
            VStack(spacing: Spacing.s3) {
                DealUnread(words: words) { await model.read() }
                if words == DealWords.gone {
                    DealNote(text: "It has ended, or it\u{2019}s between other people.").multilineTextAlignment(.center)
                    TakenCareWideButton(
                        title: model.isItem ? "See the listing" : "See the task", identifier: "talk.task", action: places.onOpenTask
                    )
                }
            }
            .padding(.top, Spacing.s16)
        case .ready:
            if let page = model.page { said(page) }
        }
    }

    private func said(_ page: GigTalkPage) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            GigTalkHead(page: page, onOpenProfile: places.onOpenProfile)
            if let words = DealTimes.note(zone: page.timeZone, place: page.listingId == nil ? "the task" : "the item") {
                DealNote(text: words).accessibilityIdentifier("talk.clock")
            }
            if let notice = model.notice { GigTalkNotice(notice: notice) }
            history(page)
            if let question = page.question { GigTalkQuestionCard(question: question, name: page.with.first) }
            own(page)
            if let line = page.turns?.line { DealNote(text: line).accessibilityIdentifier("talk.turns") }
            // Read before the offer goes out: it says exactly what stands above.
            if let line = page.send?.review?.note { DealNote(text: line).accessibilityIdentifier("talk.review") }
            if let note = page.note { DealNote(text: note).accessibilityIdentifier("talk.note") }
            GigTalkButtons(model: model) { control in
                if control.known == .book { places.onOpenBids(Self.bidId(in: control.link)) } else { model.tap(control) }
            }
            if !page.isLive { wayBack(page) }
        }
    }

    /// What was offered before, the offer on the table, and what was said of it since.
    @ViewBuilder
    private func history(_ page: GigTalkPage) -> some View {
        let earlier = page.steps.filter { $0.revision < page.onTable }
        let later = page.steps.filter { $0.revision > page.onTable && !($0.kind == "question" && page.question != nil) }
        if earlier.count >= Self.foldFrom {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DealRow(label: "\(earlier.count) earlier steps", value: "", opens: true, isOpen: showsEarlier, identifier: "talk.earlier") {
                    withAnimation(.easeInOut(duration: 0.2)) { showsEarlier.toggle() }
                }
            }
        }
        if earlier.count < Self.foldFrom || showsEarlier {
            ForEach(earlier, id: \.revision) { GigTalkStepRow(step: $0, why: why(page, at: $0.revision)) }
        }
        if let table = model.table, let offer = table.offer {
            GigTalkOfferCard(
                by: table.by,
                isAutomatic: table.automatic,
                when: table.whenLine,
                title: table.kind == "answer" ? table.title : nil,
                offer: offer,
                why: why(page, at: table.revision),
                isOpen: page.isLive
            )
        }
        ForEach(later, id: \.revision) { GigTalkStepRow(step: $0, why: why(page, at: $0.revision)) }
    }

    private func why(_ page: GigTalkPage, at revision: Int) -> [String] {
        (page.agent?.why ?? []).filter { $0.revision == revision }.map(\.line)
    }

    /// What only the reader has: what it comes to, and what their own Pantopus does here.
    @ViewBuilder
    private func own(_ page: GigTalkPage) -> some View {
        if let money = page.money { GigTalkMoneyRows(money: money) }
        let shown = Set(page.steps.map(\.revision))
        let loose = (page.agent?.why ?? []).filter { $0.revision.map(shown.contains) != true }.map(\.line)
        // While Pantopus acts here, that stands at the top.
        let lines = loose + [page.agent?.on == true ? nil : page.agent?.line].compactMap(\.self)
        if !lines.isEmpty {
            if page.money == nil { DealOverline(text: "Only you see this") }
            DealNote(text: lines.joined(separator: " ")).accessibilityIdentifier("talk.agent")
        }
    }

    @ViewBuilder
    private func wayBack(_ page: GigTalkPage) -> some View {
        // Once it is booked, the task itself says what comes next.
        if page.listingId != nil {
            if page.isSellers, DealItemsFlags.shared.isOn {
                TakenCareWideButton(title: "See your offers", identifier: "talk.offers") { places.onOpenBids(nil) }
            } else {
                TakenCareWideButton(title: "See the listing", identifier: "talk.listing", action: places.onOpenTask)
            }
        } else if !page.isHelpers, page.state != "committed", GigScopeFlags.shared.isOn {
            TakenCareWideButton(title: "Compare bids", identifier: "talk.bids") { places.onOpenBids(nil) }
        } else {
            TakenCareWideButton(title: "See the task", identifier: "talk.task", action: places.onOpenTask)
        }
    }

    /// `pantopus://gigs/{id}/bids/{bidId}`.
    private static func bidId(in link: String?) -> String? {
        let parts = (link ?? "").split(separator: "/").map(String.init)
        guard let at = parts.firstIndex(of: "bids"), parts.indices.contains(at + 1) else { return nil }
        return parts[at + 1]
    }
}

/// The other person, and where it stands.
private struct GigTalkHead: View {
    let page: GigTalkPage
    let onOpenProfile: @MainActor (String) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                if !typeSize.isAccessibilitySize { BidderFace(person: page.with, size: 46) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(page.with.name)
                        .scaledFont(19, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    if let line = page.isHelpers ? "Posted this task" : page.listingId == nil ? page.with.ratingLine : nil {
                        Text(line)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .accessibilityLabel(DealWords.spoken(rating: line))
                    }
                    if let badges = page.with.badges, !badges.isEmpty {
                        Text(badges.joined(separator: " · ").dotsStay)
                            .scaledFont(13, weight: .semibold)
                            .foregroundStyle(Theme.Color.success)
                    }
                    if typeSize.isAccessibilitySize { profile }
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                if !typeSize.isAccessibilitySize { profile }
            }
            VStack(alignment: .leading, spacing: 1) {
                // The server's word for where it stands; an older one only had its label.
                if let badge = page.badge {
                    DealBadgeLabel(badge: badge).padding(.bottom, 2)
                } else {
                    DealOverline(text: page.status.label, isHeader: false)
                }
                Text(page.status.line)
                    .scaledFont(16)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("talk.status")
            // "Your answer." alone would read as if nobody else gave it.
            if let agent = page.agent, agent.on, let line = agent.line {
                GigTalkWhy(lines: [line])
            }
        }
    }

    @ViewBuilder private var profile: some View {
        if let userId = page.with.userId {
            Button { onOpenProfile(userId) } label: {
                Text("View profile")
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityHint(page.with.name)
            .accessibilityIdentifier("talk.profile")
        }
    }
}

/// Why something didn't go.
private struct GigTalkNotice: View {
    let notice: GigTalkModel.Notice

    var body: some View {
        DealCard(title: notice.words, tone: .warning, identifier: "talk.notice")
        if notice.needsPayouts {
            DecisionButton(act: Decision.Act(id: "wallet", title: "Go to Wallet", style: .outlined)) {
                DeepLinkRouter.shared.handle(path: "/settings/payments")
            }
            .accessibilityIdentifier("talk.wallet")
        }
    }
}

/// A question that waits for the reader, large under the offer it is about.
private struct GigTalkQuestionCard: View {
    let question: GigTalkPage.Question
    let name: String

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("\(name) asks").scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
            Text(question.line).scaledFont(20, weight: .bold).foregroundStyle(Theme.Color.appText)
            Text("Your answer completes the offer.").scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s4)
        .background(Theme.Color.primary50, in: shape)
        .overlay(shape.strokeBorder(Theme.Color.primary600, lineWidth: 2))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("talk.question")
    }
}

/// The buttons, in the server's order, under the whole offer.
private struct GigTalkButtons: View {
    let model: GigTalkModel
    let onTap: (GigTalkPage.Control) -> Void

    private var main: GigTalkPage.Control? {
        model.controls.first { $0.style == "filled" }
    }

    /// The other ways to answer; ending it, and doing it by hand, stand last and quiet.
    private var answers: [GigTalkPage.Control] {
        model.controls.filter { $0 != main && [.edit, .ask].contains($0.known) }
    }

    private var quiet: [GigTalkPage.Control] {
        model.controls.filter { $0 != main && ![.edit, .ask].contains($0.known) }
    }

    var body: some View {
        VStack(spacing: 10) {
            if !model.controls.isEmpty, !NetworkMonitor.shared.isOnline {
                DealCard(title: DealWords.offline, tone: .warning, identifier: "talk.offline")
            }
            if let main {
                DecisionButton(act: Decision.Act(
                    id: main.kind,
                    title: main.label,
                    style: .filled,
                    isBusy: model.busy == main.known,
                    isEnabled: model.mayTap(main) || model.busy == main.known
                )) { onTap(main) }
                    .disabled(!model.mayTap(main))
                    .accessibilityHint(main.why ?? "")
                    .accessibilityIdentifier("talk.control.\(main.kind)")
                if !main.enabled, let why = main.why {
                    Text(why)
                        .scaledFont(14, weight: .medium)
                        .foregroundStyle(Theme.Color.warning)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity)
                        .accessibilityIdentifier("talk.why-not")
                }
            }
            ForEach(answers) { control in
                TakenCareWideButton(
                    title: control.label, isEnabled: model.mayTap(control), identifier: "talk.control.\(control.kind)"
                ) { onTap(control) }
            }
            ForEach(quiet) { control in
                DealQuietButton(
                    act: DealAct(
                        title: control.label,
                        isBusy: model.busy == control.known,
                        isDestructive: control.style == "destructive",
                        identifier: "talk.control.\(control.kind)"
                    ) { onTap(control) },
                    rests: !model.mayTap(control)
                )
            }
        }
        .padding(.top, Spacing.s1)
        .padBottomActionWidth()
        .frame(maxWidth: .infinity)
    }
}

/// What a discussion asks and opens over itself.
private struct GigTalkSheets: ViewModifier {
    @Bindable var model: GigTalkModel

    private var asked: AITakenCareRowDTO.Confirm? {
        model.asking.flatMap(model.question(for:))
    }

    func body(content: Content) -> some View {
        content
            .alert(
                asked?.title ?? "",
                isPresented: Binding(get: { model.asking != nil }, set: { if !$0 { model.asking = nil } }),
                presenting: model.asking
            ) { control in
                Button(asked?.yes ?? control.label, role: control.style == "destructive" ? .destructive : nil) {
                    model.run(control)
                }
                Button(asked?.no ?? "Not now", role: .cancel) {}
            } message: { _ in
                if let body = asked?.body, !body.isEmpty { Text(body) }
            }
            .sheet(item: $model.sheet) { sheet in
                switch sheet {
                case let .offer(offer):
                    GigOfferSheet(
                        model: offer,
                        onSend: { terms in await said(.offer, .edit, GigTalkStepBody(terms: terms)) },
                        onStale: { model.stale($0) },
                        onClose: { model.sheet = nil }
                    )
                case let .item(offer):
                    ItemTalkOfferSheet(
                        model: offer,
                        onSend: { terms in await said(.offer, .edit, GigTalkStepBody(itemTerms: terms)) },
                        onStale: { model.stale($0) },
                        onClose: { model.sheet = nil }
                    )
                case let .ask(points):
                    GigAskSheet(
                        name: model.page?.with.first ?? "",
                        line: askLine(points.count),
                        points: points,
                        onSend: { about in await said(.ask, .ask, GigTalkStepBody(about: about)) },
                        onClose: { model.sheet = nil }
                    )
                case let .answer(question, window):
                    GigAnswerSheet(
                        question: question,
                        title: model.page?.title ?? "",
                        price: price,
                        takes: model.page?.form?.terms.durationMinutes,
                        window: window,
                        zone: model.page?.timeZone,
                        onSend: { reply in await said(.answer, .answer, GigTalkStepBody(answer: reply)) },
                        onClose: { model.sheet = nil }
                    )
                }
            }
    }

    private func said(
        _ step: GigTalkEndpoints.Step, _ kind: GigTalkPage.Control.Kind, _ body: GigTalkStepBody
    ) async -> GigTalkSteps.Went {
        let went = await model.say(step, as: kind, body)
        model.sent(went)
        return went
    }

    /// "$70", of the offer on the table.
    private var price: String {
        model.table?.offer?.priceLine.replacingOccurrences(of: " total", with: "") ?? ""
    }

    private func askLine(_ count: Int) -> String {
        "\(model.page?.with.first ?? "")\u{2019}s \(price) offer doesn\u{2019}t say \(count == 1 ? "this" : "these") yet."
    }
}
