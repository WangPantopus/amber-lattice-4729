//
//  SuggestedShop.swift
//  Pantopus
//
//  "Check out" on an order Pantopus suggested: the shop's page with the bag filled, over the conversation or the answer the
//  button stands in. Back returns to it as it was, with "Show me something else", instead of leaving the person on Today
//  with the answer gone. A link followed from the shop (a chat, a notification) puts it away first, as it does a checkout.
//

import SwiftUI
import UIKit

@MainActor
enum SuggestedShop {
    private final class Shown {
        weak var controller: UIViewController?
    }

    /// False for a link that is no suggestion of ours.
    static func open(_ path: String, tabs: RootTabModel?) -> Bool {
        guard StorefrontLink.isSuggestion(path), let url = URL(string: DeepLinkRouter.normalizeIncoming(path)),
              case let .businessProfile(business) = DeepLinkRouter.shared.resolve(url: url), let link = StorefrontLink(url),
              let checkout = CheckoutWindow.shared.checkout(in: tabs?.sceneID) else { return false }
        let shown = Shown()
        let close: @MainActor () -> Void = { [weak checkout] in
            if let controller = shown.controller { checkout?.close(controller) }
        }
        // Taken by the page made after this.
        StorefrontOpening.want(link, business: business)
        let screen = SuggestedShopScreen(business: business, onClose: close)
            .dismissesKeyboardOnTapOutside()
            .environment(\.appSceneID, checkout.sceneID)
            .environment(tabs)
        let controller = UIHostingController(rootView: screen)
        shown.controller = controller
        return checkout.show(controller, takesItsSheets: true, leave: close)
    }
}

private struct SuggestedShopScreen: View {
    let business: String
    let onClose: @MainActor () -> Void
    /// "Contact", over the shop.
    @State private var chat: InboxConversationDestination?
    @State private var shared: ShareTextItem?
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            BusinessProfileView(
                businessId: business,
                onBack: onClose,
                onOpenMessages: { chat = $0 },
                onShare: { shared = ShareTextItem(text: $0) },
                onOpenWebsite: { openURL($0) },
                onEdit: { id in
                    onClose()
                    DeepLinkRouter.shared.handle(path: "/businesses/\(id)/page-editor")
                }
            )
            .systemShareSheet(item: $shared) { [$0.text] }
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            .opensPagesOver()
            .navigationDestination(item: $chat) { conversation($0) }
        }
        .accessibilityIdentifier("suggestedShop")
    }

    private func conversation(_ destination: InboxConversationDestination) -> some View {
        ChatConversationView(
            viewModel: ChatConversationViewModel(
                mode: destination.threadMode,
                counterparty: destination.counterparty,
                counterpartyAvatarURL: destination.avatarURL.flatMap(URL.init(string:)),
                currentUserId: PlansStoreReads.viewerId ?? "",
                initialTopic: destination.initialTopic
            ),
            mode: destination.kind
        ) { chat = nil }
            .toolbar(.hidden, for: .navigationBar)
            .readableColumn()
    }
}
