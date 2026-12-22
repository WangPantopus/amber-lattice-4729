//
//  CustomerHubView.swift
//  Pantopus
//
//  "Orders & receipts": the customer's one place for what they booked, bought, were quoted and paid with businesses.
//  A row opens the thing itself; its buttons pay, show the receipt or write the review. Since December 20, 2026 it is
//  drawn as the Active and Receipts segments of "Orders, bookings & rewards" (`ActivityHubView`).
//

import QuickLook
import SwiftUI

public struct CustomerHubView: View {
    @State private var viewModel: CustomerHubViewModel
    @State private var openings = CustomerHubOpenings()
    /// How wide the list stands on a big screen, told to the hub: the page, or its column beside what opens from it.
    private let listWidth: Binding<CGFloat?>?
    @Environment(\.openBeside) private var openBeside

    public init(
        onOpenLink: @escaping @MainActor (String) -> Void,
        onOpenBooking: @escaping @MainActor (String) -> Void,
        onOpenPackages: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: CustomerHubViewModel(
            onOpenLink: onOpenLink,
            onOpenBooking: onOpenBooking,
            onOpenPackages: onOpenPackages
        ))
        listWidth = nil
    }

    /// A segment of "Orders, bookings & rewards", whose model the hub keeps.
    init(viewModel: CustomerHubViewModel, listWidth: Binding<CGFloat?>? = nil) {
        _viewModel = State(initialValue: viewModel)
        self.listWidth = listWidth
    }

    public var body: some View {
        ListOfRowsView(dataSource: viewModel) { widthReader }
            .opensItsItems(of: viewModel, beside: openBeside, keeping: openings)
            .accessibilityIdentifier("customerHub")
            // The list reads itself on every arrival: something may have been paid or answered since.
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            // The receipt, with the system's own Share and Save.
            .quickLookPreview($viewModel.paper)
            .modifier(CustomerHubWindow(viewModel: viewModel))
            .sheet(item: $viewModel.writing) { model in
                BusinessReviewSheet(
                    model: model,
                    onPosted: { _ in viewModel.reviewClosed("Your review is live on \(model.businessName)\u{2019}s page.") },
                    onClose: { viewModel.reviewClosed($0) }
                )
            }
            .overlay(alignment: .bottom) {
                if let toast = viewModel.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s8)
                        .dismissToast(after: toast, minimum: 3) { viewModel.toast = nil }
                }
            }
    }

    /// A line of no height in the list's own column.
    @ViewBuilder private var widthReader: some View {
        if let listWidth, WideLayout.mayBeBigScreen {
            Color.clear
                .frame(height: 0)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { listWidth.wrappedValue = $0 }
        }
    }
}

extension CustomerHubFilter {
    /// The line under an empty list's title. A pickup order's receipt is on the order itself.
    var emptyDetail: String {
        self == .receipts
            ? "Bills, bookings and quotes you pay leave their receipt here. For a pickup order, open it under Orders."
            : "What you book, buy or get quoted from a business shows up here."
    }
}

/// Tells the list which of the app's windows it is in.
private struct CustomerHubWindow: ViewModifier {
    let viewModel: CustomerHubViewModel
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        content.onChange(of: sceneID, initial: true) { _, now in viewModel.window = now }
    }
}
