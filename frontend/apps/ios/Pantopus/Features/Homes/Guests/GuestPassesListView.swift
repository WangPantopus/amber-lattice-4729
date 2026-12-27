//
//  GuestPassesListView.swift
//  Pantopus
//
//  A13.6 — Guest-pass management. Thin wrapper around `ListOfRowsView`
//  that adds the revoke confirm alert and the revoke toast.
//
//  RN parity target: `src/app/homes/[id]/share.tsx:84-90,152-190`.
//

import SwiftUI

public struct GuestPassesListView: View {
    @State private var viewModel: GuestPassesListViewModel
    @State private var revokeConfirm: RevokeTarget?

    private let onAddGuest: () -> Void

    public init(homeId: String, onAddGuest: @escaping () -> Void = {}) {
        self.onAddGuest = onAddGuest
        _viewModel = State(initialValue: GuestPassesListViewModel(homeId: homeId))
    }

    public var body: some View {
        ListOfRowsView(dataSource: viewModel)
            .opensBeside(placeholder: "Pick a pass to see when it works and what it shows.", icon: .ticket) { row in
                AnyView(GuestPassPage(viewModel: viewModel, passId: row.id))
            }
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .accessibilityIdentifier("guestPassesList")
            .task { await viewModel.load() }
            .task(id: viewModel.nextExpiry) {
                guard let expiry = viewModel.nextExpiry else { return }
                while expiry > Date() {
                    do { try await Task.sleep(for: .seconds(max(0, expiry.timeIntervalSinceNow))) } catch { return }
                }
                guard !Task.isCancelled else { return }
                viewModel.refreshExpiry()
            }
            .refreshable { await viewModel.refresh() }
            .onAppear { Task { await viewModel.refreshIfLoaded() } }
            .onChange(of: viewModel.pendingEvent) { _, event in
                handle(event)
            }
            .overlay(alignment: .bottom) {
                if let toast = viewModel.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s12)
                        .dismissToast(after: toast, minimum: 2) {
                            viewModel.toast = nil
                        }
                        .transition(.opacity)
                        .accessibilityIdentifier("guestPassesToast")
                }
            }
            .pantopusAnimation(.componentState, value: viewModel.toast)
            .alert(
                "Revoke access?",
                isPresented: Binding(
                    get: { revokeConfirm != nil },
                    set: { if !$0 { revokeConfirm = nil } }
                ),
                presenting: revokeConfirm
            ) { target in
                Button("Revoke \(target.label)", role: .destructive) {
                    Task { await viewModel.revoke(passId: target.passId) }
                    revokeConfirm = nil
                }
                .accessibilityIdentifier("guestPassesList_revokeConfirm")
                Button("Cancel", role: .cancel) { revokeConfirm = nil }
            } message: { target in
                Text("\(target.label) will immediately lose access to this home.")
            }
    }

    private func handle(_ event: GuestPassesEvent?) {
        guard let event else { return }
        switch event {
        case .openAddGuest:
            onAddGuest()
        case let .confirmRevoke(passId, label):
            revokeConfirm = RevokeTarget(passId: passId, label: label)
        }
        viewModel.pendingEvent = nil
    }

    private struct RevokeTarget: Identifiable, Equatable {
        let passId: String
        let label: String
        var id: String {
            passId
        }
    }
}

#Preview {
    NavigationStack {
        GuestPassesListView(homeId: "preview-home-id")
    }
}
