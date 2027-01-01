//
//  DispatchNeedGoodsPanel.swift
//  Pantopus
//
//  An item ask in "What do you need?" (Track A Sub-Wave 2C; addendum `ta-goods` 2C.7): items near them that match
//  (each card without the owner), or, when nothing matches, one calm sentence and "Watch for one" (Demand Watch,
//  D2-INV-4), or "Put it up" for something they want to sell, lend or give away.
//

import SwiftUI

struct DispatchNeedGoodsPanel: View {
    let goods: DispatchDraftGoodsExtras
    let isSending: Bool
    let onPutUp: @MainActor () -> Void
    let onOpen: @MainActor (String) -> Void
    let onWatch: @MainActor () async -> Void

    /// A match's narrowest row on a big screen, where two stand next to each other; it grows with the text.
    @ScaledMetric private var narrowestMatch: CGFloat = 250

    /// An item ask: matches near them (never the owner), the watch offer when nothing matches, or "put it up".
    var body: some View {
        DispatchPanel(identifier: "dispatch.need.goods") {
            if goods.goodsNext == "create_item" {
                DispatchNote(text: "Snap a few photos and Pantopus drafts it for you.", icon: .camera)
                PrimaryButton(title: "Put it up") { onPutUp() }
                    .accessibilityIdentifier("dispatch.need.putUp")
            }
            if WideLayout.isBigScreen, !goods.matches.isEmpty {
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: narrowestMatch), spacing: Spacing.s4)],
                    alignment: .leading,
                    spacing: Spacing.s4
                ) {
                    matches(photoSize: 72)
                }
            } else {
                matches(photoSize: 56)
            }
            if goods.matches.isEmpty, let offer = goods.watchOffer, offer.canWatch {
                DispatchNote(
                    text: offer.sentence ?? "Nothing like that nearby right now. Want a quiet heads-up when one comes up?",
                    icon: .bellRing
                )
                PrimaryButton(title: "Watch for one", isLoading: isSending) { await onWatch() }
                    .accessibilityIdentifier("dispatch.need.watch")
            }
        }
    }

    private func matches(photoSize: CGFloat) -> some View {
        ForEach(goods.matches) { card in
            Button { onOpen(card.dispatchId) } label: {
                HStack(spacing: Spacing.s3) {
                    Color.clear.frame(width: photoSize, height: photoSize)
                        .overlay {
                            CachedAsyncImage(url: card.photoUrls.first.flatMap(URL.init(string:)), keepsOnDisk: false) { image in
                                image.resizable().scaledToFill()
                            } placeholder: { Theme.Color.appSurfaceSunken }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(card.title ?? "An item").scaledFont(15, weight: .semibold).foregroundStyle(Theme.Color.appText)
                        Text([card.priceText, card.distanceLabel].compactMap { $0 }.joined(separator: " \u{00B7} "))
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Spacer(minLength: 0)
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerRowHover(cornerRadius: Radii.md)
            .accessibilityIdentifier("dispatch.need.match.\(card.dispatchId)")
        }
    }
}
