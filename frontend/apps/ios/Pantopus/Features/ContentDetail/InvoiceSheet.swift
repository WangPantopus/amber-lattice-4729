//
//  InvoiceSheet.swift
//  Pantopus
//
//  An invoice over the screen it was tapped on, where that screen has no stack
//  to push it onto, or is itself over another: closing it is right back there.
//

import SwiftUI

/// The invoice to show.
struct InvoiceSheetItem: Identifiable, Hashable {
    let id: String
}

extension View {
    func invoiceSheet(_ item: Binding<InvoiceSheetItem?>) -> some View {
        sheet(item: item) { shown in
            InvoiceDetailView(viewModel: InvoiceDetailViewModel(invoiceId: shown.id)) { item.wrappedValue = nil }
                .presentationDragIndicator(.visible)
                // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before. The
                // screen's reading-column margins don't apply inside it, so a bar that spans the window stays on the sheet.
                .environment(\.readableColumnInsets, .zero)
                .presentationSizingPageOnIPad()
        }
    }
}
