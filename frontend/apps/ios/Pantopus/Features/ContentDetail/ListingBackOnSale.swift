//
//  ListingBackOnSale.swift
//  Pantopus
//
//  "Put it back on sale" on the seller's own listing page: the question before it, and what came of it.
//

import SwiftUI

struct PutsBackOnSale: ViewModifier {
    @Bindable var listing: ListingDetailViewModel
    let onSaid: (ToastMessage) -> Void

    func body(content: Content) -> some View {
        content.alert("Put it back on sale?", isPresented: $listing.asksToPutBack) {
            Button("Put it back") {
                Task {
                    if let words = await listing.putBackOnSale() { onSaid(words) }
                }
            }
            Button("Not now", role: .cancel) {}
        } message: {
            Text("Buyers can find it again and make offers. Offers that ended stay ended.")
        }
    }
}
