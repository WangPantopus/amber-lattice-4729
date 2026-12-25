//
//  NotificationsView.swift
//  Pantopus
//
//  T5.1 — Notifications V2. Thin wrapper around the shared
//  `ListOfRowsView`. The shell's built-in NavigationStack top bar
//  renders the back chevron, the centered title, and the "Mark all
//  read" text-button trailing action.
//

import SwiftUI

public struct NotificationsView: View {
    @State private var viewModel: NotificationsViewModel
    @Environment(\.openBeside) private var openBeside

    /// `onBack` is kept for source-compat with T4.1 call sites; the
    /// shared shell now uses NavigationStack's built-in back chevron.
    public init(
        viewModel: NotificationsViewModel,
        onBack _: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        ListOfRowsView(dataSource: viewModel) {
            if viewModel.showsZoneStrip {
                NotificationsZoneStrip(
                    zones: viewModel.zoneOptions,
                    selected: viewModel.zone
                ) { zone in
                    viewModel.selectZone(zone)
                }
            }
        }
        .opensNotifications(beside: openBeside, of: viewModel)
        .rowDialogs { row in AnyView(deleteQuestion(ofRow: row.id)) }
        .accessibilityIdentifier("notifications")
        .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.notifications, kind: .notifications) }, perform: {
            await viewModel.load()
        })
        .refreshFailureToast($viewModel.actionFailure)
        .noticeActions(viewModel.noticeActions)
    }

    /// Asked at the notification's own row, which a swipe or a long press deletes.
    private func deleteQuestion(ofRow id: String) -> some View {
        Color.clear.confirmationDialog(
            "Delete notification?",
            isPresented: DialogPlace.button(id).isPresented(viewModel.pendingDelete?.id) { viewModel.cancelDelete() },
            titleVisibility: .visible,
            presenting: viewModel.pendingDelete
        ) { request in
            Button("Delete", role: .destructive) {
                // Dismissing the dialog clears `pendingDelete` through the
                // binding before this runs, so delete the row it presented.
                Task { @MainActor in await viewModel.delete(id: request.id) }
            }
            .accessibilityIdentifier("notifications.deleteConfirm")
            Button("Cancel", role: .cancel) { viewModel.cancelDelete() }
                .accessibilityIdentifier("notifications.deleteCancel")
        } message: { request in
            Text("\u{201C}\(request.title)\u{201D} will be removed from your notifications.")
        }
    }
}

private extension ListOfRowsView {
    /// On a big screen a notification opens beside the list, read, and stays open; one whose page is itself a list or a
    /// form, or lives in another tab, opens there as before.
    func opensNotifications(beside openBeside: OpenBeside?, of viewModel: NotificationsViewModel) -> Self {
        guard let openBeside else { return self }
        return opensBeside(placeholder: "Pick a notification to see what it's about.", icon: .bell, showsCounts: false) { row in
            guard let page = viewModel.page(of: row.id),
                  let screen = openBeside(page.hubRoute, page.youRoute) else { return nil }
            return AnyView(screen.onAppear { viewModel.openedBesideList(row.id) })
        }
    }
}

#Preview {
    NavigationStack {
        NotificationsView(viewModel: NotificationsViewModel())
    }
}
