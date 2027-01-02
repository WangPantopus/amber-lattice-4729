//
//  WalkInLineModel.swift
//  Pantopus
//
//  The walk-in line of a shop: who waits and in which order, who is being served, the wait, and closing for today. Calling
//  somebody books them from now. The words, the order and every refusal are the server's, and every change answers the whole
//  line, so nothing is added up here. Mirrors Android `WalkInLineViewModel`.
//

import Foundation
import Observation

@Observable
@MainActor
final class WalkInLineModel {
    enum Phase: Equatable {
        case loading, unavailable, notMine, failed(String), loaded(WalkInLineDTO)
    }

    /// What was pressed: what went wrong is said beside it.
    enum Part {
        /// The buttons under the page.
        case calling
        /// The wait, the switch, the place.
        case settings
        /// A sheet over the page.
        case sheet
    }

    struct Problem: Equatable {
        let text: String
        let part: Part
    }

    static let longestName = 60
    private static let waits = [15, 25, 40]

    let owner: SchedulingOwner
    private let api: APIClient

    private(set) var phase = Phase.loading
    private(set) var isBusy = false
    private(set) var problem: Problem?
    var toast: ToastMessage?
    private var placeId: String?
    /// A reading that started before a change says nothing any more.
    @ObservationIgnored private var generation = 0

    init(owner: SchedulingOwner, api: APIClient = .shared) {
        self.owner = owner
        self.api = api
    }

    var line: WalkInLineDTO? {
        if case let .loaded(line) = phase { line } else { nil }
    }

    /// The waits to choose from; the shop's own may have been set elsewhere, to one that isn't among them.
    var offeredWaits: [Int] {
        guard let line, line.wait.setByShop, let own = line.wait.minutes else { return Self.waits }
        return Set(Self.waits + [own]).sorted()
    }

    /// Nil while it is worked out.
    var chosenWait: Int? {
        guard let line, line.wait.setByShop else { return nil }
        return line.wait.minutes
    }

    func problem(at part: Part) -> String? {
        problem?.part == part ? problem?.text : nil
    }

    func forgetProblem() {
        problem = nil
    }

    // MARK: - Reading

    /// Somebody else at the shop changes it too: read again while the page is open, never under a change of one's own.
    func read() async {
        if !isBusy { await fetch() }
    }

    private func fetch() async {
        generation += 1
        let mine = generation
        do {
            let line: WalkInLineDTO = try await api.request(SchedulingEndpoints.walkInLine(owner: owner, placeId: placeId))
            if mine == generation { phase = .loaded(line) }
        } catch {
            if mine == generation { lost(error) }
        }
    }

    func retry() async {
        phase = .loading
        await read()
    }

    private func lost(_ error: any Error) {
        switch error as? APIError {
        case .notFound?: phase = .unavailable
        case .forbidden?: phase = .notMine
        default:
            // What was read stays on the page.
            if line == nil { phase = .failed(SchedulingErrorWords.message(for: error)) }
        }
    }

    func show(place id: String) async {
        guard !isBusy, id != line?.place.id else { return }
        problem = nil
        isBusy = true
        defer { isBusy = false }
        let before = placeId
        placeId = id
        await fetch()
        if line?.place.id != id {
            placeId = before
            problem = Problem(text: "We couldn\u{2019}t open that place\u{2019}s line. Try again.", part: .settings)
        }
    }

    // MARK: - Changing

    /// One change; its answer is the whole line. Refused: the sentence, and the line as it is now.
    private func change(_ endpoint: Endpoint, at part: Part, done: String? = nil) async -> Bool {
        guard !isBusy else { return false }
        isBusy = true
        problem = nil
        generation += 1
        do {
            let line: WalkInLineDTO = try await api.request(endpoint)
            phase = .loaded(line)
            isBusy = false
            if let done { toast = ToastMessage(text: done, kind: .success) }
            return true
        } catch {
            problem = Problem(text: refusal(error), part: part)
            isBusy = false
            await read()
            return false
        }
    }

    /// The app keeps no words of a 404; here it is somebody who left the line, or was taken off it.
    private func refusal(_ error: any Error) -> String {
        if case .notFound? = error as? APIError { return "They aren\u{2019}t in the line any more." }
        return SchedulingErrorWords.message(for: error)
    }

    func call(_ person: WalkInLineDTO.Person, from part: Part = .calling) async -> Bool {
        await change(SchedulingEndpoints.callFromLine(owner: owner, id: person.id), at: part, done: "\(person.name) is next.")
    }

    func skipPerson(_ person: WalkInLineDTO.Person, from part: Part = .calling) async -> Bool {
        await change(
            SchedulingEndpoints.skipInLine(owner: owner, id: person.id, SkipInLineRequest(seen: person.lineAt)),
            at: part
        )
    }

    func remove(_ person: WalkInLineDTO.Person) async -> Bool {
        await change(SchedulingEndpoints.removeFromLine(owner: owner, id: person.id), at: .sheet)
    }

    func add(_ name: String, serviceId: String) async -> Bool {
        guard let line else { return false }
        let request = AddToLineRequest(name: name, serviceId: serviceId, placeId: line.place.id)
        return await change(SchedulingEndpoints.addToLine(owner: owner, request), at: .sheet, done: "\(name) is in line.")
    }

    func setOpen(_ isOpen: Bool, from part: Part = .settings) async {
        await set(.open(isOpen), at: part)
    }

    func setWait(_ minutes: Int?) async {
        guard chosenWait != minutes else { return }
        await set(.wait(minutes), at: .settings)
    }

    private func set(_ wanted: LineSettingsRequest.Change, at part: Part) async {
        guard let line else { return }
        let request = LineSettingsRequest(placeId: line.place.id, change: wanted)
        _ = await change(SchedulingEndpoints.setLine(owner: owner, request), at: part)
    }

    /// Before it closes: who waits is still served.
    var closingWords: String {
        let kept = switch line?.waiting ?? 0 {
        case 0: ""
        case 1: " The person waiting keeps their place."
        case let waiting: " The \(waiting) people waiting keep their place."
        }
        return "Nobody new can join today.\(kept)"
    }
}
