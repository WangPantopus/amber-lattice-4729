//
//  StorefrontTile.swift
//  Pantopus
//
//  Something the business sells, as a tile with its photo on top: the storefront of a page on a big screen. It says and
//  does what the phone's row does (`StorefrontItemRow`).
//

import SwiftUI

@MainActor
struct StorefrontTile: View {
    let item: StorefrontItem
    let inBag: Int
    let actions: StorefrontActions

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Group {
                if actions.opens(item) {
                    Button { actions.onOpen(item) } label: { face.contentShape(Rectangle()) }
                        .buttonStyle(.plain)
                        .accessibilityHint("Opens the item")
                } else {
                    face
                }
            }
            // Its own height, however tall the tile: sharing the tile's with the space under it would shrink the photo.
            .fixedSize(horizontal: false, vertical: true)
            // The buttons of a row stand on one line, however long the words over them are.
            Spacer(minLength: Spacing.s0)
            StorefrontItemControl(item: item, actions: actions, fillsWidth: true)
                .padding(.horizontal, Spacing.s3)
                .padding(.bottom, Spacing.s3)
        }
        // As tall as the tallest of its row.
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .pointerCardHover()
        .overlay(alignment: .topTrailing) {
            SaveProductButton(id: item.id, name: item.name, look: .onPhoto).padding(Spacing.s2)
        }
        .accessibilityElement(children: .contain)
        .markedOnPage(actions.marked == item.id)
        .accessibilityIdentifier("storefront.item.\(item.id)")
    }

    private var face: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            picture
            StorefrontItemWords(item: item, inBag: inBag, isStacked: true)
                .padding(Spacing.s3)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    private var picture: some View {
        Theme.Color.businessBg
            .aspectRatio(4 / 3, contentMode: .fit)
            .overlay {
                if let url = item.imageURL {
                    CachedAsyncImage(url: url, maxPixelSize: 750) { phase in
                        if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
                    }
                } else {
                    Icon(.shoppingBag, size: 34, color: Theme.Color.business)
                }
            }
            .clipped()
            .opacity(item.inStock ? 1 : 0.5)
            // A filling photo reaches past its frame, over the tile beside it.
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
