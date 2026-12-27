//
//  TakenCareOfViewModel.swift
//  Pantopus
//
//  "Taken care of" (`docs/product/autopilot-v2/10-first-part-contract.md`, sections 4 and 5): what Pantopus does for the
//  person, what it did, what is off, and Pause all. One answer holds the page and the page about each thing. The changes
//  are the requests "What Pantopus does for you" and "What Pantopus remembers" send already; after each the page is read
//  again.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class TakenCareOfViewModel {
    /// A button waiting for its question to be answered.
    struct Asking: Equatable {
        let control: AITakenCareRowDTO.Control
        let words: AITakenCareRowDTO.Confirm
        /// The café was faster than "Take it back": the table is let go instead.
        var move: TableMove?
        let askedAt = Date()
    }

    private(set) var page: AITakenCareOfResponse?
    /// Nothing to show, and it couldn't be read.
    private(set) var couldNotRead = false
    private(set) var isReading = false
    /// Pause all or Resume is on its way.
    private(set) var isTurning = false
    /// The button on its way, by what it is about.
    private(set) var busy: String?
    /// The message to a plan's group, while its sheet is open.
    var telling: PlanTellAsk? {
        didSet {
            if oldValue != nil, telling == nil { closedAt = Date() }
        }
    }

    var asking: Asking? {
        didSet {
            if oldValue != nil, asking == nil { closedAt = Date() }
        }
    }

    var asksToPause = false {
        didSet {
            if oldValue, !asksToPause { closedAt = Date() }
        }
    }

    /// Something was turned on while everything is paused.
    var asksToResume = false {
        didSet {
            if oldValue, !asksToResume { closedAt = Date() }
        }
    }

    /// The question before Pause all for someone with deals: what stops, and what doesn't.
    var showsPause = false {
        didSet {
            if oldValue, !showsPause {
                closedAt = Date()
                pauseFailed = false
            }
        }
    }

    /// The server didn't confirm the pause, so it isn't said to be one.
    private(set) var pauseFailed = false

    var toast: ToastMessage?

    /// A change nobody can tell about yet: its answer was lost, and the page couldn't be read again.
    enum Change: Equatable {
        case turning(paused: Bool)
        case control(AITakenCareRowDTO.Control)
    }

    private(set) var unsure: Change?
    /// Taken off here: its page closes without a word.
    @ObservationIgnored private var removedHere: Set<String> = []

    private(set) var earlier: [AITakenCareReceiptDTO] = []
    private(set) var earlierState = Earlier.unread
    /// Goes up with each stretch read: the end of the list asks for the next one.
    private(set) var earlierStretches = 0
    private var earlierNext: String?

    enum Earlier: Equatable {
        case unread, reading, more, all, failed
    }

    /// When a question over the page closed.
    @ObservationIgnored private var closedAt = Date.distantPast
    private let api: APIClient
    @ObservationIgnored private var readNumber = 0
    /// Goes up with Pause all and Resume: a read that began before one is out of date, and so is its kept copy.
    @ObservationIgnored private var turns = 0

    init(api: APIClient = .shared) {
        self.api = api
    }

    #if DEBUG
    /// A page for a preview or the gallery: nothing is read for it.
    init(showing page: AITakenCareOfResponse?, couldNotRead: Bool = false) {
        api = .shared
        self.page = page
        self.couldNotRead = couldNotRead
        isShown = true
    }
    #endif
    @ObservationIgnored private var isShown = false

    func row(_ id: String) -> AITakenCareRowDTO? {
        page.flatMap { page in (page.comingUp + page.off).first { $0.id == id } }
    }

    func row(dealId: String) -> AITakenCareRowDTO? {
        page.flatMap { page in (page.comingUp + page.off).first { $0.dealId == dealId } }
    }

    var isPaused: Bool {
        page?.paused != nil
    }

    /// Pause all, or Resume in its place; neither with nothing to pause.
    var canTurn: Bool {
        guard let page else { return false }
        return isPaused || !page.comingUp.isEmpty
    }

    /// A question closed less than half a second ago: the second of two quick taps on its button was meant for it, not for
    /// the row or button behind it.
    var hasJustClosed: Bool {
        Date().timeIntervalSince(closedAt) < 0.5
    }

    // MARK: Reading

    /// The saved page at once, then the server's. False when the server's couldn't be read. `anew`: after a tap, never with a
    /// read that began before it.
    @discardableResult
    func load(anew: Bool = false) async -> Bool {
        guard !isShown else { return true }
        let store = ScreenStore.store(for: api)
        let endpoint = AIEndpoints.takenCareOf()
        if page == nil, let saved = store.peek(endpoint, as: AITakenCareOfResponse.self) { page = saved.value }
        readNumber += 1
        let read = readNumber
        let turnsBefore = turns
        isReading = true
        defer { if read == readNumber { isReading = false } }
        do {
            let fresh: AITakenCareOfResponse = anew
                ? try await api.request(endpoint)
                : try await store.load(endpoint, as: AITakenCareOfResponse.self, kind: .notifications, force: true).value
            if anew || turnsBefore != turns { Self.forgetKept(api) }
            guard read == readNumber else { return false }
            take(fresh)
            return true
        } catch is CancellationError {
            return false
        } catch APIError.notFound {
            // The switch went off for this person: "What Pantopus does for you" shows in its place.
            TakenCareOfFlags.shared.wentOff()
            return true
        } catch {
            guard read == readNumber, !Task.isCancelled else { return false }
            couldNotRead = page == nil
            return false
        }
    }

    private func take(_ fresh: AITakenCareOfResponse) {
        page = fresh
        couldNotRead = false
        // Whatever nobody could tell: this is how it stands.
        unsure = nil
        TakenCareOfCount.shared.keep(fresh.count, isPaused: fresh.paused != nil)
    }

    /// Drops the copy the page opens with: what was running before Pause all or Resume must never show as if it still were.
    static func forgetKept(_ api: APIClient) {
        ScreenStore.store(for: api).remove(AIEndpoints.takenCareOf())
    }

    /// The next stretch of what was done before today.
    func loadEarlier(fromStart: Bool = false) async {
        guard !isShown, earlierState != .reading else { return }
        if fromStart { earlierNext = nil } else if earlierState == .all { return }
        let before = earlierState
        earlierState = .reading
        do {
            let answer: AITakenCareEarlierResponse = try await api.request(AIEndpoints.takenCareOfEarlier(before: earlierNext))
            let known = Set(fromStart || earlierNext == nil ? [] : earlier.map(\.id))
            earlier = (known.isEmpty ? [] : earlier) + answer.items.filter { !known.contains($0.id) }
            earlierNext = answer.nextBefore
            earlierState = answer.nextBefore == nil ? .all : .more
            earlierStretches += 1
        } catch let APIError.clientError(400, _) where earlierNext != nil {
            // The place it read from is no longer one the server knows: from the start.
            earlierNext = nil
            earlierState = .unread
            await loadEarlier(fromStart: true)
        } catch {
            // The page was left while it read: nothing failed, and it is read again when it is next asked for.
            earlierState = Task.isCancelled || error is CancellationError ? before : .failed
        }
    }

    // MARK: Changing

    /// Pause all, once asked, or Resume. The answer is the whole page.
    func turn(paused: Bool) async {
        guard !isTurning else { return }
        isTurning = true
        unsure = nil
        defer { isTurning = false }
        do {
            let answer: AITakenCareOfResponse = try await api.request(AIEndpoints.takenCareOf(paused: paused))
            readNumber += 1
            turns += 1
            isReading = false
            Self.forgetKept(api)
            take(answer)
            if !paused { toast = ToastMessage(text: resumedWords, kind: .success) }
            UIAccessibility.post(notification: .announcement, argument: answer.paused?.line ?? resumedWords)
        } catch APIError.notFound {
            TakenCareOfFlags.shared.wentOff()
        } catch {
            await settle(.turning(paused: paused), after: error)
        }
    }

    /// After Resume: a deal never starts again by itself.
    private var resumedWords: String {
        let waits = page?.off.contains { $0.buttons.contains { $0.known == .dealResume } } == true
        return waits ? TakenCareSentences.resumedButDeals : TakenCareSentences.resumed
    }

    /// Pause all asks first: someone with deals reads what stops and what doesn't.
    func askToPause() {
        if page?.deals == true { showsPause = true } else { asksToPause = true }
    }

    /// Pause all from its own sheet: true only once the page says it is paused. The sheet says it when it isn't.
    func pauseAll() async -> Bool {
        guard !isTurning else { return false }
        pauseFailed = false
        await turn(paused: true)
        pauseFailed = !isPaused
        if pauseFailed { toast = nil }
        return isPaused
    }

    /// No answer, or a no: the page is read again, and what it shows decides. It went through: nothing red.
    private func settle(_ change: Change, after error: (any Error)?) async {
        // A refusal in the server's own words ("It can't run: …").
        var refusal: String?
        if case let APIError.clientError(_, body)? = error { refusal = APIError.friendlyClientMessage(body) }
        // Read while another read was on its way, it may give way to that one: once more.
        var isRead = await load(anew: true)
        if !isRead { isRead = await load(anew: true) }
        guard isRead || refusal != nil else {
            unsure = change
            UIAccessibility.post(notification: .announcement, argument: TakenCareSentences.unsure)
            return
        }
        unsure = nil
        if refusal == nil, wentThrough(change) {
            if change == .turning(paused: false) { toast = ToastMessage(text: resumedWords, kind: .success) }
            if case let .control(control) = change, control.known == .turnOn, isPaused { asksToResume = true }
        } else {
            if case let .control(control) = change { removedHere.subtract(rows(with: control)) }
            toast = ToastMessage(text: refusal ?? TakenCareSentences.notSaved, kind: .error)
        }
    }

    /// The page as it is now has what was asked for: a button that did its work isn't there any more.
    private func wentThrough(_ change: Change) -> Bool {
        switch change {
        case let .turning(paused): isPaused == paused
        case let .control(control): rows(with: control).isEmpty
        }
    }

    private func rows(with control: AITakenCareRowDTO.Control) -> [String] {
        guard let page else { return [] }
        let rows = (page.comingUp + page.off).filter { row in
            row.buttons.contains { $0.kind == control.kind && $0.targetId == control.targetId && $0.label == control.label }
        }
        return rows.map(\.id)
    }

    /// "Check again", on "We couldn't tell if that went through."
    func checkAgain() async {
        guard let unsure, busy == nil, !isTurning else { return }
        isReading = true
        await settle(unsure, after: nil)
    }

    /// The page of a thing that is gone has just closed. Said, unless it was taken off here.
    func closedGone(_ id: String) {
        guard removedHere.remove(id) == nil else { return }
        toast = ToastMessage(text: TakenCareSentences.gone, kind: .neutral)
        UIAccessibility.post(notification: .announcement, argument: TakenCareSentences.gone)
    }

    /// A button tapped: asked first where the server says so.
    func tap(_ control: AITakenCareRowDTO.Control) {
        guard !hasJustClosed else { return }
        if control.known == .tellGroup, let planId = control.targetId {
            telling = PlanTellAsk(planId: planId, about: control.about ?? "weather", requestId: control.requestId)
        } else if let words = control.confirm ?? Self.confirm(control) {
            asking = Asking(control: control, words: words)
        } else {
            Task { await run(control) }
        }
    }

    /// Letting a table go can't be taken back, so it is asked once; the server's words for it are the button's alone.
    private static func confirm(_ control: AITakenCareRowDTO.Control) -> AITakenCareRowDTO.Confirm? {
        guard control.known == .tableLetGo else { return nil }
        let isOffer = control.label.hasPrefix("No")
        return TableMoves.question(for: .letGo, isOffer: isOffer).map {
            AITakenCareRowDTO.Confirm(title: $0.title, body: "", yes: $0.yes, no: $0.no)
        }
    }

    func run(_ control: AITakenCareRowDTO.Control, as other: TableMove? = nil) async {
        guard busy == nil, let kind = control.known, kind != .open, let id = control.targetId else { return }
        busy = Self.key(control)
        unsure = nil
        defer { busy = nil }
        if let move = other ?? kind.tableMove {
            let outcome = await TableMoves.run(move, id: id, api: api)
            if let problem = outcome.problem, outcome.confirm == nil { toast = ToastMessage(text: problem, kind: .error) }
            await load(anew: true)
            if let confirm = outcome.confirm {
                // A question of its own may still be closing. Asked last: a yes finds nothing else on its way.
                try? await Task.sleep(for: .milliseconds(650))
                let words = AITakenCareRowDTO.Confirm(title: confirm.title, body: confirm.line ?? "", yes: confirm.yes, no: confirm.no)
                asking = Asking(control: control, words: words, move: .letGo)
            }
            return
        }
        if kind.takesOff { removedHere.formUnion(rows(with: control)) }
        do {
            try await send(kind, id: id)
        } catch APIError.notFound {
            // Gone already, on another device: its page closes and says so.
        } catch {
            return await settle(.control(control), after: error)
        }
        await load(anew: true)
    }

    /// Each button is sent to the route it already has.
    private func send(_ kind: AITakenCareRowDTO.Control.Kind, id: String) async throws {
        switch kind {
        case .pause: _ = try await change(id, AIRuleChangeRequest(enabled: false, extend: nil))
        case .turnOn: asksToResume = try await change(id, AIRuleChangeRequest(enabled: true, extend: nil)).paused == true
        case .extend: _ = try await change(id, AIRuleChangeRequest(enabled: nil, extend: true))
        case .deleteRule: try await api.request(AIEndpoints.deleteRule(id: id))
        case .cancelCheckBack: try await api.request(AIEndpoints.deleteFollowUp(id: id))
        case .deleteAlert: try await api.request(AIEndpoints.forgetMemory(id: id))
        case .takeBackAsk: try await api.request(ChatItemEndpoints.act(messageId: id, action: "cancel", input: [:]))
        case .takeBackRefund: try await api.request(OrderHelpEndpoints.takeBack(orderId: id))
        case .open, .tellGroup, .tableWithdraw, .tableLetGo: break
        // A deal is paused, changed and stopped on its own page.
        case .dealOpen, .dealEdit, .dealPause, .dealResume, .dealEnd, .dealTalk, .repeatEdit, .repeatResume, .repeatAgain, .homeOpen: break
        case .homeLeave: try await api.request(DealEndpoints.leaveHomeSearch(id: id))
        }
    }

    func isBusy(_ control: AITakenCareRowDTO.Control) -> Bool {
        busy == Self.key(control)
    }

    private static func key(_ control: AITakenCareRowDTO.Control) -> String {
        "\(control.kind)|\(control.targetId ?? "")"
    }

    private func change(_ id: String, _ body: AIRuleChangeRequest) async throws -> AIRuleResponse {
        try await api.request(AIEndpoints.changeRule(id: id, body))
    }
}

private extension AITakenCareRowDTO.Control.Kind {
    /// It takes the thing off the page.
    var takesOff: Bool {
        switch self {
        case .deleteRule, .cancelCheckBack, .deleteAlert, .takeBackAsk, .takeBackRefund, .homeLeave: true
        default: false
        }
    }

    var tableMove: TableMove? {
        switch self {
        case .tableWithdraw: .withdraw
        case .tableLetGo: .letGo
        default: nil
        }
    }
}
