//
//  StorefrontSettingsSheet+Pages.swift
//  Pantopus
//
//  The ordering settings' own pages: delivery, shipping and returns.
//

import SwiftUI

extension StorefrontSettingsSheet {
    /// The ways in to them.
    var ownWays: some View {
        OwnWaysRows(
            delivery: delivery,
            shipping: shipping,
            returns: returns,
            showsDelivery: $showsDelivery,
            showsShipping: $showsShipping,
            showsReturns: $showsReturns
        )
    }

    /// One of them is on top.
    var isOnItsOwnPage: Bool {
        showsDelivery || showsShipping || showsReturns
    }

    var pagesHoldWork: Bool {
        delivery.isSaving || delivery.hasChanges || shipping.isSaving || shipping.hasChanges || returns.isSaving || returns.hasChanges
    }
}
