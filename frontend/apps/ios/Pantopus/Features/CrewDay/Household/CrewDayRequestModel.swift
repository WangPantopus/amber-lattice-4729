//
//  CrewDayRequestModel.swift
//  Pantopus
//
//  One street's request, as whoever opens it reads it, and what they do with it and with the crews' offers.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayRequestModel {
    let id: String
    private(set) var phase = CrewDayPhase<CrewDayRequestPageDTO>.loading
    /// What this home reserved, read with each look: a crew that can't come changes it without another title.
    private(set) var mine: CrewDayReservationDTO?
    private(set) var busy: String?
    var problem: String?
    var toast: ToastMessage?
    /// Taken back, left or hidden: the page has nothing more to show.
    private(set) var isOver = false

    init(id: String) {
        self.id = id
    }

    var request: CrewDayRequestDTO? {
        if case let .mine(request) = phase.value?.page { return request }
        return nil
    }

    /// Pulled to read anew: what a tap was refused for was read, and doesn't stand over what is true now.
    func refresh() async {
        problem = nil
        await load()
    }

    func load() async {
        guard busy == nil else { return }
        do {
            let page: CrewDayRequestPageDTO = try await APIClient.shared.request(CrewDayEndpoints.request(id))
            let reserved = await reservation(in: page)
            if busy == nil { (phase, mine) = (.loaded(page), reserved) }
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }

    private func reservation(in page: CrewDayRequestPageDTO) async -> CrewDayReservationDTO? {
        guard case let .mine(request) = page.page, request.reservation?.isWaiting == true else { return nil }
        let answer: CrewDayReservationAnswer? = try? await APIClient.shared.request(
            CrewDayEndpoints.reservation(request: id, homeId: request.reservation?.homeId)
        )
        return answer?.reservation.mine ?? mine
    }

    /// The offers this page may show: beside a reservation only those that aren't part of it.
    func offers(of request: CrewDayRequestDTO) -> [CrewDayProposalDTO] {
        guard let reservation = request.reservation, reservation.isWaiting else { return request.offers }
        return request.offers.filter { !reservation.offerIds.contains($0.id) }
    }

    /// One step that answers with the whole request.
    @discardableResult
    func run(_ key: String, _ endpoint: Endpoint, done: String? = nil) async -> Bool {
        guard busy == nil else { return false }
        let before = request
        busy = key
        problem = nil
        do {
            phase = try await .loaded(APIClient.shared.request(endpoint))
            busy = nil
            if let done { toast = ToastMessage(text: done, kind: .success) }
            changed()
            return true
        } catch {
            busy = nil
            problem = CrewDayErrors.message(error)
            // Somebody else moved first: what is true now shows under the reason.
            await load()
            // It arrived, and only its answer was lost: the page says it.
            guard CrewDayErrors.leavesOpen(error), let before, let request, CrewDayArrived.request(key, before, request) else {
                return false
            }
            problem = nil
            changed()
            return true
        }
    }

    /// A step at one offer, far down a long page: what went wrong is said at the press too. The reason stays at the top.
    func press(_ key: String, _ endpoint: Endpoint, done: String? = nil) async {
        guard busy == nil, await !run(key, endpoint, done: done), let problem else { return }
        toast = ToastMessage(text: problem, kind: .error)
    }

    func change(_ key: String, _ change: CrewDayRequestChange, done: String? = nil) async {
        await run(key, CrewDayEndpoints.change(request: id, change), done: done)
    }

    /// A step after which this person isn't part of it any more.
    func end(_ key: String, _ endpoint: Endpoint) async {
        guard busy == nil else { return }
        busy = key
        problem = nil
        do {
            _ = try await APIClient.shared.request(endpoint, as: EmptyResponse.self)
            busy = nil
            changed()
            isOver = true
        } catch {
            busy = nil
            problem = CrewDayErrors.message(error)
            guard CrewDayErrors.leavesOpen(error) else { return }
            // It may have gone through all the same: then it isn't theirs to open any more.
            await load()
            guard phase.value == nil ? phase.isRefused : request == nil else { return }
            problem = nil
            changed()
            isOver = true
        }
    }

    /// One join for each home, and the page only after the last: the first answer already hides the other homes.
    func join(_ homes: [String], fit: (String) -> CrewDayFit) async {
        guard busy == nil, !homes.isEmpty else { return }
        busy = "join"
        problem = nil
        do {
            for home in homes {
                let step = CrewDayEndpoints.join(request: id, homeId: home, fit: fit(home))
                _ = try await APIClient.shared.request(step, as: CrewDayRequestPageDTO.self)
            }
            toast = ToastMessage(text: "You're in. Nothing is booked.", kind: .success)
        } catch {
            problem = CrewDayErrors.message(error)
        }
        busy = nil
        changed()
        await load()
    }

    /// One home out, others of theirs still in.
    func leave(homeId: String) async {
        guard busy == nil else { return }
        busy = homeId
        problem = nil
        do {
            _ = try await APIClient.shared.request(CrewDayEndpoints.leave(request: id, homeId: homeId), as: EmptyResponse.self)
            changed()
        } catch {
            problem = CrewDayErrors.message(error)
        }
        busy = nil
        await load()
    }

    private func changed() {
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }
}
