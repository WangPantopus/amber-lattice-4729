//
//  DocumentsView.swift
//  Pantopus
//
//  T6.4b / P17 — Concrete List-of-Rows screen backed by
//  `DocumentsViewModel`. Wired to
//  `GET /api/homes/:id/documents` (route `backend/routes/home.js:4944`).
//

import SwiftUI

struct DocumentsView: View {
    @State private var viewModel: DocumentsViewModel
    @Environment(\.dismiss) private var dismiss

    init(viewModel: DocumentsViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        SensitiveScreenGuard(reason: DocumentsCopy.guardReason, onRejected: dismiss.callAsFunction) {
            guardedBody
        }
    }

    private var guardedBody: some View {
        ListOfRowsView(dataSource: viewModel)
            .opensBeside(placeholder: "Pick a document to see it here.", icon: .fileText) { row in
                AnyView(OpenedBesideList { list in
                    DocumentDetailView(
                        homeId: viewModel.homeId,
                        documentId: row.id,
                        onBack: { list.close() },
                        onChanged: { Task { @MainActor in list.itemChanged() } }
                    )
                })
            }
            .accessibilityIdentifier("documentsList")
            .sensitiveScreen()
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .onAppear { Analytics.track(.screenDocumentsViewed) }
    }
}

#Preview {
    NavigationStack {
        DocumentsView(viewModel: DocumentsViewModel(homeId: "preview"))
    }
}
