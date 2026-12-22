//
//  ReceivedInvoicesView.swift
//  Pantopus
//
//  Concrete List-of-Rows screen backed by `ReceivedInvoicesViewModel`: the
//  invoices businesses sent you, opened from the Wallet's Invoices row.
//

import SwiftUI

struct ReceivedInvoicesView: View {
    @State private var viewModel: ReceivedInvoicesViewModel
    /// The one open beside the list: it reads the rows again itself when it is paid or declined.
    @State private var openInvoice: String?

    init(viewModel: ReceivedInvoicesViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        ListOfRowsView(dataSource: viewModel)
            // On a big screen the invoice opens beside the list; elsewhere a tap pushes it, as before.
            .opensBeside(placeholder: "Pick an invoice to see it and pay it here.", icon: .receiptText) { row in
                AnyView(
                    InvoiceBesideList(id: row.id)
                        .onAppear { openInvoice = row.id }
                        .onDisappear {
                            if openInvoice == row.id { openInvoice = nil }
                            // Leaving an invoice reads the list again, as coming back to it does on a phone.
                            Task { await viewModel.refresh() }
                        }
                )
            }
            .accessibilityIdentifier("receivedInvoices")
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            // Something was paid or came in elsewhere, with none open: the rows and what is owed follow at once.
            .onReceive(NotificationCenter.default.publisher(for: .moneyCardsChanged)) { _ in
                if WideLayout.isBigScreen, openInvoice == nil { Task { await viewModel.refresh() } }
            }
    }
}

/// An invoice beside the list of them. Paid or declined there, its row moves or goes at once, and the invoice stays open to
/// say so.
private struct InvoiceBesideList: View {
    let id: String
    @Environment(\.besideList) private var besideList

    var body: some View {
        InvoiceDetailView(viewModel: InvoiceDetailViewModel(invoiceId: id))
            .onReceive(NotificationCenter.default.publisher(for: .moneyCardsChanged)) { _ in besideList?.itemChanged() }
    }
}

#Preview {
    NavigationStack {
        ReceivedInvoicesView(viewModel: ReceivedInvoicesViewModel())
    }
}
