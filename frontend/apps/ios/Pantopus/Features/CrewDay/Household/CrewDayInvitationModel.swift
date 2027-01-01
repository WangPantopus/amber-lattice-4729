//
//  CrewDayInvitationModel.swift
//  Pantopus
//
//  One street's invitation: the offer, a price for one's own home, or a question. Asking takes no spot and no card.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayInvitationModel {
    enum Sheet: String, Identifiable {
        case price, ask

        var id: String {
            rawValue
        }
    }

    let code: String
    private let via: CrewDayVia?
    private(set) var phase = CrewDayPhase<CrewDayInvitationDTO>.loading
    var sheet: Sheet?
    private(set) var isSending = false
    var problem: String?
    private var counted = false
    /// The last request sent and its name: the same one pressed again is the same request, changed words are a new one.
    private var attempt: (body: CrewDayDetailsBody, id: String)?

    init(code: String, via: CrewDayVia?) {
        self.code = code.lowercased()
        self.via = via
    }

    var day: CrewDayInvitationDTO? {
        phase.value
    }

    func load() async {
        do {
            let day: CrewDayInvitationDTO = try await APIClient.shared.request(CrewDayEndpoints.invitation(code: code))
            phase = .loaded(day)
            if !counted {
                counted = true
                _ = try? await APIClient.shared.request(CrewDayEndpoints.opened(code: code))
            }
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }

    func open(_ next: Sheet) {
        problem = nil
        sheet = next
    }

    func close() {
        sheet = nil
    }

    /// Sends a price request, a place in line or a question; answers the visit it made.
    func send(_ request: CrewDayDetailsBody) async -> CrewDayVisitDTO? {
        guard !isSending else { return nil }
        isSending = true
        problem = nil
        defer { isSending = false }
        let id = attempt?.body == request ? attempt?.id : nil
        attempt = (request, id ?? UUID().uuidString.lowercased())
        var body = request
        body.clientRequestId = attempt?.id
        body.via = via?.rawValue
        do {
            let answer: CrewDayVisitAnswer = try await APIClient.shared.request(CrewDayEndpoints.start(code: code, body))
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            sheet = nil
            // It is made: asking again from here, after leaving it, is a new request.
            attempt = nil
            return answer.booking
        } catch {
            problem = CrewDayErrors.message(error)
            if CrewDayErrors.code(error) == "BOOKING_CLOSED" { await load() }
            return nil
        }
    }
}
