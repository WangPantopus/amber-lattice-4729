//
//  CrewDayReservationEndpoints.swift
//  Pantopus
//
//  Reserving before a crew has said yes. Routes in `backend/routes/crewDays.js`; 404 while it is off on the server.
//

import Foundation

extension CrewDayEndpoints {
    private static func reservation(_ request: String) -> String {
        "/api/crew-days/requests/\(request)/reservation"
    }

    /// `GET /requests/:id/reservation`: what this home can pick, and what it reserved.
    static func reservation(request id: String, homeId: String?) -> Endpoint {
        Endpoint(method: .get, path: reservation(id), query: homeId.map { ["home_id": $0] } ?? [:])
    }

    /// `POST …/preview`: the exact words before the yes. It writes nothing.
    static func preview(request id: String, _ body: CrewDayReservationBody) -> Endpoint {
        Endpoint(method: .post, path: "\(reservation(id))/preview", body: body)
    }

    /// `POST …/card-setup`: the card is saved, nothing is held.
    static func reservationCard(request id: String) -> Endpoint {
        Endpoint(method: .post, path: "\(reservation(id))/card-setup", body: [String: String]())
    }

    /// `POST` the yes, `PATCH` a change of it.
    static func reserve(request id: String, _ body: CrewDayReservationBody, changes: Bool) -> Endpoint {
        Endpoint(method: changes ? .patch : .post, path: reservation(id), body: body)
    }

    /// `POST …/tries/:id/settle`: what became of that tap. One that never arrived is closed by asking.
    static func settleReservation(request id: String, number: String, homeId: String?) -> Endpoint {
        Endpoint(method: .post, path: "\(reservation(id))/tries/\(number)/settle", body: homeId.map { ["home_id": $0] } ?? [:])
    }

    /// `DELETE`: out again, free.
    static func leaveReservation(request id: String, homeId: String?) -> Endpoint {
        Endpoint(method: .delete, path: reservation(id), query: homeId.map { ["home_id": $0] } ?? [:])
    }
}
