//
//  BusinessCatalogContent.swift
//  Pantopus
//
//  Render models for the owner catalog manager (A10.7 → Services →
//  "Manage"). Mirrors the React Native `CatalogTab`
//  (`src/components/business/tabs/CatalogTab.tsx`) field-for-field:
//  create / edit / archive items, create / rename / delete categories,
//  and move-up / move-down reorder.
//
//  Android twin: `ui/screens/businesses/catalog/BusinessCatalogContent.kt`.
//

import Foundation

// MARK: - Kinds + statuses

/// `CATALOG_ITEM_KINDS` — `backend/routes/businesses.js:93`.
public enum BusinessCatalogKind: String, CaseIterable, Sendable, Hashable {
    case service
    case product
    case menuItem = "menu_item"
    case classSession = "class"
    case rental
    case membership
    case donation
    case event
    case other

    /// Chip / row label. RN renders `kind.replace('_', ' ')`.
    public var label: String {
        switch self {
        case .service: "Service"
        case .product: "Product"
        case .menuItem: "Menu item"
        case .classSession: "Class"
        case .rental: "Rental"
        case .membership: "Membership"
        case .donation: "Donation"
        case .event: "Event"
        case .other: "Other"
        }
    }

    public var icon: PantopusIcon {
        switch self {
        case .service: .wrench
        case .product: .package
        case .menuItem: .shoppingBag
        case .classSession: .users
        case .rental: .clock
        case .membership: .star
        case .donation: .heart
        case .event: .calendar
        case .other: .tag
        }
    }

    public static func from(_ raw: String?) -> BusinessCatalogKind {
        guard let raw, let kind = BusinessCatalogKind(rawValue: raw) else { return .service }
        return kind
    }
}

/// `CATALOG_ITEM_STATUSES` — `backend/routes/businesses.js:94`. `archived`
/// never reaches the manager (delete archives, and archived rows are
/// filtered out of the list).
public enum BusinessCatalogStatus: String, Sendable, Hashable {
    case active
    case draft
    case archived
}

// MARK: - Rows

/// One category row in the category manager sheet.
public struct BusinessCatalogCategoryRow: Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let detail: String?

    public init(id: String, name: String, detail: String? = nil) {
        self.id = id
        self.name = name
        self.detail = detail
    }
}

/// One catalog item row. Carries both the rendered strings and the raw
/// values the editor seeds from, so the sheet never re-parses labels.
public struct BusinessCatalogItemRow: Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let description: String?
    public let kind: BusinessCatalogKind
    public let status: BusinessCatalogStatus
    public let priceCents: Int?
    public let priceMaxCents: Int?
    public let priceUnit: String?
    public let durationMinutes: Int?
    public let isFeatured: Bool
    public let taxDeductible: Bool
    public let suggestedAmounts: [Int]
    public let categoryId: String?
    public let categoryName: String?
    /// People can order it for pickup (Wave D).
    public let isOrderable: Bool
    public let inStock: Bool
    /// How many are left, when someone counts.
    public let stockQuantity: Int?
    public let prepMinutes: Int?
    /// Its choices: sizes, milks, extras.
    public let modifiers: [StorefrontModifierGroupDTO]
    /// The till it is kept in step with; its price and stock are changed there.
    public let externalProvider: String?
    public let imageUrl: String?
    public let imageFileId: String?
    /// The locations it is sold at; empty is every one.
    public let soldAt: [String]
    /// Offered as one batch, open or over.
    public let batch: ItemBatchDTO?
    /// Its count is old, or nobody has said when it was made; nil for one to go by, and for a register's.
    public let countAsk: CountAsk?

    public init(
        id: String,
        name: String,
        description: String? = nil,
        kind: BusinessCatalogKind,
        status: BusinessCatalogStatus,
        priceCents: Int? = nil,
        priceMaxCents: Int? = nil,
        priceUnit: String? = nil,
        durationMinutes: Int? = nil,
        isFeatured: Bool = false,
        taxDeductible: Bool = false,
        suggestedAmounts: [Int] = [],
        categoryId: String? = nil,
        categoryName: String? = nil,
        isOrderable: Bool = false,
        inStock: Bool = true,
        stockQuantity: Int? = nil,
        prepMinutes: Int? = nil,
        modifiers: [StorefrontModifierGroupDTO] = [],
        externalProvider: String? = nil,
        imageUrl: String? = nil,
        imageFileId: String? = nil,
        soldAt: [String] = [],
        batch: ItemBatchDTO? = nil,
        countAsk: CountAsk? = nil
    ) {
        self.countAsk = countAsk
        self.soldAt = soldAt
        self.batch = batch
        self.imageUrl = imageUrl
        self.imageFileId = imageFileId
        self.prepMinutes = prepMinutes
        self.modifiers = modifiers
        self.isOrderable = isOrderable
        self.inStock = inStock
        self.stockQuantity = stockQuantity
        self.externalProvider = externalProvider
        self.id = id
        self.name = name
        self.description = description
        self.kind = kind
        self.status = status
        self.priceCents = priceCents
        self.priceMaxCents = priceMaxCents
        self.priceUnit = priceUnit
        self.durationMinutes = durationMinutes
        self.isFeatured = isFeatured
        self.taxDeductible = taxDeductible
        self.suggestedAmounts = suggestedAmounts
        self.categoryId = categoryId
        self.categoryName = categoryName
    }

    /// "Service · 60 min" — the RN sub-line.
    public var metaLabel: String {
        var parts = [kind.label]
        if let durationMinutes, durationMinutes > 0 {
            parts.append("\(durationMinutes) min")
        }
        return parts.joined(separator: " · ")
    }

    /// "$15.00", "$15.00–$40.00/hour", "Open amount" for donations, or
    /// `nil` when the item has no price at all.
    public var priceLabel: String? {
        if kind == .donation { return "Open amount" }
        guard let priceCents else { return nil }
        var label = Self.money(priceCents)
        if let priceMaxCents, priceMaxCents > priceCents {
            label += "–\(Self.money(priceMaxCents))"
        }
        if let priceUnit, !priceUnit.isEmpty {
            label += "/\(priceUnit)"
        }
        return label
    }

    static func money(_ cents: Int) -> String {
        String(format: "$%.2f", Double(cents) / 100)
    }
}

// MARK: - Draft (editor seed)

/// The editable pose of a catalog item. Strings mirror the text fields so
/// a partially-typed price never has to round-trip through `Int`.
public struct BusinessCatalogItemDraft: Sendable, Hashable {
    public var name: String
    public var description: String
    public var kind: BusinessCatalogKind
    /// Typed in dollars ("15" or "15.50"); saved as `price_cents`.
    public var price: String
    /// Typed in dollars; saved as `price_max_cents`.
    public var priceMax: String
    public var priceUnit: String
    public var durationMinutes: String
    public var isFeatured: Bool
    public var isDraft: Bool
    public var categoryId: String?
    /// People can order it for pickup (Wave D).
    public var isOrderable = false
    /// Switched on for them on a new item, not by them: without one price it is left off, not refused.
    var orderableByDefault = false
    /// How many are left, as typed; empty when nobody counts.
    public var stock = ""
    /// What `stock` was when the editor opened: only a change is sent.
    var seededStock = ""
    /// How long one takes to make, in minutes, as typed; empty for the business's usual time.
    public var prepMinutes = ""
    /// Its choices: sizes, milks, extras.
    var options: [CatalogOptionGroupDraft] = []
    private var seededOptions: [CatalogOptionGroupDraft] = []
    private var seededPrep = ""
    /// The server takes orders: only then is any of it sent.
    public var offersOrdering = false
    /// Its photo, already uploaded; nil for none.
    public var imageUrl: String?
    public var imageFileId: String?
    /// The photo the item came with: only a change is sent.
    private var seededImageUrl: String?
    /// The locations it is sold at; nil is every one.
    public var soldAt: [String]?
    private var seededSoldAt: [String]?

    public init(
        name: String = "",
        description: String = "",
        kind: BusinessCatalogKind = .service,
        price: String = "",
        priceMax: String = "",
        priceUnit: String = "",
        durationMinutes: String = "",
        isFeatured: Bool = false,
        isDraft: Bool = false,
        categoryId: String? = nil
    ) {
        self.name = name
        self.description = description
        self.kind = kind
        self.price = price
        self.priceMax = priceMax
        self.priceUnit = priceUnit
        self.durationMinutes = durationMinutes
        self.isFeatured = isFeatured
        self.isDraft = isDraft
        self.categoryId = categoryId
    }

    /// Seed an editor from an existing row (RN `startEditCatalogItem`).
    public init(row: BusinessCatalogItemRow) {
        self.init(
            name: row.name,
            description: row.description ?? "",
            kind: row.kind,
            price: row.priceCents.map(CatalogPrice.dollarsText) ?? "",
            priceMax: row.priceMaxCents.map(CatalogPrice.dollarsText) ?? "",
            priceUnit: row.priceUnit ?? "",
            durationMinutes: row.durationMinutes.map(String.init) ?? "",
            isFeatured: row.isFeatured,
            isDraft: row.status == .draft,
            categoryId: row.categoryId
        )
        isOrderable = row.isOrderable
        stock = row.stockQuantity.map(String.init) ?? ""
        seededStock = stock
        prepMinutes = row.prepMinutes.map(String.init) ?? ""
        seededPrep = prepMinutes
        options = row.modifiers.map(CatalogOptionGroupDraft.init)
        seededOptions = options
        imageUrl = row.imageUrl
        imageFileId = row.imageFileId
        seededImageUrl = row.imageUrl
        soldAt = row.soldAt.isEmpty ? nil : row.soldAt
        seededSoldAt = soldAt
    }

    /// A new item that starts as `row`: everything but its place, its count and being featured.
    public init(copyOf row: BusinessCatalogItemRow) {
        self.init(row: row)
        name = String("\(row.name) (copy)".prefix(200))
        isFeatured = false
        stock = ""
        // Nothing of it is on the new item yet, so all of it is sent.
        seededStock = ""
        seededPrep = ""
        seededOptions = []
        seededImageUrl = nil
        seededSoldAt = nil
    }

    /// Without the locations that were removed since: they are no longer where it is sold.
    mutating func keepSoldAt(among places: [Storefront.Place]) {
        guard !places.isEmpty, let at = soldAt else { return }
        soldAt = at.filter { id in places.contains { $0.id == id } }
    }

    private var photo: BusinessCatalogItemRequest.Photo? {
        guard imageUrl != seededImageUrl else { return nil }
        return imageUrl.map { .uploaded(url: $0, fileId: imageFileId) } ?? .removed
    }

    /// Only a product or a menu item is picked up.
    public var canBeOrdered: Bool {
        offersOrdering && (kind == .product || kind == .menuItem)
    }

    /// What can be put in a bag has one price, of at least $0.50.
    private var hasOnePrice: Bool {
        (CatalogPrice.cents(price) ?? 0) >= 50 && CatalogPrice.cents(priceMax) == nil
    }

    /// The switch is on by itself, and the item has no price to order it at yet. Once choices, minutes or a count are
    /// typed, it is the owner's: saved without them, they would be gone without a word.
    var waitsForPrice: Bool {
        orderableByDefault && !hasOnePrice && options.isEmpty
            && [prepMinutes, stock].allSatisfy { $0.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    public var stockError: String? {
        let typed = stock.trimmingCharacters(in: .whitespaces)
        guard canBeOrdered, isOrderable, !typed.isEmpty else { return nil }
        guard let count = Int(typed), (0...100_000).contains(count) else { return "Enter a whole number, or leave it empty." }
        return nil
    }

    public var prepError: String? {
        let typed = prepMinutes.trimmingCharacters(in: .whitespaces)
        guard canBeOrdered, isOrderable, !typed.isEmpty else { return nil }
        guard let minutes = Int(typed), (1...240).contains(minutes) else { return "Enter 1 to 240 minutes, or leave it empty." }
        return nil
    }

    private var orderingError: String? {
        guard canBeOrdered, isOrderable, !waitsForPrice else { return nil }
        guard hasOnePrice else {
            return "To order it for pickup, give it one price of at least $0.50."
        }
        return stockError ?? prepError ?? CatalogOptionGroupDraft.problem(in: options)
    }

    private var ordering: BusinessCatalogItemRequest.Ordering? {
        guard offersOrdering else { return nil }
        let typed = stock.trimmingCharacters(in: .whitespaces)
        let count: BusinessCatalogItemRequest.Ordering.Stock = typed == seededStock ? .unchanged
            : Int(typed).map { .counted($0) } ?? .notCounted
        let orderable = canBeOrdered && isOrderable && !waitsForPrice
        // Only a change is sent.
        let changed = options != seededOptions || prepMinutes != seededPrep
        let making = orderable && changed ? BusinessCatalogItemRequest.Ordering.Making(
            prepMinutes: Int(prepMinutes.trimmingCharacters(in: .whitespaces)),
            modifiers: options.compactMap(\.asGroup)
        ) : nil
        return .init(isOrderable: orderable, stock: count, seen: Int(seededStock), making: making)
    }

    public var isValid: Bool {
        validationError == nil
    }

    public var validationError: String? {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmedName.isEmpty { return "Name is required." }
        if trimmedName.count > 200 { return "Keep the name to 200 characters or fewer." }
        if description.count > 5000 { return "Keep the description to 5,000 characters or fewer." }
        if priceUnit.count > 30 { return "Keep the price unit to 30 characters or fewer." }
        return priceError ?? priceMaxError ?? durationError ?? orderingError ?? soldAtError
    }

    public var soldAtError: String? {
        soldAt?.isEmpty == true ? "Choose the locations that have it, or every location." : nil
    }

    public var priceError: String? {
        guard kind != .donation else { return nil }
        return CatalogPrice.error(price, label: "price")
    }

    public var priceMaxError: String? {
        guard kind != .donation else { return nil }
        if let error = CatalogPrice.error(priceMax, label: "max price") { return error }
        guard let maximum = CatalogPrice.cents(priceMax) else { return nil }
        guard let minimum = CatalogPrice.cents(price) else {
            return "Enter a starting price before setting a maximum."
        }
        return maximum < minimum ? "Maximum price must be at least the starting price." : nil
    }

    public var durationError: String? {
        guard kind != .donation else { return nil }
        let trimmed = durationMinutes.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        guard let value = Int(trimmed), value >= 0 else {
            return "Duration must be a whole number of minutes, 0 or greater."
        }
        // The column is a PostgreSQL integer; prevent overflow before sending.
        return value > Int(Int32.max) ? "Duration must be 2,147,483,647 or less." : nil
    }

    /// Donation items reject a fixed price server-side
    /// (`DONATION_NO_FIXED_PRICE`, `backend/routes/businesses.js:2350`),
    /// so the price is nulled rather than sent and 400'd.
    public func asRequest() -> BusinessCatalogItemRequest {
        let isDonation = kind == .donation
        return BusinessCatalogItemRequest(
            name: name.trimmingCharacters(in: .whitespacesAndNewlines),
            description: description.trimmingCharacters(in: .whitespacesAndNewlines),
            kind: kind.rawValue,
            status: (isDraft ? BusinessCatalogStatus.draft : .active).rawValue,
            priceCents: isDonation ? nil : CatalogPrice.cents(price),
            priceMaxCents: isDonation ? nil : CatalogPrice.cents(priceMax),
            priceUnit: priceUnit.trimmingCharacters(in: .whitespacesAndNewlines),
            durationMinutes: isDonation ? nil : Int(durationMinutes.trimmingCharacters(in: .whitespacesAndNewlines)),
            isFeatured: isFeatured,
            categoryId: categoryId,
            ordering: ordering,
            photo: photo,
            soldAt: soldAt == seededSoldAt ? nil : soldAt ?? []
        )
    }
}

/// A catalog price as the owner types it: dollars, saved as cents. Shared by the catalog editor and the
/// claim flow's starter services, so both read "15" or "15.50" the same way.
public enum CatalogPrice {
    /// The most a price may be: the `price_cents` column is a PostgreSQL integer.
    static let maxCents = Int(Int32.max)

    /// `1500` → `"15"`, `1550` → `"15.50"`: what the owner sees in the box.
    public static func dollarsText(_ cents: Int) -> String {
        cents % 100 == 0
            ? String(cents / 100)
            : String(format: "%d.%02d", cents / 100, cents % 100)
    }

    /// `"15"`, `"$15.50"` or `"1,200"` → cents; nil when empty or not an amount.
    public static func cents(_ typed: String) -> Int? {
        var cleaned = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.hasPrefix("$") { cleaned = String(cleaned.dropFirst()).trimmingCharacters(in: .whitespaces) }
        let pattern = #"^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)?(?:\.[0-9]{1,2})?$"#
        guard !cleaned.isEmpty, cleaned != ".", cleaned.range(of: pattern, options: .regularExpression) != nil
        else { return nil }
        let parts = cleaned.replacingOccurrences(of: ",", with: "").split(separator: ".", omittingEmptySubsequences: false)
        let wholeText = parts.first.map(String.init) ?? ""
        guard wholeText.count <= 8 else { return nil }
        let dollars = Int(wholeText.isEmpty ? "0" : wholeText) ?? 0
        let fraction = parts.count == 2 ? String(parts[1]) : ""
        let cents = dollars * 100 + (Int(fraction.padding(toLength: 2, withPad: "0", startingAt: 0)) ?? 0)
        return cents <= maxCents ? cents : nil
    }

    /// The sentence a price box shows when what's typed isn't an amount; nil when it's empty or fine.
    static func error(_ typed: String, label: String) -> String? {
        guard !typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        guard cents(typed) == nil else { return nil }
        return label == "price"
            ? "Enter the price in dollars, like 15 or 15.50."
            : "Enter the \(label) in dollars, like 20 or 20.50."
    }
}

// MARK: - Top-level payload + state

/// Loaded catalog payload — items in `sort_order`, plus the categories the
/// editor's picker offers.
public struct BusinessCatalogContent: Sendable, Hashable {
    public let items: [BusinessCatalogItemRow]
    public let categories: [BusinessCatalogCategoryRow]

    public init(items: [BusinessCatalogItemRow], categories: [BusinessCatalogCategoryRow]) {
        self.items = items
        self.categories = categories
    }
}
