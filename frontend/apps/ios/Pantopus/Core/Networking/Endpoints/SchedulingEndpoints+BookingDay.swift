//
//  SchedulingEndpoints+BookingDay.swift
//  Pantopus
//
//  A business moves the visits of a day that can't happen.
//

import Foundation

extension SchedulingEndpoints {
    /// Customers can answer about another time. Off, nothing of moving a day is drawn.
    static let newTimeFlag = "booking_new_time"

    /// `GET /bookings/day`: that day's visits, and those whose customers were asked to leave it. `date` is "2027-01-08".
    static func bookingDay(owner: SchedulingOwner, date: String, tz: String) -> Endpoint {
        Endpoint(
            method: .get,
            path: "\(owner.pathPrefix)/bookings/day",
            query: owner.query(merging: ["date": date, "tz": tz])
        )
    }

    /// `POST /bookings/new-times`: the nearest free times after that day. Nothing moves and nobody is asked.
    static func newTimes(owner: SchedulingOwner, _ request: NewTimesRequest) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(owner.pathPrefix)/bookings/new-times",
            query: owner.queryItems,
            body: OwnerScopedBody(owner: owner, payload: request)
        )
    }

    /// `POST /bookings/:id/propose-reschedule`: asks the visit's customer. The same time again asks nobody twice.
    static func askNewTime(owner: SchedulingOwner, id: String, _ request: AskNewTimeRequest) -> Endpoint {
        Endpoint(
            method: .post,
            path: "\(owner.pathPrefix)/bookings/\(id)/propose-reschedule",
            query: owner.queryItems,
            body: request
        )
    }
}
