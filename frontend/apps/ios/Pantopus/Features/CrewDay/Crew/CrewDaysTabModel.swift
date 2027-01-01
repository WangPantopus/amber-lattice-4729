//  CrewDaysTabModel.swift · Pantopus
//  The crew’s private days list and the actions that depend on this reader.

import Foundation
import Observation

@Observable
@MainActor
final class CrewDaysTabModel {
    let businessId: String
    let season = CrewDaySeasonEntry()
    let reader = CrewDayPrivatePage<CrewDayListDTO>()
    var phase: CrewDayPhase<CrewDayListDTO> {
        reader.phase
    }

    private(set) var isDeclining = false
    /// The offer being taken back.
    private(set) var withdrawing: String?
    /// This server has the page that helps to fill the coming days.
    private(set) var canGrow = false
    private var askedToGrow = false
    /// Set where this business may run several routes at once, so it has a page for its teams: their names by id.
    private(set) var teamNames: [String: String]?
    private var askedForTeams = false
    var showsCalendars = false
    var problem: String?
    var toast: ToastMessage?

    init(businessId: String) {
        self.businessId = businessId
    }

    func load() async {
        let list = await reader.load {
            try await CrewDayReports.shared.current {
                try await APIClient.shared.request(
                    CrewDayCrewEndpoints.list(businessId: businessId), expectedSessionGeneration: reader.session
                )
            }
        }
        guard let list else {
            switch phase {
            case .kept, .gone:
                clearExtras()
                let reports = CrewDayReports.shared
                let routes = reports.routes.filter { $0.account == reports.account && $0.businessId == businessId }
                if reader.current {
                    for dayId in Set(routes.map(\.dayId)) {
                        reports.forgetRoute(of: dayId)
                    }
                }
                await season.look(businessId, available: false)
            default: break
            }
            return
        }
        if !list.canEdit {
            teamNames = nil
            askedForTeams = false
        }
        if let stops = list.myStops { CrewDayReports.shared.heard(stops, of: businessId, asked: CrewDayReports.shared.asked) }
        await season.look(businessId, available: true)
    }

    private func clearExtras() {
        showsCalendars = false
        canGrow = false
        askedToGrow = false
        teamNames = nil
        askedForTeams = false
        problem = nil
        toast = nil
    }

    func clear(_ error: (any Error)? = nil) {
        reader.close(error)
        clearExtras()
    }

    /// A pull reads the list, and asks for the teams again if their answer never came.
    func refresh() async {
        await load()
        await lookForTeams()
        await lookForCalendars()
    }

    /// Asked once: an older server doesn't know the page, and then there is no button for it.
    func lookForGrowing() async {
        guard !askedToGrow, let list = phase.value, !list.active.isEmpty else { return }
        askedToGrow = true
        let turn = reader.turn
        let now: CrewDayGrowDTO? = try? await APIClient.shared.request(
            CrewDayCrewEndpoints.grow(businessId: businessId), expectedSessionGeneration: reader.session
        )
        guard reader.holds(turn) else {
            askedToGrow = canGrow
            return
        }
        canGrow = now != nil
    }

    /// Asked once: most businesses have one crew, and then there is no way in. Where there is one, the names are read again
    /// each time the list is, since a team may have been made or renamed meanwhile.
    func lookForTeams() async {
        guard phase.value?.canEdit == true, !askedForTeams || teamNames != nil else { return }
        askedForTeams = true
        let turn = reader.turn
        do {
            let page: CrewDayTeamsDTO = try await APIClient.shared.request(
                CrewDayTeamEndpoints.teams(businessId: businessId), expectedSessionGeneration: reader.session
            )
            guard reader.holds(turn), phase.value?.canEdit == true else {
                askedForTeams = teamNames != nil
                return
            }
            teamNames = page.on ? Dictionary(page.teams.map { ($0.id, $0.name) }) { first, _ in first } : nil
        } catch {
            guard reader.holds(turn) else { return }
            // Refused (an older server): no teams here. No answer: what was read before stands, and it is asked again.
            if (error as? APIError)?.isPlainNo == true { teamNames = nil } else { askedForTeams = teamNames != nil }
        }
    }

    func withdraw(_ offer: CrewDayProposalDTO) async {
        guard withdrawing == nil, reader.current,
              phase.value?.requests.contains(where: { $0.myOffer == offer }) == true else { return }
        withdrawing = offer.id
        defer { withdrawing = nil }
        do {
            let _: CrewDayProposalAnswer = try await APIClient.shared.request(
                CrewDayCrewEndpoints.withdraw(offer: offer.id), expectedSessionGeneration: reader.session
            )
            toast = ToastMessage(text: "Taken back.", kind: .success)
        } catch {
            if CrewDayErrors.deniesAccess(error) { return clear(error) }
            toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
        }
        await load()
    }

    func decline(_ street: CrewDayListDTO.Street, note: String) async -> Bool {
        guard !isDeclining, reader.current, phase.value?.requests.contains(street) == true else { return false }
        isDeclining = true
        problem = nil
        defer { isDeclining = false }
        do {
            let endpoint = CrewDayCrewEndpoints.decline(requestId: street.id, businessId: businessId, note: note)
            let _: EmptyResponse = try await APIClient.shared.request(endpoint, expectedSessionGeneration: reader.session)
            toast = ToastMessage(text: street.anyCrew ? "It's off your list." : "We told them.", kind: .success)
            await load()
            return true
        } catch {
            if CrewDayErrors.deniesAccess(error) {
                clear(error)
                return false
            }
            problem = CrewDayErrors.message(error)
            return false
        }
    }
}
