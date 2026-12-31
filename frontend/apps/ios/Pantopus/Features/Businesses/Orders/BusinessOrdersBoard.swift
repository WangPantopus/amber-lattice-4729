//
//  BusinessOrdersBoard.swift
//  Pantopus
//
//  The order queue on a big screen (an iPad window wide enough, the open iPhone Duo): New, Scheduled, In progress and
//  Ready side by side, as a counter's board, instead of one at a time behind chips. Where fewer columns fit than there
//  are statuses, Scheduled goes under New and Ready under In progress; on the Duo held sideways there are two columns,
//  one each side of the fold. Phones, the closed Duo, narrow windows and the accessibility text sizes keep the chips.
//

import SwiftUI

/// How many columns the board has, and what is in each.
enum BusinessOrdersBoardLayout {
    /// The narrowest of three columns or more: a ticket's lines and buttons still read whole. An 11" iPad held upright,
    /// or sideways beside Business Mode's sidebar, holds three, and a 13" one held upright holds four.
    static let minimumColumn: CGFloat = 240
    /// The narrowest of two columns, and of the finished orders' grid.
    static let minimumOfTwo: CGFloat = 300
    static let gap = Spacing.s3

    /// The narrowest screen with a board, margins included.
    static var minimumScreenWidth: CGFloat {
        2 * minimumOfTwo + gap + 2 * Spacing.s4
    }

    /// The columns that fit in a queue this wide inside its margins; one means no board.
    static func columns(in width: CGFloat, statuses: Int, hinge: PlaceHinge?) -> Int {
        guard statuses > 1, width >= 2 * minimumOfTwo + gap else { return 1 }
        // One each side of the Duo's fold.
        if hinge != nil { return 2 }
        let fitting = Int((width + gap) / (minimumColumn + gap))
        return min(statuses, max(2, fitting))
    }

    /// The statuses of each column, in the order an order moves through them.
    static func groups(_ statuses: [BusinessOrdersTab], columns: Int) -> [[BusinessOrdersTab]] {
        var groups = statuses.map { [$0] }
        for later in [BusinessOrdersTab.onTheWay, .scheduled, .ready] where groups.count > columns {
            guard let index = groups.firstIndex(where: { $0.first == later }), index > 0 else { continue }
            let moved = groups.remove(at: index)
            groups[index - 1] += moved
        }
        return groups
    }
}

/// The columns, each the statuses it holds from the top.
struct BusinessOrdersBoard<Status: View>: View {
    let groups: [[BusinessOrdersTab]]
    let hinge: PlaceHinge?
    /// A status: its title and its tickets.
    @ViewBuilder let status: (BusinessOrdersTab) -> Status

    var body: some View {
        if groups.count == 2 {
            PlaceColumnsLayout(
                hinge: hinge,
                gap: BusinessOrdersBoardLayout.gap,
                minimumColumn: BusinessOrdersBoardLayout.minimumOfTwo
            ) {
                column(groups[0]).placeColumn(.leading, order: 0)
                column(groups[1]).placeColumn(.trailing, order: 1)
            }
        } else {
            HStack(alignment: .top, spacing: BusinessOrdersBoardLayout.gap) {
                ForEach(groups, id: \.self) { group in
                    column(group)
                        .accessibilityElement(children: .contain)
                }
            }
        }
    }

    private func column(_ group: [BusinessOrdersTab]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            ForEach(group, id: \.self) { status($0) }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
}

/// A shop that doesn't take orders yet, with none to finish: what to do first, in the middle of the board's place.
struct BusinessOrdersNotOpenYet: View {
    let canStart: Bool
    let isStarting: Bool
    /// The room it stands in the middle of.
    let height: CGFloat
    let start: @MainActor () async -> Void

    var body: some View {
        VStack(spacing: Spacing.s4) {
            EmptyState(
                icon: .store,
                headline: "You're not taking orders yet",
                subcopy: canStart
                    ? "Turn it on and people can order ahead from your page. Each order shows up here the moment it's placed."
                    : "Once it's turned on, people can order ahead from your page, and their orders show up here.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            if canStart {
                PantopusButton(title: "Start taking orders", kind: .business, isLoading: isStarting) { await start() }
                    .padBottomActionWidth()
                    .accessibilityIdentifier("businessOrders.start")
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .centeredClearOfFold(minHeight: height)
    }
}

/// The queue while it is read: on a big screen each status as a bar over a ticket's shape, in the board's columns and at
/// its width, so nothing moves when the orders come; elsewhere two tickets under each other.
struct BusinessOrdersLoading: View {
    /// Measured for the board too: it comes up with its columns.
    @Binding var width: CGFloat
    @Binding var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Scheduled too, as the server answers today; without it there is a column less.
    private static let statuses: [BusinessOrdersTab] = BusinessOrdersTab.allCases.filter { !$0.isApart && $0 != .onTheWay }

    var body: some View {
        let allowsBoard = WideLayout.isBigScreen && !typeSize.isAccessibilitySize
        let columns = allowsBoard
            ? BusinessOrdersBoardLayout.columns(in: width, statuses: Self.statuses.count, hinge: hinge)
            : 1
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if columns > 1 {
                    // Now and Completed.
                    Shimmer(width: 200, height: 36, cornerRadius: Radii.pill)
                    BusinessOrdersBoard(
                        groups: BusinessOrdersBoardLayout.groups(Self.statuses, columns: columns),
                        hinge: hinge
                    ) { _ in
                        VStack(alignment: .leading, spacing: Spacing.s3) {
                            Shimmer(width: 96, height: 18)
                            Shimmer(height: 180, cornerRadius: Radii.xl)
                        }
                    }
                } else {
                    Shimmer(height: 36, cornerRadius: Radii.md)
                    ForEach(0..<2, id: \.self) { _ in Shimmer(height: 220, cornerRadius: Radii.xl) }
                }
            }
            .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .readsPlaceHinge($hinge)
            .padding(Spacing.s4)
            // One column on a big screen keeps to the queue's 720 pt.
            .frame(maxWidth: columns > 1 || !WideLayout.isBigScreen ? .infinity : 720)
            .frame(maxWidth: .infinity)
        }
        .readableColumnWidens(from: allowsBoard ? BusinessOrdersBoardLayout.minimumScreenWidth : .infinity)
    }
}

extension BusinessOrdersTab {
    /// Said where a status has no orders.
    @MainActor var emptyBlock: EmptyBlock {
        switch self {
        case .placed:
            EmptyBlock(icon: .shoppingBag, title: "No new orders", message: "They show up here the moment someone places one.")
        case .scheduled:
            EmptyBlock(
                icon: .calendarClock,
                title: "Nothing scheduled",
                message: "Orders for a later pickup wait here until it's time to start them."
            )
        case .inProgress:
            EmptyBlock(icon: .timer, title: "Nothing in progress", message: "Orders you accept move here until they're ready.")
        case .ready:
            EmptyBlock(icon: .checkCircle, title: "Nothing to hand over", message: "Orders you mark ready wait here for their customer.")
        case .onTheWay:
            EmptyBlock(
                icon: .truck,
                title: "Nothing is on its way",
                message: "Orders you deliver show here from when they leave until they arrive."
            )
        case .completed:
            EmptyBlock(icon: .history, title: "No finished orders yet", message: "Picked up, declined and cancelled orders are kept here.")
        case .refundAsks:
            EmptyBlock(icon: .receiptText, title: "No refunds asked for", message: "When a customer asks for one, their order waits here.")
        }
    }
}

extension BusinessOrdersView {
    /// A status's name, on its chip and over its column.
    static func title(_ tab: BusinessOrdersTab) -> String {
        switch tab {
        case .placed: "New"
        case .scheduled: "Scheduled"
        case .inProgress: "In progress"
        case .ready: "Ready"
        case .onTheWay: "On its way"
        case .completed: "Completed"
        case .refundAsks: "Refunds asked for"
        }
    }
}
