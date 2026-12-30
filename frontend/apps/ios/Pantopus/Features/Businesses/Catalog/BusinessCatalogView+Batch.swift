//
//  BusinessCatalogView+Batch.swift
//  Pantopus
//
//  "Offer a batch" in the catalog: beside Add item, and from an item's own menu. With it, the catalog's other small parts.
//

import SwiftUI

extension BusinessCatalogView {
    /// Opens an item's batch, or the way to its first one; nil for what can't be one, and from a server that knows none.
    func batchAction(_ row: BusinessCatalogItemRow) -> (@MainActor () -> Void)? {
        guard rights.edits, viewModel.knowsPage, row.batch != nil || row.canBeBatch else { return nil }
        return { batching = OfferBatchTarget(item: row) }
    }

    @ViewBuilder var offerBatchButton: some View {
        if viewModel.knowsPage {
            Button { batching = OfferBatchTarget() } label: {
                Text("Offer a batch")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.business)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(Theme.Color.businessBg)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .pointerLift()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("businessCatalog.offerBatch")
        }
    }

    @ViewBuilder var toastOverlay: some View {
        if let toast = viewModel.toast {
            ToastView(message: toast)
                .besideFold()
                .padding(.bottom, 96)
                .dismissToast(after: toast, minimum: 2) {
                    viewModel.toast = nil
                }
                .transition(.opacity)
                .accessibilityIdentifier("businessCatalog.toast")
        }
    }
}
