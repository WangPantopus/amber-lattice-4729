//
//  BusinessLocationsView.swift
//  Pantopus
//
//  Locations & Hours: the business's places from `GET /api/businesses/:id/locations`. Tapping one opens it
//  (`BusinessLocationEditorView`), and the add button adds another, for whoever may. On a big screen the editor opens
//  beside the list, where a map of the places waits until one is picked.
//

import SwiftUI

public struct BusinessLocationsView: View {
    @State private var viewModel: BusinessLocationsViewModel
    /// The location open beside the list, on a big screen. Elsewhere it opens in a sheet (`viewModel.editing`).
    @State private var form = BesideForm<BusinessLocationsViewModel.Target>()
    @Environment(\.dismiss) private var dismiss
    private let header: AnyView?

    public init(businessId: String) {
        self.init(businessId: businessId, header: nil)
    }

    /// `header` goes over the list, in its column.
    init(businessId: String, header: AnyView?) {
        _viewModel = State(initialValue: BusinessLocationsViewModel(businessId: businessId))
        self.header = header
    }

    public var body: some View {
        ListBesideDetail(opened: $form.opened) { beside in
            list(beside: beside)
        } detail: { target in
            BusinessLocationEditorView(viewModel: viewModel.editor(for: target)) { form.close() }
                .readableColumn()
        } placeholder: {
            placeholder
        }
        .accessibilityIdentifier("businessLocations")
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .asksBeforeDiscarding($form) { dismiss() }
        .onChange(of: viewModel.locations) { _, locations in
            // Removed somewhere else, with nothing typed here to lose.
            if case let .saved(open)? = form.item, !form.hasChanges, !locations.contains(where: { $0.id == open.id }) {
                form.close()
            }
        }
        .sheet(item: $viewModel.editing) { target in
            BusinessLocationEditorView(viewModel: viewModel.editor(for: target))
                // A long editor: a page-sized sheet on an iPad; phones keep their sheet.
                .presentationSizingPageOnIPad()
        }
    }

    private func list(beside: Bool) -> some View {
        ListOfRowsView(dataSource: viewModel) { header }
            .rowContent { row in
                // The one open beside the list is outlined.
                guard beside, row.id == form.item?.id else { return nil }
                return AnyView(
                    RowView(row: row)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                                .strokeBorder(Theme.Color.business, lineWidth: 2)
                        )
                        .accessibilityAddTraits(.isSelected)
                )
            }
            .onChange(of: beside, initial: true) { _, isBeside in route(beside: isBeside) }
            // The keyboard is the open form's: the add button stays where it was.
            .ignoresSafeArea(beside ? .keyboard : [], edges: .bottom)
    }

    /// Where a row's tap and the add button open their location: beside the list, or in a sheet.
    private func route(beside: Bool) {
        guard beside else {
            viewModel.opensBeside = nil
            return
        }
        let form = $form
        viewModel.opensBeside = { form.wrappedValue.show($0) }
    }

    /// Beside the list while none is open: the places on a map, or a word on what to do.
    @ViewBuilder private var placeholder: some View {
        if BusinessLocationsMap.shows(viewModel.locations) {
            BusinessLocationsMap(locations: viewModel.locations) { form.show(.saved($0)) }
        } else {
            Text(viewModel.locations.isEmpty ? "" : "Pick a location to change its address and hours.")
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .padding(Spacing.s6)
                .accessibilityIdentifier("businessLocations.besidePlaceholder")
        }
    }
}
