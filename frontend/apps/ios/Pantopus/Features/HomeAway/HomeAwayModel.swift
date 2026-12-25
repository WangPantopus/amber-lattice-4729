//
//  HomeAwayModel.swift
//  Pantopus
//
//  The page "Home while you're away" and its taps (contract 16). It is about one person's own trip, so it lives only as long
//  as the page is open: no copy is kept, and nobody who is asked learns that they are away. Nothing goes out before a tap
//  with its exact words on the screen. A lost answer isn't a no: the page is read again, and that says what is so.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class HomeAwayModel {
    /// What the sheet is open about. Only its names: the row and its words are always the page's, as they are now.
    struct Asking: Equatable {
        let rowId: String
        let kind: HomeAwayDTO.Action.Kind
        /// Whom, once chosen; nil while there is more than one to choose from.
        var userId: String?
    }

    private(set) var page: HomeAwayDTO?
    private(set) var readAt: Date?
    /// The last read failed. What was there still shows, with its time.
    private(set) var couldNotRead = false
    private(set) var isReading = false
    /// The page is read again and it takes a while: what shows is from before.
    private(set) var isSlow = false
    /// The switch is off for this person, and nothing of theirs is left here.
    private(set) var isOff = false
    /// The tap on its way.
    private(set) var busy: String?
    /// Why the sheet's tap didn't go through.
    private(set) var problem: String?
    /// The sheet's tap may have gone through, and the page couldn't be read to see.
    private(set) var isUnsure = false
    var toast: ToastMessage?

    var asking: Asking? {
        didSet { if oldValue != asking { settle() } }
    }

    /// "Pause “Saturday walk”?", before it is sent.
    var pausing: AITakenCareRowDTO? {
        didSet { if oldValue != nil, pausing == nil { settle() } }
    }

    @ObservationIgnored private var movedAt = Date.distantPast
    @ObservationIgnored private var reads = 0
    @ObservationIgnored private let api: APIClient
    /// Which of two trips it was opened for; nil: the one they are on, or the next.
    @ObservationIgnored private let tripId: String?

    init(tripId: String? = nil, api: APIClient = .shared) {
        self.tripId = tripId
        self.api = api
    }

    #if DEBUG
    init(showing page: HomeAwayDTO?, asking: Asking? = nil) {
        api = .shared
        tripId = nil
        self.page = page
        self.asking = asking
        isShown = true
    }
    #endif
    @ObservationIgnored private var isShown = false

    // MARK: Reading

    /// True when the page is now as the server just said.
    @discardableResult
    func load() async -> Bool {
        guard !isShown else { return true }
        reads += 1
        let mine = reads
        isReading = true
        let slow = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            guard let self, !Task.isCancelled, mine == reads, page != nil else { return }
            isSlow = true
        }
        defer {
            slow.cancel()
            if mine == reads {
                isReading = false
                isSlow = false
            }
        }
        do {
            let fresh: HomeAwayDTO = try await StorefrontAPI.send(HomeAwayEndpoints.page(id: tripId), api: api)
            // A newer read or a tap overtook it: what shows isn't this one's.
            guard mine == reads else { return false }
            show(fresh)
            return true
        } catch {
            guard mine == reads, !Task.isCancelled, !(error is CancellationError) else { return false }
            if (error as? StorefrontFailure)?.refusal?.status == 404 {
                page = nil
                isOff = true
            } else {
                couldNotRead = true
            }
            return false
        }
    }

    private func show(_ fresh: HomeAwayDTO) {
        if let page, Self.places(page) != Self.places(fresh) { settle() }
        page = fresh
        readAt = Date()
        couldNotRead = false
        // Someone else took it, or it is over, while the sheet was open: nothing is left to ask.
        if busy == nil, asking != nil, askedAction == nil {
            asking = nil
            toast = ToastMessage(text: HomeAwaySentences.changed, kind: .neutral)
        }
    }

    /// Where the buttons are: when that changes, the second of two quick taps was meant for what was there before.
    private static func places(_ page: HomeAwayDTO) -> [String] {
        page.rows.map { "\($0.id)|\($0.state)" } + page.goesOn.map { "\($0.id)|\($0.state ?? "")" } + (page.turnOn?.rows.map(\.id) ?? [])
    }

    private func settle() {
        movedAt = Date()
    }

    var hasJustMoved: Bool {
        Date().timeIntervalSince(movedAt) < 0.5
    }

    // MARK: What the sheet is about

    var askedRow: HomeAwayDTO.Row? {
        asking.flatMap { asking in page?.rows.first { $0.id == asking.rowId } }
    }

    var askedAction: HomeAwayDTO.Action? {
        guard let asking, let row = askedRow, row.state == "open" || asking.kind == .open else { return nil }
        return row.buttons.first { $0.known == asking.kind }
    }

    var askedPerson: HomeAwayDTO.Person? {
        guard let id = asking?.userId else { return nil }
        return askedAction?.people?.first { $0.userId == id }
    }

    // MARK: Taps

    /// A row's button. True when it is a link for the page to open.
    func tap(_ action: HomeAwayDTO.Action, on row: HomeAwayDTO.Row) -> Bool {
        guard busy == nil, !hasJustMoved, let kind = action.known else { return false }
        switch kind {
        case .ask, .give:
            open(Asking(rowId: row.id, kind: kind, userId: action.people?.count == 1 ? action.people?.first?.userId : nil))
        case .open:
            guard action.note != nil else { return true }
            open(Asking(rowId: row.id, kind: kind))
        case .hide, .show:
            guard let id = page?.id else { return false }
            let endpoint = HomeAwayEndpoints.hide(id: id, rowId: row.id, hides: kind == .hide)
            Task { await run(Self.key(action, row)) { [api] in try await StorefrontAPI.send(endpoint, api: api) } }
        case .takeBack:
            guard let message = action.messageId else { return false }
            Task {
                await run(Self.key(action, row)) { [api] in
                    let _: Anything = try await StorefrontAPI.send(
                        ChatItemEndpoints.act(messageId: message, action: "cancel", input: [:]), api: api
                    )
                    return nil
                }
            }
        }
        return false
    }

    static func key(_ action: HomeAwayDTO.Action, _ row: HomeAwayDTO.Row) -> String {
        "\(row.id)|\(action.kind)"
    }

    private func open(_ next: Asking) {
        problem = nil
        isUnsure = false
        asking = next
    }

    /// Whom to ask, where there is more than one; nil goes back to the choice.
    func choose(_ userId: String?) {
        guard busy == nil, !hasJustMoved, let asking else { return }
        open(Asking(rowId: asking.rowId, kind: asking.kind, userId: userId))
    }

    /// The one tap that sends something, with its words on the screen.
    func send() async {
        guard busy == nil, !hasJustMoved, let row = askedRow, let action = askedAction,
              let person = askedPerson, person.says != nil else { return }
        let went: Bool
        if action.known == .ask, let id = page?.id {
            let endpoint = HomeAwayEndpoints.ask(id: id, rowId: row.id, userId: person.userId)
            went = await run(Self.sending, inSheet: row.id) { [api] in try await StorefrontAPI.send(endpoint, api: api) }
        } else if action.known == .give, let homeId = action.homeId, let taskId = action.taskId {
            let change = UpdateHomeTaskRequest(assignedTo: person.userId)
            let endpoint = HomesEndpoints.updateTask(homeId: homeId, taskId: taskId, request: change)
            went = await run(Self.sending, inSheet: row.id) { [api] in
                let _: Anything = try await StorefrontAPI.send(endpoint, api: api)
                return nil
            }
        } else {
            return
        }
        if went { say(action.known == .ask ? "\(person.name) has been asked" : "It\u{2019}s on \(person.name)\u{2019}s list") }
    }

    /// After a tap nobody knows the end of: the page first, and only then another try.
    func checkAgain() async {
        guard busy == nil, let asking else { return }
        busy = Self.checking
        let couldRead = await load()
        busy = nil
        guard couldRead else { return }
        isUnsure = false
        if page?.rows.first(where: { $0.id == asking.rowId })?.state == "open" {
            problem = HomeAwaySentences.didNotSave
        } else {
            self.asking = nil
        }
    }

    static let sending = "send"
    static let checking = "check"

    /// "Pause", once asked, and "Turn on".
    func pause(_ row: AITakenCareRowDTO) {
        guard busy == nil, let id = page?.id, let rule = row.buttons.first(where: { $0.known == .pause })?.targetId else { return }
        Task { await run(row.id) { [api] in try await StorefrontAPI.send(HomeAwayEndpoints.pause(id: id, ruleId: rule), api: api) } }
    }

    func turnOn(_ row: AITakenCareRowDTO) {
        guard busy == nil, !hasJustMoved, let rule = row.buttons.first(where: { $0.known == .turnOn })?.targetId else { return }
        Task {
            await run(row.id) { [api] in
                let _: Anything = try await StorefrontAPI.send(
                    AIEndpoints.changeRule(id: rule, AIRuleChangeRequest(enabled: true, extend: nil)), api: api
                )
                return nil
            }
        }
    }

    func leaveOff() {
        guard busy == nil, !hasJustMoved, let id = page?.turnOn?.id ?? page?.id else { return }
        let endpoint = HomeAwayEndpoints.leaveOff(id: id)
        Task { await run(HomeAwaySentences.leaveOff) { [api] in try await StorefrontAPI.send(endpoint, api: api) } }
    }

    private struct Anything: Decodable {}

    /// One tap, and the page as it is afterwards. True when it went through. `inSheet`: the row a sheet is open about.
    @discardableResult
    private func run(
        _ name: String,
        inSheet rowId: String? = nil,
        _ act: @MainActor () async throws -> HomeAwayDTO?
    ) async -> Bool {
        guard busy == nil else { return false }
        busy = name
        problem = nil
        // A read that began before the tap would put the page from before it back.
        reads += 1
        isReading = false
        defer { busy = nil }
        do {
            let next = try await act()
            // Nor may a read that began meanwhile.
            reads += 1
            isReading = false
            isSlow = false
            if let next { show(next) } else { await load() }
            if rowId != nil { asking = nil }
            settle()
            return true
        } catch {
            await failed((error as? StorefrontFailure)?.refusal, rowId: rowId)
            return false
        }
    }

    private func failed(_ refusal: StorefrontFailure.Refusal?, rowId: String?) async {
        // Only a plain no is one: after anything else it may have gone through all the same.
        let isNo = refusal.map { $0.status < 500 } ?? false
        let couldRead = await load()
        let state = rowId.flatMap { id in page?.rows.first { $0.id == id }?.state }
        if !isNo {
            if !couldRead, rowId != nil {
                isUnsure = true
                return
            }
            // The page says what is so now: who has it, or that it is still nobody's.
            if couldRead, rowId == nil || state != "open" {
                asking = nil
                return
            }
        }
        let words = isNo ? refusal?.message ?? HomeAwaySentences.didNotSave
            : couldRead ? HomeAwaySentences.didNotSave : HomeAwaySentences.unsureTap
        let hasChanged = isNo && [404, 409].contains(refusal?.status ?? 0)
        if rowId != nil, !hasChanged {
            problem = words
            UIAccessibility.post(notification: .announcement, argument: words)
        } else {
            if hasChanged { asking = nil }
            toast = ToastMessage(text: words, kind: .error)
        }
    }

    private func say(_ words: String) {
        toast = ToastMessage(text: words, kind: .success)
        UIAccessibility.post(notification: .announcement, argument: words)
    }
}
