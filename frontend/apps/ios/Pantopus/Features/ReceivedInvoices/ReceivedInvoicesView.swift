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

    init(viewModel: ReceivedInvoicesViewModel) {
        _viewModel = State(initialValue: viewModel)
    }

    var body: some View {
        ListOfRowsView(dataSource: viewModel)
            // On a big screen the invoice opens beside the list; elsewhere a tap pushes it, as before.
            .opensBeside(placeholder: "Pick an invoice to see it and pay it here.", icon: .receiptText) { row in
                AnyView(
                    InvoiceDetailView(viewModel: InvoiceDetailViewModel(invoiceId: row.id))
                        // Leaving an invoice reads the list again, as coming back to it does on a phone.
                        .onDisappear { Task { await viewModel.refresh() } }
                )
            }
            .accessibilityIdentifier("receivedInvoices")
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            // Paid or declined beside the list, which is still on screen: its row and what is owed follow at once.
            .onReceive(NotificationCenter.default.publisher(for: .moneyCardsChanged)) { _ in
                if WideLayout.isBigScreen { Task { await viewModel.refresh() } }
            }
    }
}

#Preview {
    NavigationStack {
        ReceivedInvoicesView(viewModel: ReceivedInvoicesViewModel())
    }
}
