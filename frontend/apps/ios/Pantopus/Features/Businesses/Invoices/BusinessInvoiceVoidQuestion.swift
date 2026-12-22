//
//  BusinessInvoiceVoidQuestion.swift
//  Pantopus
//
//  What voiding an invoice, a pay-link or a counter payment asks first, with the words of the one being voided. A phone
//  asks from the screen; an iPad and the open Duo at the card's own Void button (`DialogPlace`).
//

import SwiftUI

struct BusinessInvoiceVoidQuestion: ViewModifier {
    /// The one being asked about; nil once answered.
    @Binding var target: BusinessInvoiceRow?
    let place: DialogPlace
    let onVoid: @MainActor (String) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog(
            target?.voidWords.title ?? "Void invoice?",
            isPresented: place.isPresented($target),
            titleVisibility: .visible,
            presenting: target
        ) { row in
            Button(row.voidWords.confirm, role: .destructive) {
                let id = row.id
                target = nil
                onVoid(id)
            }
            .accessibilityIdentifier("businessInvoices_voidConfirm")
            Button(row.voidWords.keep, role: .cancel) { target = nil }
        } message: { row in
            Text(row.voidWords.message)
        }
    }
}
