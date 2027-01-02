//
//  StorefrontSection.swift
//  Pantopus
//
//  What a business sells, on its page (Wave D): pills for its categories, a search box in a long menu, and each item
//  with Add, Options, Sold out, or the Book and Ask for a quote it already had. Shown in place of the Services list
//  while the business takes orders. A list on a phone; on a big screen, tiles with their photos (`StorefrontTile`).
//

import SwiftUI

@MainActor
struct StorefrontSection: View {
    let storefront: Storefront
    let businessId: String
    let actions: StorefrontActions

    init(storefront: Storefront, businessId: String, actions: StorefrontActions) {
        self.storefront = storefront.adding(actions.further)
        self.businessId = businessId
        self.actions = actions
    }

    @State private var bags = StorefrontBags.shared
    @State private var category: String?
    @State private var words = ""
    @State private var showsAll = false
    @FocusState private var searching: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.scrollToMenuSearch) private var scrollToMenuSearch
    @Environment(\.scrollToMenuItem) private var scrollToMenuItem
    @Environment(\.isOpenedBesideList) private var isOpenedBesideList
    /// How many rows show before "See all".
    static let rowsFirst = 8

    /// A big screen shows tiles where the business has photos to show. A menu in words reads best as a list, and so does
    /// everything at the accessibility text sizes.
    private var drawsTiles: Bool {
        WideLayout.isBigScreen && storefront.hasPhotos && !typeSize.isAccessibilitySize
    }

    /// How many items show before "See all": tiles stand two, three or four to a row.
    private var shownFirst: Int {
        drawsTiles ? 12 : Self.rowsFirst
    }

    private var found: [StorefrontItem] {
        let typed = SearchWords(words)
        return storefront.items.showing(actions.marked, within: shownFirst).filter { item in
            (category == nil || item.category == category) && item.matches(typed)
        }
    }

    private var isNarrowed: Bool {
        category != nil || !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        if storefront.isUnread { StorefrontUnread(storefront: storefront, actions: actions) } else { menu }
    }

    private var menu: some View {
        let found = found
        let hidesSome = !isNarrowed && found.count > shownFirst
        return VStack(alignment: .leading, spacing: Spacing.s0) {
            BizSectionHeader(
                title: storefront.commerce.ways.isEmpty ? "Order for pickup" : "Order",
                seeAll: hidesSome ? (showsAll ? "Show fewer" : "See all \(found.count)") : nil
            ) { withAnimation(.easeInOut(duration: 0.2)) { showsAll.toggle() } }
            notice
            if !storefront.commerce.ways.isEmpty { ways.padding(.bottom, Spacing.s2) }
            if storefront.isLong { searchBox.id(MenuSearch.mark).padding(.bottom, Spacing.s2) }
            if storefront.categories.count > 1 { pills.padding(.bottom, Spacing.s2) }
            let shown = hidesSome && !showsAll ? Array(found.prefix(shownFirst)) : found
            if found.isEmpty {
                EmptyBlock(icon: .searchX, title: "Nothing matches", message: "Try another word or category.")
            } else if drawsTiles {
                tiles(shown)
            } else {
                StorefrontRows(items: shown, actions: actions) { bags.count($0.id, at: businessId) }
            }
        }
        .offersKeys(search: searchKey)
        .onChange(of: actions.marked, initial: true) { showMarked() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storefront")
    }

    private func showMarked() {
        guard let marked = actions.marked else { return }
        (category, words) = (nil, "")
        scrollToMenuItem?(marked)
    }

    /// What ⌘F does on the page of a business with a long menu. Beside a list it stays the list's own search.
    private var searchKey: AppCommandAction? {
        guard storefront.isLong, !isOpenedBesideList else { return nil }
        return AppCommandAction(title: "Search the Menu") {
            scrollToMenuSearch?()
            searching = true
        }
    }

    @ViewBuilder private var notice: some View {
        if let coupon = bags.waitingCoupon(businessId), bags.bag(businessId) == nil {
            StorefrontNotice(icon: .ticket, text: "Your coupon is waiting: \(coupon.label). It comes off at checkout.")
                .padding(.bottom, Spacing.s2)
                .accessibilityIdentifier("storefront.coupon")
        }
        if !storefront.isPaused(), storefront.places.count > 1,
           storefront.commerce.prepaidAvailable || storefront.commerce.payAtPickupAvailable,
           storefront.places.contains(where: { storefront.openNow[$0.id] != storefront.commerce.openForOrdersNow }) {
            StorefrontNotice(icon: .clock, text: "Pickup hours vary by location. Check your pickup location in the bag.", tone: .info)
                .padding(.bottom, Spacing.s2)
        } else if let closed = storefront.closedLine() {
            let takes = storefront.isOpenForLater || storefront.isOpenForBatch
            StorefrontNotice(icon: .clock, text: closed, tone: takes ? .info : .warning)
                .padding(.bottom, Spacing.s2)
                .accessibilityIdentifier("storefront.closed")
        } else if let minutes = storefront.commerce.defaultPrepMinutes {
            let later = storefront.commerce.scheduledPickup ? ", or pick a later day" : ""
            Text("Usually ready in about \(minutes) min\(later). No fee is added.")
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, Spacing.s2)
        }
    }

    /// The ways beside pickup: what each costs, from when it is free and the smallest order.
    private var ways: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ForEach(storefront.commerce.ways, id: \.kind) { way in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Icon(way.kind == "delivery" ? .truck : .package, size: 16, color: Theme.Color.business)
                        .accessibilityHidden(true)
                    Text(way.text)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storefront.ways")
    }

    private var searchBox: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.search, size: 16, color: Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
            TextField("Search the menu", text: $words)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .focused($searching)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .accessibilityIdentifier("storefront.search")
            if !words.isEmpty {
                Button { words = "" } label: {
                    Icon(.x, size: 14, color: Theme.Color.appTextSecondary)
                        .frame(width: 28, height: 28)
                        .pointerHighlight()
                        .hitArea(horizontal: 8, vertical: 8)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear the search")
            }
        }
        .padding(.horizontal, Spacing.s3)
        .frame(minHeight: 44)
        .typesInFieldOnTap($searching)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }

    private var pills: some View {
        BizChipRow(spacing: Spacing.s2) {
            pill("All", on: category == nil) { category = nil }
            ForEach(storefront.categories, id: \.self) { name in
                pill(name, on: category == name) { category = category == name ? nil : name }
            }
        }
        .accessibilityIdentifier("storefront.categories")
    }

    private func pill(_ title: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(12.5, weight: .semibold)
                .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                .lineLimit(1)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 32)
                .background(Capsule().fill(on ? Theme.Color.businessSolid : Theme.Color.appSurface))
                .overlay(Capsule().stroke(on ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                .pointerLift(cornerRadius: Radii.pill)
                .hitArea(vertical: 6)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }

    private func tiles(_ items: [StorefrontItem]) -> some View {
        LazyVGrid(
            columns: WideLayout.gridColumns(phone: 2, minimum: 160, spacing: Spacing.s3),
            alignment: .leading,
            spacing: Spacing.s3
        ) {
            ForEach(items) { item in
                StorefrontTile(item: item, inBag: bags.count(item.id, at: businessId), actions: actions)
            }
        }
    }
}

// MARK: - The rows

/// What it sells as a list, in one card.
@MainActor
struct StorefrontRows: View {
    let items: [StorefrontItem]
    let actions: StorefrontActions
    /// How many of an item are in the bag.
    var inBag: @MainActor (StorefrontItem) -> Int = { _ in 0 }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                StorefrontItemRow(item: item, inBag: inBag(item), actions: actions)
                if index != items.count - 1 {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.horizontal, 14)
                }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

// MARK: - A row

@MainActor
struct StorefrontItemRow: View {
    let item: StorefrontItem
    let inBag: Int
    let actions: StorefrontActions
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At the accessibility sizes the button goes under the words, which then have the row's width.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s3))
        layout {
            if actions.opens(item) {
                Button { actions.onOpen(item) } label: { words.contentShape(Rectangle()) }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the item")
            } else {
                words
            }
            if !typeSize.isAccessibilitySize { Spacer(minLength: Spacing.s0) }
            // Over the button, so the words keep the row's width; beside it where the button has a line of its own.
            let buttons = typeSize.isAccessibilitySize
                ? AnyLayout(HStackLayout(spacing: Spacing.s4))
                : AnyLayout(VStackLayout(alignment: .trailing, spacing: Spacing.s1))
            buttons {
                SaveProductButton(id: item.id, name: item.name)
                StorefrontItemControl(item: item, actions: actions)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .pointerRowHover()
        .accessibilityElement(children: .contain)
        .markedOnPage(actions.marked == item.id)
        .accessibilityIdentifier("storefront.item.\(item.id)")
    }

    private var words: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            StorefrontItemPicture(url: item.imageURL, size: 54)
                .opacity(item.inStock ? 1 : 0.5)
            StorefrontItemWords(item: item, inBag: inBag)
        }
        .accessibilityElement(children: .combine)
    }
}

/// What an item is and costs, and how many are in the bag or that few are left.
@MainActor
struct StorefrontItemWords: View {
    let item: StorefrontItem
    let inBag: Int
    /// The bag's count goes under the price, in a tile too narrow for both on a line.
    var isStacked = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(item.name)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(item.inStock ? Theme.Color.appText : Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let detail = item.service.detail, !detail.isEmpty {
                Text(detail)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(2)
            }
            if let onlyAt = item.onlyAt {
                Text(onlyAt)
                    .scaledFont(12, weight: .medium)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("storefront.item.onlyAt")
            }
            if let ways = item.waysText {
                Text(ways)
                    .scaledFont(12)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("storefront.item.ways")
            }
            let line = isStacked
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                : AnyLayout(HStackLayout(spacing: Spacing.s2))
            line {
                Text(item.service.priceLabel)
                    .scaledFont(13, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                if inBag > 0 {
                    Text("\(inBag) in your bag")
                        .scaledFont(12, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                } else if item.lowStock, item.inStock {
                    Text("Only a few left")
                        .scaledFont(12, weight: .semibold)
                        .foregroundStyle(Theme.Color.warningStrong)
                }
            }
            if let batch = item.batch, item.whyNot == nil {
                StorefrontBatchWords(batch: batch)
            }
        }
        .multilineTextAlignment(.leading)
    }
}

/// An item's one button: into the bag, its choices, Book or Ask for a quote; or "Sold out".
@MainActor
struct StorefrontItemControl: View {
    let item: StorefrontItem
    let actions: StorefrontActions
    /// As wide as the tile it ends.
    var fillsWidth = false
    @Environment(\.serviceWayOpener) private var wayOpener

    var body: some View {
        if let why = item.whyNot {
            Text(why.words)
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s3)
                .frame(maxWidth: fillsWidth ? .infinity : nil, minHeight: fillsWidth ? 34 : 30)
                .background(Theme.Color.appSurfaceSunken, in: Capsule())
                // "Not offered right now" takes two lines before it takes the name's room.
                .fixedSize(horizontal: !fillsWidth && why == .soldOut, vertical: true)
                .accessibilityIdentifier("storefront.item.soldOut")
        } else if !item.canOrder, !item.service.ways.isEmpty {
            waysButton(item.service)
        } else if !actions.canBuy {
            EmptyView()
        } else if item.canOrder {
            filled(item.options.isEmpty ? "Add" : "Options", icon: item.options.isEmpty ? .plus : nil) {
                if item.options.isEmpty { actions.onAdd(item) } else { actions.onOpen(item) }
            }
            .accessibilityLabel(item.options.isEmpty ? "Add \(item.name) to your bag" : "Choose options for \(item.name)")
            .accessibilityIdentifier(item.options.isEmpty ? "storefront.item.add" : "storefront.item.options")
        } else if let booking = item.service.booking {
            outlined("Book") { actions.onBook(booking) }
                .accessibilityLabel("Book \(item.name)")
                .accessibilityIdentifier("businessProfile.service.book")
        } else if item.service.asksQuote {
            outlined("Ask for a quote") { actions.onAskQuote(item.service) }
                .accessibilityLabel("Ask for a quote for \(item.name)")
                .accessibilityIdentifier("businessProfile.service.askQuote")
        }
    }

    /// One way is its own button; several open in a sheet.
    @ViewBuilder
    private func waysButton(_ service: BusinessServiceRow) -> some View {
        if service.ways.count == 1, let way = service.ways.first {
            outlined(way.label) { wayOpener?.open(service, way) }
                .accessibilityLabel("\(way.label), \(item.name)")
                .accessibilityIdentifier("serviceWay.\(way.key)")
        } else {
            outlined("Choose how") { wayOpener?.choose(service) }
                .accessibilityLabel("Choose how to get \(item.name)")
                .accessibilityIdentifier("storefront.item.ways")
        }
    }

    private func filled(_ title: String, icon: PantopusIcon?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                if let icon { Icon(icon, size: 13, strokeWidth: 2.6, color: Theme.Color.appTextInverse) }
                Text(title)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(maxWidth: fillsWidth ? .infinity : nil, minHeight: 34)
            .background(Theme.Color.businessSolid, in: Capsule())
            .fixedSize(horizontal: !fillsWidth, vertical: true)
            .pointerLift(cornerRadius: Radii.pill)
            .hitArea(horizontal: 4, vertical: 5)
        }
        .buttonStyle(.plain)
    }

    private func outlined(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .scaledFont(12.5, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s3)
                .frame(maxWidth: fillsWidth ? .infinity : nil, minHeight: 34)
                .background(Theme.Color.businessBg, in: Capsule())
                .pointerHighlight(cornerRadius: Radii.pill)
                .hitArea(horizontal: 4, vertical: 5)
        }
        .buttonStyle(.plain)
    }
}

/// An item's photo, or a quiet tile without one.
@MainActor
struct StorefrontItemPicture: View {
    let url: URL?
    let size: CGFloat
    var emptyIcon: PantopusIcon = .shoppingBag

    var body: some View {
        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            .fill(Theme.Color.businessBg)
            .frame(width: size, height: size)
            .overlay {
                if let url {
                    CachedAsyncImage(url: url, maxPixelSize: Int(size * 3)) { phase in
                        if let image = phase.image { image.resizable().scaledToFill() } else { Color.clear }
                    }
                } else {
                    Icon(emptyIcon, size: size * 0.4, color: Theme.Color.business)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .accessibilityHidden(true)
    }
}

// MARK: - The bag

/// "View bag (3) · $26.50", above the page's dock while something is in the bag.
@MainActor
struct StorefrontBagBar: View {
    let bag: StorefrontBag
    let action: @MainActor () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(.shoppingBag, size: 17, color: Theme.Color.appTextInverse)
                Text("View bag (\(bag.count))")
                    .scaledFont(15, weight: .bold)
                Spacer(minLength: Spacing.s2)
                Text(BusinessMoneyFormat.money(bag.roughCents))
                    .scaledFont(15, weight: .bold)
                    .monospacedDigit()
                Icon(.chevronRight, size: 16, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
            }
            .foregroundStyle(Theme.Color.appTextInverse)
            .padding(.horizontal, Spacing.s4)
            .frame(minHeight: 48)
            .background(Theme.Color.businessSolid, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .pantopusShadow(.md)
            .pointerLift(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .padBottomActionWidth()
        .besideFold()
        .padding(.horizontal, 14)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel("View bag, \(bag.count) \(bag.count == 1 ? "item" : "items"), \(BusinessMoneyFormat.money(bag.roughCents))")
        .accessibilityIdentifier("storefront.bagBar")
    }
}
