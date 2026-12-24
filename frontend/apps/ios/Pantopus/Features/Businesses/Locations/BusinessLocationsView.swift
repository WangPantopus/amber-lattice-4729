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
    /// The last answer had no place; kept while it is read again.
    @State private var hadNone = false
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
        ListBesideDetail(opened: $form.opened, isNew: header == nil && !(hasPlaces ?? !hadNone)) { beside in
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
        .onChange(of: hasPlaces, initial: true) { _, has in if let has { hadNone = !has } }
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
        VStack(spacing: Spacing.s0) {
            header
            if beside, form.opened == nil, nothingYet != nil {
                // The note has the other side; pulling down here reads again.
                ScrollView { Color.clear.frame(height: 1) }
                    .refreshable { await viewModel.refresh() }
            } else {
                rows(beside: beside)
            }
        }
        .background(Theme.Color.appBg)
        .onChange(of: beside, initial: true) { _, isBeside in route(beside: isBeside) }
    }

    private func rows(beside: Bool) -> some View {
        ListOfRowsView(dataSource: viewModel)
            .rowContent { row in
                // The one open beside the list is outlined.
                guard beside, let open = form.item, row.id == viewModel.row(of: open) else { return nil }
                return AnyView(
                    RowView(row: row)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                                .strokeBorder(Theme.Color.business, lineWidth: 2)
                        )
                        .accessibilityAddTraits(.isSelected)
                )
            }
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
        viewModel.opensBeside = { [viewModel] target in
            // The one just added is open already, with its hours still to set.
            if let open = form.wrappedValue.item, open != target, let row = viewModel.row(of: open),
               row == viewModel.row(of: target) { return }
            form.wrappedValue.show(target)
        }
    }

    /// Whether there is a place, by the last answer; nil while it is read.
    private var hasPlaces: Bool? {
        switch viewModel.state {
        case .loading: nil
        case .loaded: true
        case .empty, .error: false
        }
    }

    /// The note of a list without a place, or of one that couldn't be read; nil once there is one, and while it is read.
    private var nothingYet: EmptyState? {
        switch viewModel.state {
        case .loading, .loaded:
            nil
        case let .empty(note):
            EmptyState(
                icon: note.icon,
                headline: note.headline,
                subcopy: note.subcopy,
                cta: note.ctaTitle.flatMap { title in
                    note.onCTA.map { add in EmptyState.CTA(title: title) { add() } }
                },
                tint: note.tint ?? Theme.Color.businessBg,
                accent: note.accent ?? Theme.Color.business
            )
        case .error:
            EmptyState(
                icon: .alertCircle,
                headline: "Couldn't load your locations",
                subcopy: "Check your connection and try again.",
                cta: EmptyState.CTA(title: "Try again") { await viewModel.load() },
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
        }
    }

    /// Beside the list while none is open: the places on a map, a word on what to do, or the note of a list without one.
    @ViewBuilder private var placeholder: some View {
        if let nothingYet {
            nothingYet
                .accessibilityIdentifier("businessLocations.nothingYet")
        } else if BusinessLocationsMap.shows(viewModel.locations) {
            BusinessLocationsMap(locations: viewModel.locations) { form.show(.saved($0)) }
        } else if !viewModel.locations.isEmpty {
            BesideListNote(
                icon: .mapPin,
                line: BusinessLocationsMap.hintText,
                identifier: "businessLocations.besidePlaceholder"
            )
        }
    }
}
