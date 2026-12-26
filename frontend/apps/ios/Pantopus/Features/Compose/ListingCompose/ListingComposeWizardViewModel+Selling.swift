//
//  ListingComposeWizardViewModel+Selling.swift
//  Pantopus
//
//  "Sell with Pantopus" on the form for a listing (`docs/product/deal-agent/07-items-contract.md`, section 8): nothing is posted and
//  nothing is turned on until the listing is. The minimum isn't kept with the form's draft.
//

import Foundation

extension ListingComposeWizardViewModel {
    /// Something new to sell at a price: something free has no minimum to keep.
    var offersToSell: Bool {
        ItemDealsFlags.shared.isOn && !isEditMode && !isPrivate && asksItem
            && form.priceKind != .free && form.category != .free && parsedPrice != nil
    }

    func openSelling() {
        guard let category = form.category else { return }
        let draft = ItemListingDraft(
            title: trimmedTitle,
            category: submittedCategory(for: category),
            kind: item.kind,
            price: parsedPrice,
            handoff: item.handoff
        )
        let photos = form.photos.isEmpty ? nil : form.condition.map { "\($0.label) condition" }
        sellModel = SellModel(draft: draft, photos: form.entryMode == .snap ? photos : nil, chosen: selling?.terms)
    }

    func choose(_ selling: Selling) {
        self.selling = selling
        sellModel = nil
    }

    /// With the same tap as the listing itself, and only if the server says the very same about it now. Else its page opens with
    /// what was chosen.
    func startSelling(listingId: String) async {
        guard let selling, offersToSell else { return }
        switch await SellModel.start(selling, listingId: listingId, api: api) {
        case .on:
            sellingLine = selling.terms.auto == nil
                ? "I compare its offers, and you accept."
                : "I compare its offers, and accept only what you allowed."
        case .off:
            SellingHandover.keep(selling.terms, for: listingId)
            sellingLine = "Look at your instructions once more: they aren\u{2019}t on yet."
        case .unknown:
            sellingLine = "I couldn\u{2019}t confirm that your instructions are on. Look at them on your listing."
        }
    }
}
