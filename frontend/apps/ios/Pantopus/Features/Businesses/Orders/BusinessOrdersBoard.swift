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
import UIKit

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

/// Like ScrollPlace, follow the actual scroll view as the visible rows take their measured heights.
/// An animated scroll to an estimated lazy row can land several screens past a customer.
private struct BusinessOrderPosition: View {
    let focused: Bool
    @State private var position = Position()

    var body: some View {
        Probe(position: position)
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .scrollView).minY } action: { _ in
                position.adjust()
            }
            .task(id: focused) {
                // A lazy column can revise its estimates again as the highlight goes away.
                guard focused else { return position.adjust() }
                guard await (try? Task.sleep(for: .milliseconds(150))) != nil else { return }
                position.start()
            }
            .onDisappear { position.stop() }
    }

    private struct Probe: UIViewRepresentable {
        let position: Position

        func makeUIView(context _: Context) -> UIView {
            let marker = UIView()
            marker.isUserInteractionEnabled = false
            position.marker = marker
            return marker
        }

        func updateUIView(_: UIView, context _: Context) {}
    }

    @MainActor
    private final class Position {
        weak var marker: UIView?
        private var until: ContinuousClock.Instant?
        private var lastTop: CGFloat?

        func start() {
            lastTop = nil
            until = .now + .seconds(12)
            adjust()
        }

        func stop() {
            until = nil
        }

        func adjust() {
            guard let until, until > .now else { return }
            Task { @MainActor [weak self] in
                await Task.yield()
                self?.align()
            }
        }

        private func align() {
            guard let until, until > .now, let marker, marker.window != nil else { return }
            var parent = marker.superview
            while let view = parent, !(view is UIScrollView) {
                parent = view.superview
            }
            guard let page = parent as? UIScrollView else { return }
            let inset = page.adjustedContentInset
            let top = marker.convert(marker.bounds, to: page).minY - inset.top
            let bottom = page.contentSize.height + inset.bottom - page.bounds.height
            let y = max(-inset.top, min(top, bottom))
            // SwiftUI can move the viewport and then revise the row heights in separate passes.
            // Only a real scroll should disarm the link between those passes.
            if page.isTracking || page.isDragging || page.isDecelerating {
                stop()
                return
            }
            if #available(iOS 17.4, *), page.isScrollAnimating {
                stop()
                return
            }
            guard abs(page.contentOffset.y - y) > 1 else {
                lastTop = y
                return
            }
            if UIAccessibility.isVoiceOverRunning, let lastTop, abs(lastTop - y) <= 1 {
                stop()
                return
            }
            lastTop = y
            page.setContentOffset(CGPoint(x: page.contentOffset.x, y: y), animated: false)
        }
    }
}

/// A link can point past hundreds of variable-height tickets in an earlier status in this column.
/// Give the named ticket its own measured position, keeping the lists on either side lazy and in order.
/// Keep that position when the four-second highlight ends so the board doesn't jump again.
struct BusinessOrderColumnTickets<Rows: View>: View {
    let orders: [BusinessOrderDTO]
    let focused: String?
    @ViewBuilder let rows: ([BusinessOrderDTO]) -> Rows
    @State private var linkedID: String?

    var body: some View {
        VStack(spacing: Spacing.s3) {
            if let linkedID = focused ?? linkedID, let index = orders.firstIndex(where: { $0.id == linkedID }) {
                if index > 0 { list(Array(orders.prefix(index))) }
                VStack { rows([orders[index]]) }
                    .background {
                        BusinessOrderPosition(focused: focused == linkedID)
                            .id(linkedID)
                            .accessibilityHidden(true)
                    }
                if index + 1 < orders.count { list(Array(orders.dropFirst(index + 1))) }
            } else {
                list(orders)
            }
        }
        .onChange(of: focused, initial: true) { _, id in
            if let id { linkedID = id }
        }
    }

    private func list(_ tickets: [BusinessOrderDTO]) -> some View {
        LazyVStack(spacing: Spacing.s3) { rows(tickets) }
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
                message: "Orders you deliver or ship show here from when they leave until they arrive."
            )
        case .completed:
            EmptyBlock(icon: .history, title: "No finished orders yet", message: "Picked up, declined and cancelled orders are kept here.")
        case .refundAsks:
            EmptyBlock(icon: .receiptText, title: "No refunds asked for", message: "When a customer asks for one, their order waits here.")
        case .returnAsks:
            EmptyBlock(
                icon: .package,
                title: "No returns are waiting",
                message: "When a customer wants to send something back, it shows here."
            )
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
        case .returnAsks: "Returns"
        }
    }
}
