//
//  VaultListView.swift
//  Pantopus
//
//  T6.5e (P19.5) — Mailbox Vault list-of-rows surface. Personal pillar
//  (sky blue) — not scoped to a home. Renders the `VaultListViewModel`
//  through the shared `ListOfRowsView` shell so the standard chrome
//  (top bar + search + offline banner + FAB + Loading / Empty / Error
//  states) all come for free.
//
//  On a big screen wide enough the drawer's folders have their own column
//  on the left, and the list shows the picked one's items; on the widest (an
//  iPad held sideways) the piece picked there opens beside them.
//

import SwiftUI

struct VaultListView: View {
    @State private var viewModel: VaultListViewModel
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The tab's own screens, for a saved piece to open beside the list. None in the Mail tab, which has two halves.
    @Environment(\.openBeside) private var openBeside
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?

    init(viewModel: VaultListViewModel = VaultListViewModel()) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        columns
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("vaultList")
            .sensitiveScreen()
    }

    /// The folders beside the saved items where a list and its detail fit (`ListBesideDetailWidth`: on the open Duo
    /// held sideways, one each side of the fold), else the list alone. The list is the same view either way, so
    /// turning, folding or resizing keeps its place and what is typed.
    private var columns: some View {
        let allowed = WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize
        let beside = allowed && width >= ListBesideDetailWidth.minimumScreenWidth
        return HStack(spacing: Spacing.s0) {
            if beside {
                VaultFolderColumn(viewModel: viewModel)
                    .frame(width: foldersWidth)
                Color.clear
                    .frame(width: ListBesideDetailWidth.foldGap(in: width, hinge: hinge))
                Divider().background(Theme.Color.appBorderSubtle)
            }
            ListOfRowsView(dataSource: viewModel)
                .opensBeside(openBeside, placeholder: "Pick a piece to read it here.") { row in
                    [HubRoute.mailItemDetail(mailId: row.id)]
                }
                .id(viewModel.listResets)
                .frame(maxWidth: .infinity)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .readableColumnWidens(from: allowed ? ListBesideDetailWidth.minimumScreenWidth : .infinity)
        .onChange(of: beside, initial: true) { _, beside in viewModel.showsFolders = beside }
    }
}

extension VaultListView {
    /// The folders' column where the saved items have the piece picked in them beside them: a sidebar's.
    private static let foldersBesideTwo: CGFloat = 300
    /// The narrowest window with all three (an iPad mini sideways: the list 360 pt, the piece 470). In a narrower one the
    /// folders' wider column leaves the list less than it needs to open anything beside itself.
    private static let threeColumns: CGFloat = 1080

    /// A list's column, on the open Duo up to the fold; narrower where the piece picked shows too.
    private var foldersWidth: CGFloat {
        openBeside != nil && width >= Self.threeColumns
            ? Self.foldersBesideTwo : ListBesideDetailWidth.list(in: width, hinge: hinge)
    }
}

#Preview {
    NavigationStack { VaultListView() }
}
