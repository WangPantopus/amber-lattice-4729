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

    /// A batch is so many: back in stock, it asks how many. With `option`, only that size or extra.
    func setStock(_ inStock: Bool, option: CatalogItemStockBody.Option?, of row: BusinessCatalogItemRow) {
        if inStock, option == nil, row.batch?.state() == .open, (row.stockQuantity ?? 0) == 0, let open = batchAction(row) { return open() }
        Task { await viewModel.setInStock(inStock, itemId: row.id, option: option) }
    }

    /// Old counts, for whoever may mark an item sold out.
    @ViewBuilder
    func oldCounts(beside: Bool) -> some View {
        let rows = viewModel.countsToAsk
        if rights.changesStock, !rows.isEmpty {
            // Counted by size, its numbers are changed in the item.
            let change: (@MainActor (BusinessCatalogItemRow) -> Void)? = rights.edits ? { open(.edit($0), beside: beside) } : nil
            BusinessCatalogOldCounts(
                rows: rows,
                waits: viewModel.acceptsByItself,
                saving: viewModel.changingStock,
                onChange: change
            ) { count, row in
                Task { await viewModel.keepCount(count, of: row) }
            } onKeepAll: { rows in
                Task { await viewModel.keepCounts(of: rows) }
            }
        }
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

    /// Someone who may only look: on a big screen the items stand as many across as fit, since nothing opens beside them.
    var looksOnly: Bool {
        !rights.edits && WideLayout.mayBeBigScreen
    }

    /// One under another, as they are put in order; as many across as fit for someone who may only look.
    @ViewBuilder
    func cards(@ViewBuilder _ rows: @escaping () -> some View) -> some View {
        if looksOnly {
            LevelCardGrid(phoneSpacing: Spacing.s2, cards: rows)
        } else {
            VStack(spacing: Spacing.s2) { rows() }
        }
    }
}
