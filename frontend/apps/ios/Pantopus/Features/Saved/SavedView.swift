//
//  SavedView.swift
//  Pantopus
//
//  Saved, on the shared list: a chip for each kind of thing, the saves under Today, Last 7 days and their months, and a
//  bookmark on each row that takes it off; the row stays in its place, with Undo. On a big screen what a row opens stands beside the list.
//

import SwiftUI

struct SavedView: View {
    @State private var viewModel: SavedViewModel
    @State private var showsFieldGuide = false
    @Environment(\.openBeside) private var openBeside

    /// `onOpen` opens a row's thing; the field guide opens here, as a sheet.
    init(
        category: String? = nil,
        onHandle: @escaping @MainActor (SavedItemDTO) -> Void = { _ in },
        onOpen: @escaping @MainActor (SavedItemDTO) -> Void
    ) {
        _viewModel = State(initialValue: SavedViewModel(category: category, onHandle: onHandle, onOpen: onOpen))
    }

    var body: some View {
        ListOfRowsView(dataSource: viewModel)
            .opensBeside(openBeside, placeholder: "Pick something you saved to see it here.", icon: .bookmark) { row in
                viewModel.item(ofRow: row.id).flatMap(Self.beside).map { [$0] } ?? []
            }
            .hearsSaved { viewModel.heard($0) }
            .onReceive(NotificationCenter.default.publisher(for: .savedPlacesDidChange)) { _ in viewModel.askAboutBusinesses() }
            .overlay(alignment: .bottom) { toasts }
            .onReceive(NotificationCenter.default.publisher(for: .savedOpensFieldGuide)) { _ in showsFieldGuide = true }
            .sheet(isPresented: $showsFieldGuide) {
                MomentsFieldGuide { showsFieldGuide = false }
                    .presentationSizingPageOnIPad()
            }
            .accessibilityIdentifier("saved")
    }

    /// The page a row opens beside the list; nil for what opens in another tab, a sheet or a search.
    private static func beside(_ item: SavedItemDTO) -> AnyHashable? {
        guard item.available else { return nil }
        return switch item.kind {
        case "post": YouRoute.pulsePost(postId: item.itemId)
        case "task": YouRoute.gigDetail(gigId: item.itemId)
        case "item": YouRoute.listingDetail(listingId: item.itemId)
        case "product": item.businessId.map { YouRoute.businessItem(businessId: $0, itemId: item.itemId) }
        case "business": YouRoute.businessProfile(businessId: item.itemId)
        // One with a delivery is the Mail tab's.
        case "offer": item.deliveryId == nil ? item.businessId.map { YouRoute.businessProfile(businessId: $0) } : nil
        default: nil
        }
    }

    @ViewBuilder private var toasts: some View {
        if let problem = viewModel.problem {
            ToastView(message: problem)
                .dismissToast(after: problem, minimum: 3) { viewModel.problem = nil }
                .padding(.bottom, Spacing.s8)
        }
    }
}

extension Notification.Name {
    /// A saved field card or step deck was tapped: the list shows the field guide over itself.
    static let savedOpensFieldGuide = Notification.Name("savedOpensFieldGuide")
}
