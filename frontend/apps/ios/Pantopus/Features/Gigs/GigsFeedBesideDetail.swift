//
//  GigsFeedBesideDetail.swift
//  Pantopus
//
//  The Tasks list on an iPad and the open iPhone Duo: a task or a Support Train opens beside the list where both fit
//  (`ListBesideDetail`), so going through the tasks doesn't mean going back and forth. Where they don't (the Duo upright,
//  a narrow window) a tap pushes it as on a phone. The sections of the browse page have the window to themselves and
//  push; phones never make this view.
//

import SwiftUI

/// What the list opened beside itself.
enum OpenedFeedItem: Hashable {
    case gig(String)
    case supportTrain(String)

    init(_ row: GigsFeedRow) {
        switch row {
        case let .gig(content, _): self = .gig(content.id)
        case let .supportTrain(content, _): self = .supportTrain(content.id)
        }
    }

    /// The row it was opened from (`GigsFeedRow.id`).
    var rowID: String {
        switch self {
        case let .gig(id): "gig-\(id)"
        case let .supportTrain(id): "st-\(id)"
        }
    }
}

/// How the list's rows open, and which of them is open beside it.
@MainActor
struct GigsFeedRowOpener {
    var openedRowID: String?
    let open: (OpenedFeedItem) -> Void

    func isOpen(_ row: GigsFeedRow) -> Bool {
        openedRowID == row.id
    }
}

/// The list (or what stands in its place: its loading, empty and error frames) with the opened item beside it.
struct GigsFeedBesideDetail<ListContent: View>: View {
    let viewModel: GigsFeedViewModel
    let onOpenGig: @MainActor (String) -> Void
    let onOpenSupportTrain: @MainActor (String) -> Void
    /// The open item; asks first while a question typed in it wasn't sent.
    @Binding var beside: BesideForm<OpenedFeedItem>
    /// It stands beside the list, not over it (a window that was narrowed, a Duo that was folded).
    @Binding var isBeside: Bool
    @ViewBuilder let list: (GigsFeedRowOpener) -> ListContent

    @Environment(\.openBeside) private var openBeside
    /// What the rows were read for when the open item was last among them.
    @State private var openedFilter: RowFilter?
    /// The open item, changed from its own screen: when that takes it out of the rows it stays, as it is now.
    @State private var changed: OpenedFeedItem?

    var body: some View {
        Group {
            if let openBeside, showsRows || opened != nil {
                ListBesideDetail(
                    opened: $beside.opened,
                    hasRows: showsRows,
                    onItemChanged: openedItemChanged,
                    list: { hasRoom in
                        column(beside: hasRoom ? openBeside : nil)
                            .onChange(of: hasRoom, initial: true) { _, now in isBeside = now }
                    },
                    detail: { item in screen(for: item, from: openBeside) ?? AnyView(EmptyView()) },
                    placeholder: { note }
                )
            } else {
                // Nothing to open: the words have the screen to themselves.
                column(beside: nil)
            }
        }
        .onChange(of: opened) { _, _ in
            openedFilter = filter
            changed = nil
        }
        .onChange(of: rowIDs) { _, now in
            if let now { closeOnceGone(from: now) }
        }
    }

    private var opened: OpenedFeedItem? {
        beside.item
    }

    private func column(beside openBeside: OpenBeside?) -> some View {
        list(GigsFeedRowOpener(openedRowID: openBeside == nil ? nil : opened?.rowID) { item in
            open(item, beside: openBeside)
        })
    }

    private var note: some View {
        BesideListNote(
            icon: .briefcase,
            title: viewModel.feedScope == .all ? "Tasks and Support Trains" : viewModel.feedScope.label,
            line: viewModel.feedScope == .supportTrains ? "Pick a Support Train to see it here." : "Pick a task to see it here.",
            counts: counts,
            // No button of its own: the round one is in the list's corner.
            identifier: "gigsFeedBesidePlaceholder"
        )
    }

    /// How many rows of each kind there are, and how many are from today. None while there are pages below that weren't
    /// read: a part of a number would say there are fewer.
    private var counts: [BesideListNote.Count] {
        guard case .loaded = viewModel.state, !viewModel.hasMore else { return [] }
        let rows = viewModel.feedRows
        let trains = rows.filter { if case .supportTrain = $0 { true } else { false } }.count
        guard trains < GigsFeedViewModel.supportTrainsPageSize else { return [] }
        let tasks = rows.count - trains
        let midnight = Calendar.current.startOfDay(for: Date()).timeIntervalSince1970
        return [
            BesideListNote.Count(label: tasks == 1 ? "Task" : "Tasks", value: tasks),
            BesideListNote.Count(label: trains == 1 ? "Support Train" : "Support Trains", value: trains),
            BesideListNote.Count(label: "Posted today", value: rows.filter { $0.sortKey >= midnight }.count)
        ].filter { $0.value > 0 }
    }

    // MARK: - Opening and closing

    /// The tab root's own screen for the item, with everything it opens next; nil in a stack that has none.
    private func screen(for item: OpenedFeedItem, from openBeside: OpenBeside) -> AnyView? {
        switch item {
        case let .gig(id): openBeside(HubRoute.gigDetail(gigId: id), YouRoute.gigDetail(gigId: id))
        case let .supportTrain(id):
            openBeside(HubRoute.supportTrainDetail(supportTrainId: id), YouRoute.supportTrainDetail(supportTrainId: id))
        }
    }

    private func open(_ item: OpenedFeedItem, beside openBeside: OpenBeside?) {
        if let openBeside, screen(for: item, from: openBeside) != nil {
            beside.show(item)
            return
        }
        switch item {
        case let .gig(id): onOpenGig(id)
        case let .supportTrain(id): onOpenSupportTrain(id)
        }
    }

    /// The open item closes when the list lets go of it: another scope, category, sort or filter without it, "Not
    /// interested", or a refresh that has every task and not this one. It stays while the rows are being read, when its
    /// own change took it out of them (a bid accepted), while there are pages below that weren't read again yet, and
    /// while it holds a question that wasn't sent.
    private func closeOnceGone(from rowIDs: [String]) {
        guard let opened else { return }
        if rowIDs.contains(opened.rowID) {
            openedFilter = filter
        } else if beside.hasChanges {
            return
        } else if openedFilter != filter || viewModel.pendingUndo != nil {
            beside.close()
        } else if changed != opened, !viewModel.hasMore {
            beside.close()
        }
    }

    private func openedItemChanged() {
        let item = opened
        changed = item
        // A chip or a sort may have changed since it was opened without changing the rows.
        if let item, rowIDs?.contains(item.rowID) == true { openedFilter = filter }
        Task {
            await viewModel.refresh()
            // Still among the rows: a later refresh without it closes it as any other.
            if let item, changed == item, rowIDs?.contains(item.rowID) == true { changed = nil }
        }
    }

    // MARK: - The rows

    /// What the rows are read for.
    private struct RowFilter: Equatable {
        let scope: GigsFeedScope
        let category: GigsCategory
        let sort: GigsSort
        let criteria: GigFilterCriteria
        let isBrowse: Bool
    }

    private var filter: RowFilter {
        RowFilter(
            scope: viewModel.feedScope,
            category: viewModel.activeCategory,
            sort: viewModel.activeSort,
            criteria: viewModel.filters,
            isBrowse: viewModel.isBrowseMode
        )
    }

    /// The rows on screen; nil while they are being read for the first time, and after that failed.
    private var rowIDs: [String]? {
        switch viewModel.state {
        case .loaded: viewModel.feedRows.map(\.id)
        case .empty, .browse: []
        case .loading, .error: nil
        }
    }

    /// Rows to pick one from, or still reading them.
    private var showsRows: Bool {
        switch viewModel.state {
        case .loading, .loaded: true
        case .empty, .error, .browse: false
        }
    }
}
