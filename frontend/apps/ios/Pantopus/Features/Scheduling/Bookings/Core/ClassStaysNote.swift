//
//  ClassStaysNote.swift
//  Pantopus
//
//  Moving one person of a class: each has a booking of their own, so the class stays for the others, and the times that
//  overlap it aren't offered. Said above the new times, only when somebody else is in it. Mirrors Android `classStaysNote`.
//

import SwiftUI

extension RescheduleReassignViewModel {
    /// Everybody else in the class, counted as its roster counts them. Only a note: a failed read says nothing.
    func readClass(seats: Int?) async {
        var seats = seats
        if seats == nil { seats = await (try? actions.detail(id: booking.id))?.eventType?.seatCap }
        guard let seats, seats > 1, let eventTypeId = booking.eventTypeId, let start = booking.startAt,
              let found = try? await actions.list(status: nil, search: nil, eventTypeId: eventTypeId, from: start, to: start)
        else { return }
        let stays = ["confirmed", "pending", "completed"]
        classmates = found.filter { $0.id != booking.id && stays.contains($0.status) }.count
    }

    var classStays: String? {
        guard classmates > 0 else { return nil }
        let time = BookingsTime.timeRange(startUTC: booking.startAt, endUTC: nil, tz: timezoneId)
        let others = classmates == 1 ? "The other one stays" : "The others stay"
        return "This moves one person. \(others) at \(time), so times that overlap the class aren\u{2019}t shown."
    }
}

struct ClassStaysNote: View {
    let text: String

    var body: some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("scheduling.reschedule.classStays")
    }
}
