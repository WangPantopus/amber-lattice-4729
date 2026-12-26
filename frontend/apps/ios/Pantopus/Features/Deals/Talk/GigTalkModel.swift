//
//  GigTalkModel.swift
//  Pantopus
//
//  One discussion (`docs/product/deal-agent/05-negotiation-contract.md`, section 5): read when it opens, when the app comes back,
//  when something on the task changes, after every step, and once the time to answer has passed. A step says which revision it
//  answers, so nobody can say yes to an offer they didn't see.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class GigTalkModel {
    typealias Control = GigTalkPage.Control

    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    /// Why something didn't go, at the top of the page.
    struct Notice: Equatable {
        let words: String
        var needsPayouts = false
    }

    enum Sheet: Identifiable {
        case offer(GigOfferModel)
        case item(ItemTalkOfferModel)
        case ask([GigTalkPoint])
        case answer(GigTalkPage.Question, GigTalkForm.Window?)

        var id: String {
            switch self {
            case .offer: "offer"
            case .item: "item"
            case .ask: "ask"
            case .answer: "answer"
            }
        }
    }

    let subject: TalkSubject
    let talkId: String
    private(set) var stage = Stage.reading
    private(set) var page: GigTalkPage?
    /// The step that is on its way.
    private(set) var busy: Control.Kind?
    /// After a step the next button takes the last one's place. For a second and a half none of them answers: a second press on
    /// "I like these terms" is never the tap that sends a bid.
    private(set) var isHeld = false
    var notice: Notice?
    var sheet: Sheet?
    var asking: Control?
    var toast: ToastMessage?
    /// Counts one's own steps that went through: the page goes to where it stands now.
    private(set) var stepped = 0

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let steps: GigTalkSteps
    @ObservationIgnored private var number = 0
    @ObservationIgnored private var hold: Task<Void, Never>?
    /// What the open sheet, or the open question, is about.
    @ObservationIgnored private var openedOn = 0
    /// Nobody could say whether the last step went through.
    @ObservationIgnored private var isUnsure = false

    static let holdTime: Duration = .milliseconds(1500)

    /// `toast`: what was just sent, where that opened it.
    init(about subject: TalkSubject, talkId: String, toast: ToastMessage? = nil, api: APIClient = .shared) {
        self.subject = subject
        self.talkId = talkId
        self.toast = toast
        self.api = api
        steps = GigTalkSteps(api: api)
    }

    var isItem: Bool {
        if case .listing = subject { true } else { false }
    }

    // MARK: Reading

    func read() async {
        number += 1
        let read = number
        if page == nil { stage = .reading }
        do {
            let fresh = try await lookUp()
            guard read == number else { return }
            take(fresh)
        } catch {
            guard read == number, !Task.isCancelled else { return }
            // What was there stays; its buttons ask the server anyway.
            if page == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    private func lookUp() async throws -> GigTalkPage {
        try await api.request(GigTalkEndpoints.page(on: subject, talkId: talkId))
    }

    private func take(_ fresh: GigTalkPage) {
        // An answer that was on its way before a newer one is older.
        if let page, fresh.revision < page.revision { return }
        let before = page
        page = fresh
        stage = .ready
        guard let before else { return }
        if before.revision != fresh.revision || before.controls.map(\.kind) != fresh.controls.map(\.kind) { holdButtons() }
        // What was read is what is answered: with a newer page a sheet about the older one closes.
        if busy == nil, fresh.revision != openedOn, sheet != nil || asking != nil {
            // It is one's own offer that turned up after all.
            if isUnsure, sheet != nil, fresh.steps.contains(where: { $0.mine && !$0.automatic && $0.revision > openedOn }) {
                stepped += 1
                return sent(GigTalkSteps.Went(page: fresh))
            }
            sheet = nil
            asking = nil
            notice = Notice(words: fresh.isLive ? DealWords.newerAnswer : DealWords.nothingSent)
        }
    }

    private func holdButtons() {
        isHeld = true
        hold?.cancel()
        hold = Task { [weak self] in
            try? await Task.sleep(for: Self.holdTime)
            if !Task.isCancelled { self?.isHeld = false }
        }
    }

    func follow() async {
        if case let .gig(id) = subject {
            await GigRoom.listen(id) { [weak self] in await self?.read() }
            return
        }
        // A listing has no room of its own: it is read again every minute, for as long as it is shown.
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(60))
            if !Task.isCancelled { await read() }
        }
    }

    /// Reads again right after the time to answer has passed.
    func readWhenDue() async {
        guard let due = DealTimes.date(page?.answerBy) else { return }
        let wait = due.timeIntervalSinceNow + 1
        guard wait > 0, wait < 24 * 3600 else { return }
        try? await Task.sleep(for: .seconds(wait))
        if !Task.isCancelled { await read() }
    }

    // MARK: Its buttons

    /// The buttons this app has, in the server's order.
    var controls: [Control] {
        (page?.controls ?? []).filter { $0.known != nil }
    }

    func mayTap(_ control: Control) -> Bool {
        control.enabled && busy == nil && !isHeld && NetworkMonitor.shared.isOnline
    }

    /// A tap: its question first where it has one.
    func tap(_ control: Control) {
        guard mayTap(control) else { return }
        openedOn = page?.revision ?? 0
        if question(for: control) == nil { run(control) } else { asking = control }
    }

    /// Asked before a step: the server's, or, for a seller's yes, the one every yes has.
    func question(for control: Control) -> AITakenCareRowDTO.Confirm? {
        if let confirm = control.confirm { return confirm }
        guard control.known == .accept, let name = page?.with.first else { return nil }
        return AITakenCareRowDTO.Confirm(
            title: "\(control.label.replacingOccurrences(of: "Accept ", with: "Accept \(name)\u{2019}s "))?",
            body: "Everyone else is told. \(name) still has to pay.",
            yes: "Accept",
            no: "Not yet"
        )
    }

    func run(_ control: Control) {
        guard let page, mayTap(control) else { return }
        notice = nil
        openedOn = page.revision
        switch control.known {
        case .agree: Task { await settle(.agree, as: .agree) }
        case .pass: Task { await settle(.pass, as: .pass) }
        case .takeOver: Task { await takeOver() }
        case .sendBid, .sendOffer: Task { await sendSettled(control) }
        case .accept: Task { await accept(control) }
        case .edit: edit(page)
        case .ask: if let points = page.canAsk, !points.isEmpty { sheet = .ask(points) }
        case .answer: if let question = page.question { Task { await answer(question, on: page) } }
        case .book, nil: break
        }
    }

    /// Once both offers are made the page has no form, and with it no word of the task's own time: the task says it.
    private func answer(_ question: GigTalkPage.Question, on page: GigTalkPage) async {
        var window = page.form?.window
        if window == nil, question.asksTime {
            busy = .answer
            let detail: GigDetailResponse? = try? await api.request(GigsEndpoints.detail(id: page.gigId))
            busy = nil
            window = detail.map { answer in
                GigTalkForm.Window(opensAt: answer.gig.timeWindowStart ?? answer.gig.scheduledStart, closesAt: answer.gig.timeWindowEnd)
            }
        }
        guard self.page?.revision == page.revision else { return }
        sheet = .answer(question, window)
    }

    private func edit(_ page: GigTalkPage) {
        if let form = page.form { sheet = .offer(offer(form, on: page)) }
        guard let form = page.itemForm, let listingId = page.listingId else { return }
        sheet = .item(ItemTalkOfferModel(
            listingId: listingId,
            about: .talk(talkId),
            form: form,
            heading: "Suggest a change to \(page.with.first)",
            table: table?.offer.map { DealRowDTO(label: "On the table", value: $0.priceLine) },
            isBuyer: !page.isSellers,
            api: api
        ))
    }

    private func offer(_ form: GigTalkForm, on page: GigTalkPage) -> GigOfferModel {
        let offer = table?.offer
        // "$85 · 10–11 AM".
        let price = offer?.priceLine.replacingOccurrences(of: " total", with: "")
        let hours = offer?.timeLine?.components(separatedBy: " · ").last
        return GigOfferModel(
            gigId: page.gigId,
            about: .talk(talkId),
            form: form,
            heading: "Suggest a change to \(page.with.first)",
            table: price.map { DealRowDTO(label: "On the table", value: [$0, hours].compactMap(\.self).joined(separator: " · ")) },
            isPoster: !page.isHelpers,
            api: api
        )
    }

    /// The step a yes is about.
    var table: GigTalkPage.Step? {
        page.flatMap { page in page.steps.first { $0.revision == page.onTable } }
    }

    // MARK: Its steps

    /// Sends one and takes the page it answers with. What it says is the caller's to show.
    func say(_ step: GigTalkEndpoints.Step, as kind: Control.Kind, _ body: GigTalkStepBody) async -> GigTalkSteps.Went {
        guard busy == nil else { return GigTalkSteps.Went(words: DealWords.notSent) }
        busy = kind
        defer { busy = nil }
        var body = body
        body.revision = page?.revision
        // A read that is on its way is about the page before this step.
        number += 1
        let went = await steps.send(
            body,
            to: { GigTalkEndpoints.say(step, on: self.subject, talkId: self.talkId, body: $0) },
            lookUp: { try await self.lookUp() }
        )
        isUnsure = went.words == DealWords.unsure
        if let page = went.page { take(page) }
        if went.words == nil { stepped += 1 }
        return went
    }

    /// From a sheet: it closes once the step went through, or when the page has moved on.
    func sent(_ went: GigTalkSteps.Went) {
        guard let words = went.words else {
            sheet = nil
            isUnsure = false
            toast = ToastMessage(text: "Sent to \(page?.with.first ?? "them").", kind: .success)
            return
        }
        if went.isStale { stale(words) }
    }

    /// The page has moved on: what it says now is read, under the reason.
    func stale(_ words: String) {
        sheet = nil
        notice = Notice(words: words)
        Task { await read() }
    }

    private func settle(_ step: GigTalkEndpoints.Step, as kind: Control.Kind) async {
        let went = await say(step, as: kind, GigTalkStepBody())
        if let words = went.words { notice = Notice(words: words, needsPayouts: went.needsPayouts) }
    }

    /// "I'll do this one by hand": Pantopus sends nothing more here.
    private func takeOver() async {
        guard busy == nil else { return }
        busy = .takeOver
        defer { busy = nil }
        number += 1
        do {
            let fresh: GigTalkPage = try await api.request(GigTalkEndpoints.takeOver(on: subject, talkId: talkId))
            take(fresh)
        } catch {
            let now = try? await lookUp()
            if let now { take(now) }
            guard let now, now.agent?.on != true else {
                notice = Notice(words: DealWords.refused(error) == nil ? DealWords.unsure : DealWords.words(for: error))
                return
            }
        }
        toast = ToastMessage(text: "It\u{2019}s yours now. Pantopus sends nothing more here.", kind: .success)
    }

    /// "Send $85 bid", "Send $385 offer": the settled terms, exactly as the server wrote them, on today's own route. Then the page is
    /// read again.
    private func sendSettled(_ control: Control) async {
        guard busy == nil, let send = page?.send, let endpoint = GigTalkEndpoints.send(on: subject, send) else { return }
        busy = control.known
        defer { busy = nil }
        number += 1
        do {
            _ = try await GigAdultAsk.send(endpoint, api: api, as: JSONValue.self)
            if let now = try? await lookUp() { take(now) } else { Task { await read() } }
        } catch {
            // Settled, and nothing left to send: it is there, and only the answer was lost.
            guard await went(error, if: { $0.state == "agreed" && $0.send == nil }) else { return }
        }
        if case let .gig(id) = subject { BidDraftStore.remove(for: id) }
        stepped += 1
        toast = ToastMessage(text: control.known == .sendBid ? "Bid sent." : "Offer sent.", kind: .success)
    }

    /// The seller's yes, to the offer that stands on this page and no other.
    private func accept(_ control: Control) async {
        guard busy == nil, case let .listing(id) = subject, let offerId = control.offerId else { return }
        busy = .accept
        defer { busy = nil }
        number += 1
        do {
            let _: ListingOfferResponse = try await GigAdultAsk.send(
                ListingOffersEndpoints.accept(listingId: id, offerId: offerId, termsKey: control.termsKey), api: api
            )
            if let now = try? await lookUp() { take(now) } else { Task { await read() } }
        } catch {
            guard await went(error, if: { $0.state == "committed" }) else { return }
        }
        stepped += 1
        toast = ToastMessage(text: "Accepted. Everyone else is told.", kind: .success)
    }

    /// What the page says after a step that isn't one of its own. True when it went, and only the answer was lost.
    private func went(_ error: any Error, if isDone: (GigTalkPage) -> Bool) async -> Bool {
        let now = try? await lookUp()
        if let now { take(now) }
        let isKnown = DealWords.refused(error) != nil
        if !isKnown, let now, isDone(now) { return true }
        notice = Notice(
            words: isKnown ? DealWords.words(for: error) : now == nil ? DealWords.unsure : DealWords.notSent,
            needsPayouts: DealWords.code(of: error) == "payout_onboarding_required"
        )
        return false
    }
}
