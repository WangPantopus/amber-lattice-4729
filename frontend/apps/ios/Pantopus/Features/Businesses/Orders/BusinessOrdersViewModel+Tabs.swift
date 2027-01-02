//
//  BusinessOrdersViewModel+Tabs.swift
//  Pantopus
//
//  The queue's statuses: which there are, what stands under each, and how many it says. The numbers are the server's,
//  since only the first pages of a long queue are read; once a row changes here, the rows are counted until the next read.
//

import Foundation

extension BusinessOrdersViewModel {
    var tabs: [BusinessOrdersTab] {
        BusinessOrdersTab.allCases.filter {
            switch $0 {
            case .scheduled: takesSchedule
            case .refundAsks: refundAsksCount > 0 || tab == .refundAsks
            case .returnAsks: returnAsksCount > 0 || tab == .returnAsks
            case .onTheWay: tab == .onTheWay || !orders(.onTheWay).isEmpty
            default: true
            }
        }
    }

    /// A new order for later is under New, where it waits for an answer, and under Scheduled, with the day's others.
    func orders(_ tab: BusinessOrdersTab) -> [BusinessOrderDTO] {
        switch tab {
        case .placed: open.filter { $0.status == .placed }
        case .scheduled: open.filter { isToCome($0) }.sorted { ($0.scheduledForAt ?? "") < ($1.scheduledForAt ?? "") }
        case .inProgress: open.filter { ($0.status == .accepted || $0.status == .preparing) && !isApart($0) }
        case .ready: Self.carsFirst(open.filter { $0.status == .ready && !$0.hasLeft })
        case .onTheWay: Self.decisionsFirst(open.filter(\.hasLeft))
        case .completed: finished
        case .refundAsks: refundAsks ?? []
        case .returnAsks: returnAsks ?? []
        }
    }

    /// Kept out of In progress until it is time to start it.
    func isApart(_ order: BusinessOrderDTO) -> Bool {
        takesSchedule && order.isHeldForLater
    }

    /// As the server's `scheduled` filter reads it: placed or accepted, with its pickup window still ahead.
    private func isToCome(_ order: BusinessOrderDTO) -> Bool {
        guard order.status == .placed || order.status == .accepted,
              let at = StorefrontTime.date(order.scheduledForAt) else { return false }
        return at.timeIntervalSinceNow > clockAhead
    }

    func count(_ tab: BusinessOrdersTab) -> Int? {
        switch tab {
        case .placed: counts?.placed ?? orders(tab).count
        // The server counts what is held for later among these; it stands under Scheduled.
        case .inProgress: counts.map { max($0.inProgress - open.filter(\.isHeldForLater).count, 0) } ?? orders(tab).count
        // One that is on its way is among the server's ready ones.
        case .ready: counts.map { max($0.ready - open.filter(\.hasLeft).count, 0) } ?? orders(tab).count
        case .onTheWay: orders(tab).count
        case .scheduled: counts?.scheduled ?? orders(tab).count
        case .completed: nil
        case .refundAsks: refundAsksCount
        case .returnAsks: returnAsksCount
        }
    }
}
