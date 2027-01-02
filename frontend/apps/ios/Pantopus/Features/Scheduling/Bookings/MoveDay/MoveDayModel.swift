//
//  MoveDayModel.swift
//  Pantopus
//
//  A day whose visits can't happen (the weather, somebody ill). The business picks the visits, sees a new time for each, and
//  each customer is asked about their own. A visit stays where it is until its customer says yes; the same page then shows
//  who answered. Asking is one request per visit: the same one again asks nobody twice. Mirrors Android `MoveDayViewModel`.
//

import Foundation
import Observation

@Observable
@MainActor
final class MoveDayModel {
    enum Phase: Equatable {
        case loading, unavailable, notMine, failed, loaded
    }

    /// The visit whose customer is being asked now, and how many of how many.
    struct Asking: Equatable {
        let id: String
        let number: Int
        let count: Int
    }

    /// As many as one answer of the server looks at.
    static let most = 30
    private static let lostAnswer =
        "We couldn\u{2019}t tell if the question was sent. Asking again with the same time doesn\u{2019}t send it twice."

    let owner: SchedulingOwner
    private let client: SchedulingClient
    private let api: APIClient

    private(set) var phase: Phase = .loading
    private(set) var day = Date()
    private(set) var visits: [DayVisitDTO] = []
    private(set) var picked: Set<String> = []
    /// The second step: a new time for each picked visit, by visit.
    private(set) var times: [String: SuggestedTimeDTO]?
    private(set) var isFinding = false
    private(set) var asking: Asking?
    /// Why somebody wasn't asked, by visit.
    private(set) var refused: [String: String] = [:]
    private(set) var problem: String?
    /// The visit whose new time is being picked by hand.
    var changing: DayVisitDTO?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var isOn = false

    init(owner: SchedulingOwner, client: SchedulingClient = .shared, api: APIClient = .shared) {
        self.owner = owner
        self.client = client
        self.api = api
    }

    /// Whether customers can answer about another time; nil when that couldn't be read.
    static func isOn(api: APIClient = .shared) async -> Bool? {
        let flag: FeatureFlagDTO? = try? await api.request(PlansEndpoints.flag(SchedulingEndpoints.newTimeFlag))
        return flag?.enabled
    }

    // MARK: - What is on the page

    var isBusy: Bool {
        isFinding || asking != nil
    }

    var chosen: [DayVisitDTO] {
        visits.filter { $0.canAsk && picked.contains($0.id) }
    }

    /// Those with a new time: the ones who are asked.
    var ready: [DayVisitDTO] {
        chosen.filter { times?[$0.id]?.newStartAt != nil }
    }

    /// Not asked yet, or moved here since: what "Choose all" takes.
    var open: [DayVisitDTO] {
        visits.filter { $0.canAsk && !["asked", "not_told", "kept"].contains($0.asked?.state ?? "") }
    }

    var waiting: [DayVisitDTO] {
        visits.filter { $0.asked?.state == "asked" }
    }

    var hasAnswers: Bool {
        visits.contains { $0.asked != nil }
    }

    var canFind: Bool {
        !isBusy && !chosen.isEmpty && chosen.count <= Self.most
    }

    var canAsk: Bool {
        !isBusy && !ready.isEmpty && !ready.contains { clash(with: $0) != nil }
    }

    /// Somebody else of this page who was given a time that overlaps with this one's, with the same person.
    func clash(with visit: DayVisitDTO) -> DayVisitDTO? {
        guard let mine = span(visit) else { return nil }
        return ready.first { other in
            guard other.id != visit.id, other.hostUserId == visit.hostUserId, let theirs = span(other) else { return false }
            return theirs.start < mine.end && mine.start < theirs.end
        }
    }

    private func span(_ visit: DayVisitDTO) -> (start: Date, end: Date)? {
        guard let time = times?[visit.id],
              let start = time.newStartAt.flatMap(SchedulingTime.parseUTC),
              let end = time.newEndAt.flatMap(SchedulingTime.parseUTC) else { return nil }
        return (start, end)
    }

    // MARK: - Reading

    func load() async {
        if !isOn {
            if phase == .failed { phase = .loading }
            switch await Self.isOn(api: api) {
            case true?: isOn = true
            case false?: phase = .unavailable
            case nil: phase = .failed
            }
        }
        guard isOn else { return }
        await read()
    }

    /// The day again. A failed read keeps what is on the page.
    func read() async {
        guard isOn else { return }
        generation += 1
        let mine = generation
        if phase != .loaded { phase = .loading }
        do {
            let answer: BookingDayResponse = try await client.request(
                SchedulingEndpoints.bookingDay(owner: owner, date: MoveDayTime.key(day), tz: BookingsTime.displayTimeZone)
            )
            guard mine == generation else { return }
            visits = answer.visits
            phase = .loaded
            if times != nil, chosen.isEmpty, asking == nil { startOver() }
        } catch {
            guard mine == generation, phase != .loaded else { return }
            if case .forbidden = error as? SchedulingError { phase = .notMine } else { phase = .failed }
        }
    }

    // MARK: - Picking

    func show(_ next: Date) {
        guard !isBusy, MoveDayTime.key(next) != MoveDayTime.key(day) else { return }
        day = next
        visits = []
        picked = []
        refused = [:]
        startOver()
        phase = .loading
        Task { await read() }
    }

    func toggle(_ visit: DayVisitDTO) {
        guard !isBusy else { return }
        if picked.remove(visit.id) == nil { picked.insert(visit.id) }
        if times != nil, chosen.isEmpty { startOver() }
    }

    func chooseAll() {
        guard !isBusy else { return }
        picked = Set(open.prefix(Self.most).map(\.id))
    }

    /// Back to the day, with the same visits picked.
    func startOver() {
        times = nil
        problem = nil
        changing = nil
    }

    // MARK: - New times

    func find() async {
        guard canFind else { return }
        isFinding = true
        problem = nil
        refused = [:]
        defer { isFinding = false }
        let request = NewTimesRequest(
            date: MoveDayTime.key(day),
            tz: BookingsTime.displayTimeZone,
            visits: chosen.map { ShownVisit(id: $0.id, startAt: $0.startAt, hostUserId: $0.hostUserId) }
        )
        do {
            let answer: NewTimesResponse = try await client.request(SchedulingEndpoints.newTimes(owner: owner, request))
            times = Dictionary(answer.visits.map { ($0.id, $0) }) { first, _ in first }
        } catch {
            problem = (error as? SchedulingError)?.userMessage ?? "We couldn\u{2019}t look for new times. Try again."
        }
    }

    func change(_ visit: DayVisitDTO, to slot: SlotDTO) {
        guard times != nil else { return }
        times?[visit.id] = SuggestedTimeDTO(
            id: visit.id,
            startAt: visit.startAt,
            newStartAt: slot.start,
            newEndAt: slot.end,
            reason: nil,
            canAsk: true
        )
        changing = nil
    }

    // MARK: - Asking

    func askAll() async {
        guard canAsk, let times else { return }
        let asked = ready.compactMap { visit in times[visit.id]?.newStartAt.map { (visit: visit, startAt: $0) } }
        var failed: [String: String] = [:]
        for (index, one) in asked.enumerated() {
            asking = Asking(id: one.visit.id, number: index + 1, count: asked.count)
            if let why = await ask(one.visit, startAt: one.startAt) { failed[one.visit.id] = why }
        }
        await read()
        // Only an answer was lost: the visit itself says that its customer was asked.
        for one in asked where failed[one.visit.id] != nil {
            guard let now = visits.first(where: { $0.id == one.visit.id })?.asked, now.state == "asked",
                  let to = SchedulingTime.parseUTC(now.to), to == SchedulingTime.parseUTC(one.startAt) else { continue }
            failed[one.visit.id] = nil
        }
        refused = failed
        picked = Set(failed.keys)
        asking = nil
        startOver()
    }

    /// The question never reached its customer: the same one once more.
    func sendAgain(_ visit: DayVisitDTO) async {
        guard !isBusy, let asked = visit.asked else { return }
        asking = Asking(id: visit.id, number: 1, count: 1)
        refused[visit.id] = await ask(visit, startAt: asked.to)
        await read()
        asking = nil
    }

    /// Asks one customer. Nil when they were asked; the reason when they weren't, or when that isn't known.
    private func ask(_ visit: DayVisitDTO, startAt: String) async -> String? {
        let request = AskNewTimeRequest(
            startAt: startAt,
            reviewed: ShownVisit(startAt: visit.startAt, hostUserId: visit.hostUserId)
        )
        do {
            try await client.send(SchedulingEndpoints.askNewTime(owner: owner, id: visit.id, request))
            return nil
        } catch {
            guard let refusal = error as? SchedulingError, refusal.isAnswer else { return Self.lostAnswer }
            return refusal.userMessage ?? "We couldn\u{2019}t ask about this visit. Open it to see how it stands."
        }
    }
}

private extension SchedulingError {
    /// The server said no. Anything else leaves open whether the question went out.
    var isAnswer: Bool {
        switch self {
        case .slotConflict, .conflict, .validation, .notFound, .forbidden, .unauthorized: true
        case let .unknown(code, _): code != nil
        case .notImplemented, .server, .transport, .decoding: false
        }
    }
}
