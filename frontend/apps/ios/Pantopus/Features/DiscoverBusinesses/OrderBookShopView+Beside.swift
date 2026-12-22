//
//  OrderBookShopView+Beside.swift
//  Pantopus
//
//  On an iPad and the open iPhone Duo held sideways a business opened from "Order, book & shop" stands beside the results,
//  so shops are looked at one after the other without going back and forth. Until then the results have the whole page, two
//  to four side by side; with one open they are its list. Back first gives them the page again, as it does where the
//  business is a page of its own.
//

import SwiftUI

/// The result open beside the others. By its row: two items of one shop each open it anew, on that item.
struct OrderBookShopOpened: Hashable {
    let row: String
    let business: String
}

extension OrderBookShopView {
    /// The results, and beside them the business opened from them where the page has room for both.
    func besideResults(@ViewBuilder _ results: @escaping () -> some View) -> some View {
        ListBesideDetail(opened: $opened, isNew: true) { _ in
            results()
        } detail: { opened in
            if let page = openBeside?(
                HubRoute.businessProfile(businessId: opened.business),
                YouRoute.businessProfile(businessId: opened.business)
            ) {
                page
            }
        } placeholder: {
            EmptyView()
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { pageWidth = $0 }
        .navigationBarBackButtonHidden(isBesideResults)
        .toolbar {
            if isBesideResults {
                ToolbarItem(placement: .topBarLeading) {
                    Button { opened = nil } label: {
                        HStack(spacing: Spacing.s1) {
                            Icon(.chevronLeft, size: 20, color: Theme.Color.appText)
                            Text("All results")
                                .scaledFont(15, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                        }
                    }
                    .accessibilityIdentifier("orderBookShop.allResults")
                }
            }
        }
    }

    /// The page has room for a business beside its results. Narrower, an open one covers them, under its "Back to the list".
    private var holdsBoth: Bool {
        openBeside != nil && WideLayout.isBigScreen && !typeSize.isAccessibilitySize
            && pageWidth >= ListBesideDetailWidth.minimumScreenWidth
    }

    private var isBesideResults: Bool {
        opened != nil && holdsBoth
    }

    /// A tap on a result: beside the others, else a page of its own, as on every iPhone.
    func show(business: String, from row: String) {
        if holdsBoth {
            opened = OrderBookShopOpened(row: row, business: business)
        } else {
            actions.openBusiness(business)
        }
    }

    /// The results lie anew once one opens or closes, in one column or side by side: that one stays in view.
    func keepInView(_ before: OrderBookShopOpened?, _ now: OrderBookShopOpened?, in page: ScrollViewProxy) {
        guard (before == nil) != (now == nil), let row = (now ?? before)?.row else { return }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(100))
            page.scrollTo(row, anchor: .center)
        }
    }
}
