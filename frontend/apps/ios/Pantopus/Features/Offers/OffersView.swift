//
//  OffersView.swift
//  Pantopus
//
//  T5.2.4 — Cross-listing Offers. Thin wrapper around the shared
//  `ListOfRowsView`. Two tabs (Received / Sent), no FAB, filter icon in
//  the top-bar trailing slot. Row taps surface a `BidDTO` to the parent
//  navigation stack so we can push the gig (offer) detail.
//
//  RN parity: pending Received rows carry Accept (with Stripe
//  PaymentSheet authorization) + Reject; pending / countered Sent rows
//  carry Withdraw. Each is confirmed before it fires and toasts either
//  way (`pantopus/frontend/apps/mobile/src/app/offers.tsx`).
//

import SwiftUI

public struct OffersView: View {
    @State private var viewModel: OffersViewModel
    @Environment(\.openBeside) private var openBeside

    public init(viewModel: OffersViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    public var body: some View {
        @Bindable var bindable = viewModel
        return ListOfRowsView(dataSource: viewModel)
            .opensBeside(openBeside, placeholder: "Pick an offer to see its task here.", icon: .handCoins) { row in
                guard let gigId = viewModel.gigId(ofOffer: row.id) else { return [] }
                return [HubRoute.gigDetail(gigId: gigId), YouRoute.gigDetail(gigId: gigId)]
            }
            .rowDialogs { row in AnyView(questions(ofOffer: row.id)) }
            .accessibilityIdentifier("offers")
            .sheet(isPresented: $bindable.isFilterPresented) {
                ActivityFilterSheet(
                    statusTitle: viewModel.statusFilterTitle,
                    statusOptions: viewModel.statusFilterOptions,
                    sortOptions: viewModel.sortFilterOptions,
                    filter: viewModel.activityFilter,
                    onApply: { viewModel.applyFilter($0) },
                    onClose: { viewModel.isFilterPresented = false }
                )
            }
            .overlay(alignment: .bottom) { toastOverlay }
    }

    /// Accept, Reject and Withdraw ask at the offer's own buttons.
    private func questions(ofOffer id: String) -> some View {
        let place = DialogPlace.button(id)
        return Color.clear
            .confirmationDialog(
                acceptTitle,
                isPresented: place.isPresented(viewModel.acceptCandidate?.id) { viewModel.acceptCandidate = nil },
                titleVisibility: .visible,
                presenting: viewModel.acceptCandidate
            ) { offer in
                Button(acceptCTA) { Task { await viewModel.confirmAccept(offer) } }
                    .accessibilityIdentifier("offers.acceptConfirm")
                Button(acceptCancel, role: .cancel) { viewModel.acceptCandidate = nil }
            } message: { _ in
                Text(acceptMessage)
            }
            .confirmationDialog(
                "Reject offer",
                isPresented: place.isPresented(viewModel.rejectCandidate?.id) { viewModel.rejectCandidate = nil },
                titleVisibility: .visible,
                presenting: viewModel.rejectCandidate
            ) { offer in
                Button("Reject", role: .destructive) { Task { await viewModel.confirmReject(offer) } }
                    .accessibilityIdentifier("offers.rejectConfirm")
                Button("Keep offer", role: .cancel) { viewModel.rejectCandidate = nil }
            } message: { _ in
                Text(rejectMessage)
            }
            .confirmationDialog(
                "Withdraw offer",
                isPresented: place.isPresented(viewModel.withdrawCandidate?.id) { viewModel.withdrawCandidate = nil },
                titleVisibility: .visible,
                presenting: viewModel.withdrawCandidate
            ) { offer in
                Button("Withdraw", role: .destructive) { Task { await viewModel.confirmWithdraw(offer) } }
                    .accessibilityIdentifier("offers.withdrawConfirm")
                Button("Keep offer", role: .cancel) { viewModel.withdrawCandidate = nil }
            } message: { _ in
                Text(withdrawMessage)
            }
    }

    // MARK: - Confirm copy

    private var acceptTitle: String {
        viewModel.acceptCandidate.map(OffersViewModel.acceptConfirmTitle(for:)) ?? "Accept offer"
    }

    private var acceptMessage: String {
        viewModel.acceptCandidate.map(OffersViewModel.acceptConfirmMessage(for:)) ?? "Accept this offer?"
    }

    private var acceptCTA: String {
        viewModel.acceptCandidate.map(OffersViewModel.acceptConfirmCTA(for:)) ?? "Accept"
    }

    private var acceptCancel: String {
        (viewModel.acceptCandidate.map(OffersViewModel.agreedAmount) ?? 0) > 0 ? "Not now" : "Cancel"
    }

    private var rejectMessage: String {
        let title = viewModel.rejectCandidate?.gig?.title ?? "this task"
        return "They're told their offer on \u{201C}\(title)\u{201D} wasn't taken this time."
    }

    private var withdrawMessage: String {
        let title = viewModel.withdrawCandidate?.gig?.title ?? "this task"
        return "Your offer on \u{201C}\(title)\u{201D} will be removed. You can offer again while it stays open."
    }

    // MARK: - Toast

    @ViewBuilder private var toastOverlay: some View {
        if let toast = viewModel.toast {
            ToastView(message: toast)
                .padding(.bottom, Spacing.s8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: toast, minimum: 2.5) {
                    viewModel.toast = nil
                }
                .accessibilityIdentifier("offers-toast")
        }
    }
}

#Preview {
    NavigationStack {
        OffersView(viewModel: OffersViewModel())
    }
}
