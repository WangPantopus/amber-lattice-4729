//
//  StorefrontItemSheet.swift
//  Pantopus
//
//  One item before it goes in the bag (Wave D): its photo and words, the choices it is made with, a note, how many.
//  Opened from a row of the storefront, and over a Moment that sells the item. With a photo, or with many choices, it is as
//  wide as a page on an iPad: the photo large beside the choices, the button under them (`StorefrontItemPlaces`).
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
            guard group.required, let first = group.options.first, first.priceDeltaCents == 0 else { return nil }
            return (group.id, [first.id])
        }
        // What was chosen before and is still there stays; nothing else is chosen for them.
        let kept = before.map { line in
            item.options.map { group -> (String, [String]) in
                let still = group.options.map(\.id).filter { id in line.options.contains { $0.id == id } }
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
        .modifier(ItemSheetSize(
            sizesItself: sizesItself,
            detents: item.options.isEmpty && onBuyNow == nil ? [.medium, .large] : [.large],
            groups: item.options.count,
            choices: item.options.reduce(0) { $0 + $1.options.count },
            saysHow: shop != nil,
            pageHeight: fillsAPage ? height + barHeight : nil
        ))
        .dismissesKeyboardOnTapOutside()
        .keepsTypedWords(isTyping)
        .accessibilityIdentifier("storefront.itemSheet")
        .closesOnEscape("Cancel", enabled: !isTyping) { dismiss() }
    }

    private var isTyping: Bool {
        note != before?.note ?? ""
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
        let rest = 2 + item.options.count
        return WideColumns {
            if isBeside, let photo = item.imageURL {
                StorefrontItemPicture(url: photo, size: column)
                    .placeColumn(.leading, order: 0)
            }
            heading
                .padding(.top, isBeside ? Spacing.s4 : Spacing.s0)
                .placeColumn(places.words, order: 1, trimsTop: Spacing.s4)
            if item.inStock {
                ForEach(Array(item.options.enumerated()), id: \.element.id) { index, group in
                    options(group)
                        .padding(.top, Spacing.s5)
                        .placeColumn(index < places.choicesLeft ? .leading : .trailing, order: 2 + index, trimsTop: Spacing.s5)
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
            } else {
                Text(soldOutWords)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Spacing.s4)
                    .placeColumn(places.words, order: 2, trimsTop: Spacing.s4)
                    .accessibilityIdentifier("storefront.item.soldOutWords")
            }
        }
    }

    private var soldOutWords: String {
        before == nil
            ? "It's sold out right now."
            : "It sold out while it was in your bag. Take it out to go on."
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
            }
            Spacer(minLength: Spacing.s0)
        }
    }

    // MARK: - Choices

    private func options(_ group: StorefrontModifierGroupDTO) -> some View {
        let picked = chosen[group.id] ?? []
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(group.name)
                    .scaledFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(hint(group))
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            ForEach(group.options) { option in
                let on = picked.contains(option.id)
                Button { toggle(option, in: group) } label: {
                    HStack(spacing: Spacing.s3) {
                        Icon(on ? .checkCircle : .circle, size: 18, color: on ? Theme.Color.business : Theme.Color.appTextMuted)
                        Text(option.name)
                            .scaledFont(14, weight: on ? .semibold : .regular)
                            .foregroundStyle(Theme.Color.appText)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: Spacing.s2)
                        if option.priceDeltaCents != 0 {
                            Text("+\(BusinessMoneyFormat.money(option.priceDeltaCents))")
                                .scaledFont(13)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 46)
                    .background(
                        on ? Theme.Color.businessBg : Theme.Color.appSurface,
                        in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .stroke(on ? Theme.Color.business : Theme.Color.appBorder, lineWidth: 1)
                    )
                    .pointerCardHover()
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                .accessibilityIdentifier("storefront.option.\(option.id)")
            }
        }
    }

    private func hint(_ group: StorefrontModifierGroupDTO) -> String {
        let most = group.maxSelect > 1 ? "up to \(min(group.maxSelect, group.options.count))" : nil
        return [group.required ? "Required" : "Optional", most].compactMap { $0 }.joined(separator: ", ")
    }

    private func toggle(_ option: StorefrontModifierGroupDTO.Option, in group: StorefrontModifierGroupDTO) {
        var picked = chosen[group.id] ?? []
        if let index = picked.firstIndex(of: option.id) {
            // The one answer to a needed choice is changed by picking another.
            if group.required, picked.count == 1 { return }
            picked.remove(at: index)
        } else if group.maxSelect == 1 {
            picked = [option.id]
        } else if picked.count < group.maxSelect {
            picked.append(option.id)
        }
        chosen[group.id] = picked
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
                if !item.inStock {
                    ItemSheetButton(title: before == nil ? "Close" : "Back to your bag", enabled: true, filled: true) { dismiss() }
                        .accessibilityIdentifier("storefront.item.back")
                } else {
                    buying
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

    @ViewBuilder private var buying: some View {
        if let onBuyNow {
            ItemSheetButton(title: "Order now", enabled: missing == nil, filled: true) {
                onBuyNow(line)
            }
            .accessibilityIdentifier("storefront.item.buyNow")
        }
        ItemSheetButton(title: addTitle, enabled: missing == nil, filled: onBuyNow == nil) {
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

/// Where an item's parts stand in two columns, so that both sides end about level.
@MainActor
private struct StorefrontItemPlaces {
    /// The price and what it is: under the photo, or at the top of the other side where there is nothing to choose.
    var words = PlaceColumn.leading
    /// Without a photo, so many groups of choices follow the words on the left.
    var choicesLeft = 0
    /// What to say about it, and how many.
    var rest = PlaceColumn.trailing

    /// The words, and the note with how many, at the default text size.
    private static let wordsHeight: CGFloat = 100
    private static let restHeight: CGFloat = 156

    /// `column`: a column's width, which is the photo's height.
    init(_ item: StorefrontItem, column: CGFloat) {
        let choices = item.options.map(Self.height)
        if item.imageURL != nil {
            if choices.isEmpty { words = .trailing }
            rest = choices.reduce(0, +) <= column + Self.wordsHeight ? .trailing : .leading
        } else {
            let all = choices.reduce(Self.restHeight, +)
            // How far apart the two sides end with so many groups on the left.
            let apart = (0...choices.count).map { abs(Self.wordsHeight - all + 2 * choices.prefix($0).reduce(0, +)) }
            choicesLeft = apart.indices.min { apart[$0] < apart[$1] } ?? 0
        }
    }

    /// Too many choices for a small card.
    static func isLong(_ item: StorefrontItem) -> Bool {
        item.options.count > 1 && item.options.map(height).reduce(0, +) > 440
    }

    /// A group's title and a row for each of its choices.
    private static func height(_ group: StorefrontModifierGroupDTO) -> CGFloat {
        42 + 54 * CGFloat(group.options.count)
    }
}

/// The item sheet's size: sized to the item on an iPad and by its detents on a phone, unless the sheet it is in sizes
/// itself; the drag handle shows either way.
private struct ItemSheetSize: ViewModifier {
    let sizesItself: Bool
    let detents: Set<PresentationDetent>
    let groups: Int
    let choices: Int
    /// With "How you can get it" under the rest.
    let saysHow: Bool
    /// How tall what is in it is, for one that is as wide as a page on an iPad; nil for a small card.
    let pageHeight: CGFloat?
    /// The iPad card's height at the default text size: the picture, a note, how many and the button, and a title for
    /// each group of choices with a row for each choice.
    @ScaledMetric(relativeTo: .body) private var plainHeight: CGFloat = 440
    @ScaledMetric(relativeTo: .body) private var groupHeight: CGFloat = 46
    @ScaledMetric(relativeTo: .body) private var choiceHeight: CGFloat = 54
    @ScaledMetric(relativeTo: .body) private var howHeight: CGFloat = 200

    func body(content: Content) -> some View {
        if sizesItself, let pageHeight {
            content
                .quoteCardHeight(pageHeight)
                .presentationSizingPageFittedOnIPad(detents, dragIndicator: .visible)
        } else if sizesItself {
            content
                .frame(
                    idealHeight: plainHeight + groupHeight * CGFloat(groups) + choiceHeight * CGFloat(choices) + (saysHow ? howHeight : 0)
                )
                .presentationDetentsFittingContentOnIPad(detents, dragIndicator: .visible)
        } else {
            content.presentationDragIndicator(.visible)
        }
    }
}

/// A button of the bar under the item.
private struct ItemSheetButton: View {
    let title: String
    let enabled: Bool
    let filled: Bool
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(filled ? Theme.Color.appTextInverse : Theme.Color.business)
                .multilineTextAlignment(.center)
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
