//
//  CrewDayStopEndpoints.swift
//  Pantopus
//
//  What a crew does at a home when the day doesn't go as planned, `backend/routes/crewDays.js`. Each answers like the home's
//  own page, and is offered by the server's actions first.
//

import Foundation

enum CrewDayStopEndpoints {
    private static func home(_ id: String, _ step: String) -> String {
        "\(CrewDayEndpoints.base)/homes/\(id)/\(step)"
    }

    private static func step(_ id: String, _ step: String) -> Endpoint {
        Endpoint(method: .post, path: home(id, step), body: [String: String]())
    }

    /// `POST /homes/:id/here`: the household is told once.
    static func here(home id: String) -> Endpoint {
        step(id, "here")
    }

    /// `POST /homes/:id/skip`: last on today's route, the card hold stays.
    static func skip(home id: String) -> Endpoint {
        step(id, "skip")
    }

    /// `POST /homes/:id/access-restored`: there is a way in again.
    static func accessRestored(home id: String) -> Endpoint {
        step(id, "access-restored")
    }

    /// `POST /homes/:id/stop`. The same press may be sent again, with the same time: it is never taken twice.
    static func stop(
        home id: String,
        _ body: CrewDayStopBody,
        dispatchGuard: @escaping @MainActor @Sendable () throws -> Void
    ) -> Endpoint {
        Endpoint(method: .post, path: home(id, "stop"), body: body, dispatchGuard: dispatchGuard)
    }

    /// `POST /homes/:id/resume`. Danger, damage and a wrong home wait for Pantopus support first.
    static func resume(home id: String) -> Endpoint {
        step(id, "resume")
    }

    /// `POST /homes/:id/stop-report`: what was done, until a price is proposed.
    static func stopReport(home id: String, _ body: CrewDayStopReportBody) -> Endpoint {
        Endpoint(method: .post, path: home(id, "stop-report"), body: body)
    }

    /// `POST /homes/:id/existing-damage`.
    static func existingDamage(home id: String, note: String, photoPaths: [String]) -> Endpoint {
        Endpoint(method: .post, path: home(id, "existing-damage"), body: Damage(note: note, photoPaths: photoPaths))
    }

    private struct Damage: Encodable {
        let note: String
        let photoPaths: [String]

        private enum CodingKeys: String, CodingKey {
            case note
            case photoPaths = "photo_paths"
        }
    }
}
