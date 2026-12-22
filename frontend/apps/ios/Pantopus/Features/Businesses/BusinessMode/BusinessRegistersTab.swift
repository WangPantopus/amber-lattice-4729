//
//  BusinessRegistersTab.swift
//  Pantopus
//
//  Business Mode's Catalog · Registers: the shop's tills, each with its own card. On a big screen the cards have the
//  page's whole width.
//

import SwiftUI

struct BusinessRegistersTab: View {
    let context: BusinessTabContext
    /// Kept by the tab: what a sync changed is read again by Items & stock beside it.
    let model: PosConnectionsModel?
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var size: CGSize = .zero

    var body: some View {
        ScrollView {
            if let model {
                // It reads them itself, as it does in the import sheet.
                PosConnectionsPanel(
                    model: model,
                    canManage: context.access?.business("catalog.manage") == true,
                    pageHeight: max(0, size.height - 2 * Spacing.s4)
                ) {
                    context.push(.businessPaymentsOwner(businessId: context.businessId))
                }
                .padding(.vertical, Spacing.s4)
                .padding(.horizontal, WideLayout.isBigScreen ? WideLayout.margin(in: size.width) : Spacing.s4)
            }
        }
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
        .readableColumnWidens(from: WideLayout.isBigScreen && !typeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
    }
}
