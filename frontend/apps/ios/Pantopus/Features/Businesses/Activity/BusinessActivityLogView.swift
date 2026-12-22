//
//  BusinessActivityLogView.swift
//  Pantopus
//
//  Who on the team did what, newest first, by day, for those who manage the team. On a big screen wide enough, who and
//  when are picked in a column beside it. Mirrors Android `BusinessActivityLogScreen`.
//

import SwiftUI

public struct BusinessActivityLogView: View {
    @State private var viewModel: BusinessActivityLogViewModel
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    public init(businessId: String) {
        _viewModel = State(initialValue: BusinessActivityLogViewModel(businessId: businessId))
    }

    public var body: some View {
        columns
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .task { await viewModel.load() }
    }

    /// The filters beside the log where a list and its detail fit (`ListBesideDetailWidth`: on the open Duo held
    /// sideways, one each side of the fold), else the log alone. It is the same view either way, so turning, folding or
    /// resizing keeps its place.
    private var columns: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        // Beside the rows of "Activity & legal" the filters would be a third column: they want more room there.
        let least = isOpenedBesideList ? ListBesideDetailWidth.minimumDetailWithPanel : ListBesideDetailWidth.minimumScreenWidth
        let beside = allowed && width >= least && !isAlone
        return HStack(spacing: Spacing.s0) {
            if beside {
                BusinessActivityFilterColumn(viewModel: viewModel)
                    .frame(width: hinge == nil
                        ? ListBesideDetailWidth.minimumList
                        : ListBesideDetailWidth.list(in: width, hinge: hinge))
                // Over the Duo's fold: the log starts past it.
                Color.clear.frame(width: ListBesideDetailWidth.foldGap(in: width, hinge: hinge))
                Divider().background(Theme.Color.appBorderSubtle)
            }
            ListOfRowsView(dataSource: viewModel)
                .id(viewModel.picks)
                .readableColumn()
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("businessActivity")
        }
        .background(Theme.Color.appBg)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: allowed ? least : .infinity)
        .onChange(of: beside, initial: true) { _, beside in viewModel.showsFilters = beside }
    }

    /// A log with nothing in it, or that couldn't be read, has the screen to itself.
    private var isAlone: Bool {
        guard viewModel.people.isEmpty else { return false }
        return switch viewModel.state {
        case .loading, .loaded: false
        case .empty, .error: true
        }
    }
}
