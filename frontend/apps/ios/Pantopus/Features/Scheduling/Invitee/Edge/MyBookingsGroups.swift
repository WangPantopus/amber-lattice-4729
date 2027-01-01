//
//  MyBookingsGroups.swift
//  Pantopus
//
//  How My bookings puts a customer's bookings together: what needs them, then
//  by when it is.
//

import Foundation

extension MyBookingsViewModel {
    func groupUpcoming(_ bookings: [BookingDTO], now: Date) -> [BookingGroup] {
        let needsAttention = bookings.filter { isPending($0) }
        let scheduled = bookings.filter { !isPending($0) }
        let calendar = Calendar(identifier: .gregorian)
        let today = calendar.startOfDay(for: now)

        var thisWeek: [BookingDTO] = []
        var nextWeek: [BookingDTO] = []
        var later: [BookingDTO] = []
        for booking in scheduled {
            let days = dayOffset(startDate(booking), from: today, calendar: calendar)
            switch days {
            case ..<7: thisWeek.append(booking)
            case 7..<14: nextWeek.append(booking)
            default: later.append(booking)
            }
        }

        var groups: [BookingGroup] = []
        if !needsAttention.isEmpty {
            groups.append(BookingGroup(id: "attention", title: "Needs attention", attention: true, bookings: needsAttention))
        }
        if !thisWeek.isEmpty { groups.append(BookingGroup(id: "this-week", title: "This week", bookings: thisWeek)) }
        if !nextWeek.isEmpty { groups.append(BookingGroup(id: "next-week", title: "Next week", bookings: nextWeek)) }
        if !later.isEmpty { groups.append(BookingGroup(id: "later", title: "Later", bookings: later)) }
        return groups
    }

    func groupPast(_ bookings: [BookingDTO], now: Date) -> [BookingGroup] {
        let calendar = Calendar(identifier: .gregorian)
        let today = calendar.startOfDay(for: now)
        var thisMonth: [BookingDTO] = []
        var earlier: [BookingDTO] = []
        for booking in bookings {
            let daysAgo = -dayOffset(startDate(booking), from: today, calendar: calendar)
            if daysAgo <= 30 { thisMonth.append(booking) } else { earlier.append(booking) }
        }
        var groups: [BookingGroup] = []
        if !thisMonth.isEmpty { groups.append(BookingGroup(id: "this-month", title: "This month", bookings: thisMonth)) }
        if !earlier.isEmpty { groups.append(BookingGroup(id: "earlier", title: "Earlier", bookings: earlier)) }
        return groups
    }

    func isPending(_ booking: BookingDTO) -> Bool {
        booking.status.lowercased() == "pending"
    }

    /// Canceled, turned down or done: nothing of it is still to come, whatever its day.
    func isOver(_ booking: BookingDTO) -> Bool {
        [.cancelled, .declined, .noShow, .completed].contains(SchedulingPillStatus(backend: booking.status))
    }

    func startDate(_ booking: BookingDTO) -> Date? {
        booking.startAt.flatMap(SchedulingTime.parseUTC)
    }

    func dayOffset(_ date: Date?, from origin: Date, calendar: Calendar) -> Int {
        guard let date else { return Int.max }
        let day = calendar.startOfDay(for: date)
        return calendar.dateComponents([.day], from: origin, to: day).day ?? Int.max
    }
}
