//
//  CrewDayTeamsModel.swift
//  Pantopus
//
//  A crew's teams, vehicles and barriers as the server has them, and the writes. Every write answers the whole page.
//

import SwiftUI

@Observable
@MainActor
final class CrewDayTeamsModel {
    enum Sheet: Identifiable {
        case team(CrewDayTeamsDTO.Team?)
        case equipment(CrewDayTeamsDTO.Equipment?)
        case barrier(CrewDayTeamsDTO.Barrier?)

        var id: String {
            switch self {
            case let .team(team): "team \(team?.id ?? "new")"
            case let .equipment(one): "equipment \(one?.id ?? "new")"
            case let .barrier(one): "barrier \(one?.id ?? "new")"
            }
        }
    }

    let businessId: String
    private(set) var phase = CrewDayPhase<CrewDayTeamsDTO>.loading
    /// Which write is on its way.
    private(set) var busy: String?
    var problem: String?
    /// The open days that keep something from being deleted.
    private(set) var inUse: [CrewDayTeamsDTO.LooseDay] = []
    var sheet: Sheet? {
        didSet {
            problem = nil
            inUse = []
        }
    }

    var toast: ToastMessage?
    /// A step was refused. The next read says what may still be here, and without an answer nothing stays.
    private var isDoubted = false
    /// Counts the reads and the writes: an older answer never brings back what was refused or changed since.
    private var turn = 0

    init(businessId: String) {
        self.businessId = businessId
    }

    func load() async {
        turn += 1
        let mine = turn
        do {
            let page: CrewDayTeamsDTO = try await APIClient.shared.request(CrewDayTeamEndpoints.teams(businessId: businessId))
            guard mine == turn else { return }
            phase = .loaded(page)
            isDoubted = false
        } catch {
            guard mine == turn || CrewDayErrors.deniesAccess(error) else { return }
            guard isDoubted || !(error is CancellationError) else { return }
            phase = .after(error, showing: isDoubted ? .loading : phase)
            // With nothing to show a sheet would stay open and empty.
            if phase.value == nil { sheet = nil }
        }
    }

    /// A save or a delete. The sheet closes on success; a refusal stays on it, in the server's words.
    func write(_ key: String, _ endpoint: Endpoint, done: String) async {
        guard busy == nil else { return }
        let before = phase.value
        busy = key
        turn += 1
        problem = nil
        inUse = []
        defer { busy = nil }
        do {
            let page: CrewDayTeamsDTO = try await APIClient.shared.request(endpoint)
            turn += 1
            // Refused meanwhile by a later read: this answer doesn't bring the teams back.
            guard phase.value != nil else { return }
            phase = .loaded(page)
            sheet = nil
            toast = ToastMessage(text: done, kind: .success)
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            // Read again first: the sheet's words stay, and the page behind them is as it is now.
            if CrewDayErrors.deniesAccess(error) { isDoubted = true }
            let isLost = CrewDayErrors.leavesOpen(error)
            if isDoubted || isLost || CrewDayErrors.code(error) == "CHANGED" { await load() }
            guard let now = phase.value else { return }
            // It most likely arrived, and only its answer was lost: pressed again it would be there twice. Somebody else may have
            // changed the teams in the same moment, so nothing claims that it was saved.
            if isLost, now != before {
                sheet = nil
                toast = ToastMessage(text: "We didn't hear back. Here's how your teams stand now.", kind: .neutral)
                NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
                return
            }
            problem = CrewDayErrors.message(error)
            inUse = Self.days(in: error)
        }
    }

    private static func days(in error: any Error) -> [CrewDayTeamsDTO.LooseDay] {
        struct Body: Decodable {
            @KeptList var days: [CrewDayTeamsDTO.LooseDay]
        }
        let body = MoneyErrorBody.rawBody(of: error).flatMap { try? JSONDecoder().decode(Body.self, from: Data($0.utf8)) }
        return body?.days ?? []
    }
}
