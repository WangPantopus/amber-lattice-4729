//
//  StorefrontItemSheet.swift
//  Pantopus
//
//  One item before it goes in the bag (Wave D): its photo and words, the choices it is made with, a note, how many.
//  Opened from a row of the storefront, and over a Moment that sells the item. With a photo, or with many choices, it is as
//  wide as a page on an iPad: the photo large beside the choices, the button under them (`StorefrontItemPlaces`). On a shop's own
//  page it can be watched from here; sold out, that is what is left to do.
//

import SwiftUI

@MainActor
struct StorefrontItemSheet: View {
    let item: StorefrontItem
    /// Whose it is, for "How you can get it"; nil over a Moment, and over the bag, which says where and when itself.
    var shop: StorefrontShop?
    let onAdd: @MainActor (StorefrontBagLine) -> Void
    /// Adds it and goes straight to the bag; nil leaves the one button.
    var onBuyNow: (@MainActor (StorefrontBagLine) -> Void)?
    /// False where the sheet it is in chooses the size (the Moment buy sheet, which turns into the bag).
    var sizesItself = true
    /// The line it is in the bag already, whose options are chosen again.
    private let before: StorefrontBagLine?
    @State private var chosen: [String: [String]]
    @State private var note: String
    @State private var quantity: Int
    /// The sheet's width, and how tall what is in it and the button's bar are, for a card sized to them.
    @State private var width: CGFloat = 0
    @State private var height: CGFloat = 0
    @State private var barHeight: CGFloat = 0
    /// How tall "Watch this item" is, as it opens and closes.
    @State private var watchHeight: CGFloat = 0
    @State private var hasPassed = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.savedProducts) private var savedProducts

    init(
        item: StorefrontItem,
        shop: StorefrontShop? = nil,
        before: StorefrontBagLine? = nil,
        sizesItself: Bool = true,
        onBuyNow: (@MainActor (StorefrontBagLine) -> Void)? = nil,
        onAdd: @escaping @MainActor (StorefrontBagLine) -> Void
    ) {
        self.item = item
        self.shop = shop
        self.sizesItself = sizesItself
        self.onAdd = onAdd
        self.onBuyNow = onBuyNow
        // A needed choice starts on its first option when that costs nothing more.
        let usual = item.options.compactMap { group -> (String, [String])? in
            guard group.required, let first = group.left.first, first.priceDeltaCents == 0 else { return nil }
            return (group.id, [first.id])
        }
        // What was chosen before and is still there stays; nothing else is chosen for them.
        let kept = before.map { line in
            item.options.map { group -> (String, [String]) in
                let still = group.left.map(\.id).filter { id in line.options.contains { $0.id == id } }
                return (group.id, Array(still.prefix(max(1, group.maxSelect))))
            }
        }
        self.before = before
        _chosen = State(initialValue: Dictionary(kept ?? usual) { first, _ in first })
        _note = State(initialValue: before?.note ?? "")
        _quantity = State(initialValue: before?.quantity ?? 1)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                sections
                    .padding(.vertical, Spacing.s4)
                    .padding(.horizontal, margin)
                    .frame(maxWidth: isBeside ? .infinity : 640)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
                    .frame(maxWidth: .infinity)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle(item.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .accessibilityIdentifier("storefront.item.cancel")
                }
                if savedProducts != nil {
                    ToolbarItem(placement: .primaryAction) { SaveProductButton(id: item.id, name: item.name) }
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { bottom }
        }
        .savedProductToasts(savedProducts, offersView: false, bottom: barHeight + Spacing.s2)
        // Over a Moment ("Order now") it opens whole: at half height assistive tools found only the Moment behind it.
        .modifier(StorefrontItemSheetSize(
            sizesItself: sizesItself,
            // At the largest text sizes half a screen has no room for what stands at its foot.
            detents: item.options.isEmpty && onBuyNow == nil && !typeSize.isAccessibilitySize ? [.medium, .large] : [.large],
            groups: item.options.count,
            choices: item.options.reduce(0) { $0 + $1.options.count },
            saysHow: shop != nil,
            isSoldOut: isSoldOut,
            watchHeight: watchHeight,
            pageHeight: fillsAPage ? height + barHeight : nil
        ))
        .dismissesKeyboardOnTapOutside()
        .keepsTypedWords(note != before?.note ?? "")
        .accessibilityIdentifier("storefront.itemSheet")
        .closesOnEscape("Cancel", enabled: note == before?.note ?? "") { dismiss() }
        // Its last moment to order passes while the sheet is open.
        .task { hasPassed = await item.batch?.closes() == true }
    }

    /// On a shop's own page; over the bag and over a Moment it is said there.
    private var isSoldOut: Bool {
        shop != nil && before == nil && (item.whyNot != nil || hasPassed)
    }

    // MARK: - One column, or the photo beside the choices

    /// Its photo, or many choices, are worth a page's width on a big screen; anything else is a small card.
    private var fillsAPage: Bool {
        WideLayout.mayBeBigScreen && (item.imageURL != nil || StorefrontItemPlaces.isLong(item))
    }

    private var isBeside: Bool {
        fillsAPage && WideLayout.splits(width: width, dynamicTypeSize: typeSize)
    }

    private var margin: CGFloat {
        isBeside ? WideLayout.margin(in: width) : Spacing.s4
    }

    /// One of the two columns.
    private var column: CGFloat {
        (width - 2 * margin - WideLayout.gap) / 2
    }

    /// In one column the order they are written in, as on a phone.
    private var sections: some View {
        let places = StorefrontItemPlaces(item, column: isBeside ? column : 0)
        return WideColumns {
            if isBeside, let photo = item.imageURL {
                StorefrontItemPicture(url: photo, size: column)
                    .placeColumn(.leading, order: 0)
            }
            heading
                .padding(.top, isBeside ? Spacing.s4 : Spacing.s0)
                .placeColumn(isSoldOut ? .leading : places.words, order: 1, trimsTop: Spacing.s4)
            if isSoldOut {
                nextSteps
                    .placeColumn(.trailing, order: 2, trimsTop: Spacing.s5)
            } else {
                toOrder(places, order: 2)
            }
        }
    }

    /// Its choices, how it can be had, a note and how many, and the watch.
    @ViewBuilder private func toOrder(_ places: StorefrontItemPlaces, order: Int) -> some View {
        let rest = order + item.options.count
        ForEach(Array(item.options.enumerated()), id: \.element.id) { index, group in
            options(group)
                .padding(.top, Spacing.s5)
                .placeColumn(index < places.choicesLeft ? .leading : .trailing, order: order + index, trimsTop: Spacing.s5)
        }
        // Before the note: at half height it is what shows.
        if let shop {
            StorefrontHowToGet(item: item, shop: shop)
                .padding(.top, Spacing.s5)
                .placeColumn(places.rest, order: rest, trimsTop: Spacing.s5)
        }
        PantopusTextField(
            "Anything to say about it? (optional)",
            text: $note,
            placeholder: "Light ice, no nuts…",
            identifier: "storefront.item.note"
        )
        .onChange(of: note) { _, new in if new.count > 200 { note = String(new.prefix(200)) } }
        .padding(.top, Spacing.s5)
        .placeColumn(places.rest, order: rest + 1, trimsTop: Spacing.s5)
        HStack {
            Text("How many")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Spacer()
            StorefrontQuantity(quantity: quantity, least: 1, name: item.name) { quantity = $0 }
        }
        .padding(.top, Spacing.s5)
        .placeColumn(places.rest, order: rest + 2, trimsTop: Spacing.s5)
        watch
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { watchHeight = $0 }
            .padding(.top, shop != nil && before == nil ? Spacing.s5 : Spacing.s0)
            .placeColumn(places.rest, order: rest + 3, trimsTop: Spacing.s5)
    }

    /// Only on a shop's own page: over the bag there is no page to come back to, and over a Moment it is the Moment that sells it.
    @ViewBuilder private var watch: some View {
        if let shop, before == nil {
            StorefrontWatchItem(
                item: item,
                shop: shop,
                optionIds: line.options.map(\.id),
                missing: missing?.name,
                onLeave: { leave($0) },
                choices: { ForEach(item.options) { options($0) } }
            )
        }
    }

    /// The small picture beside the words, larger in a wide sheet of one column; none where the photo stands large.
    private var heading: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            if !isBeside || item.imageURL == nil {
                StorefrontItemPicture(url: item.imageURL, size: item.imageURL != nil && WideLayout.isBigScreen && width >= 560 ? 160 : 84)
            }
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(item.service.priceLabel)
                    .scaledFont(18, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                if let detail = item.service.detail, !detail.isEmpty {
                    Text(detail)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let onlyAt = item.onlyAt {
                    Text(onlyAt)
                        .scaledFont(13, weight: .medium)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let batch = item.batch, item.whyNot == nil {
                    StorefrontBatchWords(batch: batch, size: 14)
                        .accessibilityIdentifier("storefront.item.batch")
                }
                if let was = item.wasForWords {
                    Text(was)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("storefront.item.wasFor")
                }
            }
            Spacer(minLength: Spacing.s0)
        }
    }

    // MARK: - Choices

    private func options(_ group: StorefrontModifierGroupDTO) -> some View {
        StorefrontItemChoices(group: group, picked: Binding(get: { chosen[group.id] ?? [] }, set: { chosen[group.id] = $0 }))
    }

    /// The first needed choice still open.
    private var missing: StorefrontModifierGroupDTO? {
        item.options.first { $0.required && (chosen[$0.id] ?? []).isEmpty }
    }

    private var line: StorefrontBagLine {
        let picked = item.options.flatMap { group in
            group.options.filter { (chosen[group.id] ?? []).contains($0.id) }
        }
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return StorefrontBagLine(
            itemId: item.id,
            name: item.name,
            imageURL: item.imageURL?.absoluteString,
            priceCents: item.priceCents ?? 0,
            options: picked.map { StorefrontBagOption(id: $0.id, name: $0.name, priceDeltaCents: $0.priceDeltaCents) },
            note: words.isEmpty ? nil : words,
            quantity: quantity
        )
    }

    // MARK: - Into the bag

    private var bottom: some View {
        HStack(spacing: WideLayout.gap) {
            // Under the choices, not under the photo.
            if isBeside { Color.clear.frame(maxWidth: .infinity, maxHeight: 1) }
            VStack(spacing: Spacing.s2) {
                if isSoldOut {
                    Text(item.goneWords(shop: shop?.name ?? ""))
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("storefront.item.soldOutNow")
                    Text(item.laterWords(shop: shop?.name ?? ""))
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                    button(
                        shop?.sellsOther(than: item.id) == true ? "See what else \(shop?.name ?? "") has" : "Close",
                        enabled: true,
                        filled: true
                    ) { dismiss() }
                        .accessibilityIdentifier("storefront.item.seeRest")
                } else {
                    intoBag
                }
            }
        }
        .padding(.horizontal, margin)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: isBeside ? .infinity : 640)
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 }
        .background(Theme.Color.appSurface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }

    /// "Order now" and "Add to bag".
    @ViewBuilder private var intoBag: some View {
        if let onBuyNow {
            button("Order now", enabled: missing == nil, filled: true) {
                onBuyNow(line)
            }
            .accessibilityIdentifier("storefront.item.buyNow")
        }
        button(addTitle, enabled: missing == nil, filled: onBuyNow == nil) {
            onAdd(line)
            dismiss()
        }
        .accessibilityIdentifier("storefront.item.addToBag")
    }

    private var addTitle: String {
        if let missing { return "Choose \(missing.name)" }
        return "\(before != nil ? "Update bag" : "Add to bag") \u{00B7} \(BusinessMoneyFormat.money(line.eachCents * quantity))"
    }
}

private extension StorefrontItemSheet {
    func button(_ title: String, enabled: Bool, filled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(filled ? Theme.Color.appTextInverse : Theme.Color.business)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s1)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(
                    filled ? Theme.Color.businessSolid : Theme.Color.businessBg,
                    in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                )
                .pointerLift()
                .opacity(enabled ? 1 : 0.5)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }
}

// MARK: - What has gone

extension StorefrontItemSheet {
    /// What can be done about what has gone: the same thing at another shop, and the watch.
    private var nextSteps: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if let shop, before == nil {
                StorefrontElsewhere(item: item, shop: shop, onOpen: leave)
            }
            watch
                .padding(.top, shop != nil && before == nil ? Spacing.s5 : Spacing.s0)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { watchHeight = $0 }
    }

    /// Off this sheet, and to a link once the sheet is off the page.
    private func leave(_ link: String) {
        dismiss()
        Task {
            try? await Task.sleep(for: .milliseconds(500))
            DeepLinkRouter.shared.handle(path: link)
        }
    }
}

/// − 2 +, with 44-point targets.
@MainActor
struct StorefrontQuantity: View {
    let quantity: Int
    /// 0 where taking away the last one removes the line.
    var least = 0
    let name: String
    let onChange: @MainActor (Int) -> Void

    var body: some View {
        HStack(spacing: Spacing.s1) {
            step(quantity <= 1 && least == 0 ? .trash2 : .minus, enabled: quantity > least) { onChange(quantity - 1) }
            Text("\(quantity)")
                .scaledFont(15, weight: .bold)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .frame(minWidth: 24)
            step(.plus, enabled: quantity < StorefrontBagLine.mostOfOne) { onChange(quantity + 1) }
        }
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("How many \(name)")
        .accessibilityValue("\(quantity)")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: if quantity < StorefrontBagLine.mostOfOne { onChange(quantity + 1) }
            case .decrement: if quantity > least { onChange(quantity - 1) }
            @unknown default: break
            }
        }
        .accessibilityIdentifier("storefront.quantity")
    }

    private func step(_ icon: PantopusIcon, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 15, strokeWidth: 2.4, color: enabled ? Theme.Color.appText : Theme.Color.appTextMuted)
                .frame(width: 34, height: 34)
                .background(Circle().fill(Theme.Color.appSurfaceSunken))
                .pointerHighlight(cornerRadius: Radii.pill)
                .hitArea(horizontal: 5, vertical: 5)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }
}
