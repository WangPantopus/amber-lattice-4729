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

    init(businessId: String) {
        self.businessId = businessId
    }

    func load() async {
        do {
            phase = try await .loaded(APIClient.shared.request(CrewDayTeamEndpoints.teams(businessId: businessId)))
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }

    /// A save or a delete. The sheet closes on success; a refusal stays on it, in the server's words.
    func write(_ key: String, _ endpoint: Endpoint, done: String) async {
        guard busy == nil else { return }
        busy = key
        problem = nil
        inUse = []
        defer { busy = nil }
        do {
            let page: CrewDayTeamsDTO = try await APIClient.shared.request(endpoint)
            phase = .loaded(page)
            sheet = nil
            toast = ToastMessage(text: done, kind: .success)
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            let code = CrewDayErrors.code(error)
            // Read again first: the sheet's words stay, and the page behind them is as it is now.
            if code == "CHANGED" || code == "NOT_FOUND" { await load() }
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
