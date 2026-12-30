//
//  BusinessCatalogItemLinkSheet.swift
//  Pantopus
//
//  One item's own link: to share, to copy, to print as a code, and to look at as a customer. It stays the same while the item
//  is changed, sells out or comes back, so a printed code is never wrong about the price: it says none.
//
//  Android twin: `ui/screens/businesses/catalog/CatalogItemLinkSheet.kt`. Web: `business/catalog/ItemShare.tsx`.
//

import SwiftUI

@MainActor
struct BusinessCatalogItemLinkSheet: View {
    let row: BusinessCatalogItemRow
    /// The business's public page; nil while it isn't published.
    let pageURL: String?
    let takesOrders: Bool
    @State private var copied = false
    @Environment(\.dismiss) private var dismiss

    private var isOrdered: Bool {
        takesOrders && row.isOrderable
    }

    private var query: String {
        "?\(isOrdered ? "order=1&" : "")item=\(row.id)"
    }

    private var url: String? {
        pageURL.map { $0 + query }
    }

    /// Why somebody who opens it now can't order.
    private var waits: String? {
        if pageURL == nil { return "Your page isn't published yet. This item gets its link once it is." }
        if row.status == .draft { return "\(row.name) is a draft. Its link starts to work once you show it on your page." }
        guard row.isOrderable else { return nil }
        if !takesOrders { return "You aren't taking orders right now, so people who open this can look but not order." }
        return row.inStock ? nil : "It's sold out right now. The link says so, and shows what else you have."
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Spacing.s4) {
                    Text(row.name)
                        .scaledFont(17, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.center)
                        .accessibilityAddTraits(.isHeader)
                    if let waits {
                        StorefrontNotice(icon: .info, text: waits, tone: .warning)
                            .accessibilityIdentifier("businessCatalog.link.waits")
                    }
                    if let url { ready(url) }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Link and code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .accessibilityIdentifier("businessCatalog.link.done")
                }
            }
        }
        .frame(idealHeight: url == nil ? 240 : 620)
        .presentationDetentsFittingContentOnIPad([.large])
        .closesOnEscape("Done") { dismiss() }
        .accessibilityIdentifier("businessCatalog.link")
    }

    @ViewBuilder
    private func ready(_ url: String) -> some View {
        MoneyQRCode(url: url, side: 240)
        Text(copied ? "Link copied" : url)
            .scaledFont(12)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .textSelection(.enabled)
            .accessibilityIdentifier("businessCatalog.link.url")
        MoneyLinkActions(url: url, showsPrint: true, printTitle: row.name) { copied = true }
        if row.status == .active, let path = URL(string: url)?.path() {
            Button("See it as a customer") {
                dismiss()
                DeepLinkRouter.shared.handle(path: path + query)
            }
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.business)
            .frame(minHeight: 44)
            .buttonStyle(.plain)
            .accessibilityIdentifier("businessCatalog.link.preview")
        }
        Text("Put it on your website, in a message to your regulars, or on your counter. Nobody needs an account to open it.")
            .scaledFont(13)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
    }
}
