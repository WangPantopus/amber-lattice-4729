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
        for later in [BusinessOrdersTab.scheduled, .ready] where groups.count > columns {
            guard let index = groups.firstIndex(of: [later]), index > 0 else { continue }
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
        case .completed:
            EmptyBlock(icon: .history, title: "No finished orders yet", message: "Picked up, declined and cancelled orders are kept here.")
        }
    }
}
