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
            .opensBeside(placeholder: "Pick an invoice to see it and pay it here.") { row in
                AnyView(InvoiceDetailView(viewModel: InvoiceDetailViewModel(invoiceId: row.id)))
            }
            .accessibilityIdentifier("receivedInvoices")
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
    }
}

#Preview {
    NavigationStack {
        ReceivedInvoicesView(viewModel: ReceivedInvoicesViewModel())
    }
}
