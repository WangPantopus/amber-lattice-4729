//
//  BusinessCatalogDTOs.swift
//  Pantopus
//
//  Wire models for owner-side catalog management — categories + items +
//  reorder. The read-only `BusinessCatalogItemDTO` in `BusinessDTOs.swift`
//  is the *public* projection (name / price / featured) used by the
//  Services tab; the owner catalog manager needs the editable columns
//  too (`status`, `sort_order`, `category_id`, `duration_minutes`), so it
//  decodes the same rows through `BusinessCatalogManagedItemDTO`.
//
//  Routes (all under `backend/routes/businesses.js`):
//    · categories  GET 2247 · POST 2215 · PATCH 2277 · DELETE 2308
//    · items       GET 2386 · POST 2339 · PATCH 2425 · DELETE 2469
//    · reorder     POST 2504
//

import Foundation

// MARK: - Categories

/// One `BusinessCatalogCategory` row. Soft-deleted rows come back with
/// `is_active = false`; the list endpoint already filters them out.
public struct BusinessCatalogCategoryDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let description: String?
    public let slug: String?
    public let sortOrder: Int?
    public let isActive: Bool?

    public init(
        id: String,
        name: String,
        description: String? = nil,
        slug: String? = nil,
        sortOrder: Int? = nil,
        isActive: Bool? = nil
    ) {
        self.id = id
        self.name = name
        self.description = description
        self.slug = slug
        self.sortOrder = sortOrder
        self.isActive = isActive
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, description, slug
        case sortOrder = "sort_order"
        case isActive = "is_active"
    }
}

/// `GET /api/businesses/:businessId/catalog/categories` envelope.
/// Route `backend/routes/businesses.js:2247`.
public struct BusinessCatalogCategoriesResponse: Decodable, Sendable, Hashable {
    public let categories: [BusinessCatalogCategoryDTO]

    private enum CodingKeys: String, CodingKey {
        case categories
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        categories = try c.decodeIfPresent([BusinessCatalogCategoryDTO].self, forKey: .categories) ?? []
    }
}

/// `POST` / `PATCH` category envelope — `{ category }`.
/// Routes `backend/routes/businesses.js:2215` + `:2277`.
public struct BusinessCatalogCategoryResponse: Decodable, Sendable, Hashable {
    public let category: BusinessCatalogCategoryDTO?
}

/// Body for category create / rename. `createCategorySchema`
/// (`backend/routes/businesses.js:226`) accepts snake_case
/// `name / description / slug / sort_order`; nils are dropped so a rename
/// never clears the description.
public struct BusinessCatalogCategoryRequest: Encodable, Sendable, Hashable {
    public let name: String?
    public let description: String?
    public let sortOrder: Int?
    /// A create's client key (`client_request_id`): one per intended
    /// category, reused on a retry so a lost reply can't add it twice.
    public let clientRequestId: String?

    public init(name: String? = nil, description: String? = nil, sortOrder: Int? = nil, clientRequestId: String? = nil) {
        self.name = name
        self.description = description
        self.sortOrder = sortOrder
        self.clientRequestId = clientRequestId
    }

    private enum CodingKeys: String, CodingKey {
        case name, description
        case sortOrder = "sort_order"
        case clientRequestId = "client_request_id"
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(name, forKey: .name)
        try container.encodeIfPresent(description, forKey: .description)
        try container.encodeIfPresent(sortOrder, forKey: .sortOrder)
        try container.encodeIfPresent(clientRequestId, forKey: .clientRequestId)
    }
}

// MARK: - Items

/// Nested `category:category_id (id, name, slug)` join emitted by the
/// owner item list. Route `backend/routes/businesses.js:2400`.
public struct BusinessCatalogItemCategoryRefDTO: Decodable, Sendable, Hashable {
    public let id: String?
    public let name: String?
    public let slug: String?
}

/// The owner-editable projection of a `BusinessCatalogItem` row.
public struct BusinessCatalogManagedItemDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let description: String?
    public let kind: String?
    public let status: String?
    public let priceCents: Int?
    public let priceMaxCents: Int?
    public let priceUnit: String?
    public let currency: String?
    public let durationMinutes: Int?
    public let isFeatured: Bool?
    public let taxDeductible: Bool?
    public let suggestedAmounts: [Int]?
    public let sortOrder: Int?
    public let categoryId: String?
    public let category: BusinessCatalogItemCategoryRefDTO?
    // Ordering it from the storefront (Wave D); nil from a server without storefronts.
    public let isOrderable: Bool?
    public let inStock: Bool?
    public let trackInventory: Bool?
    public let stockQuantity: Int?
    /// Only when each size is counted.
    public let optionCounts: CatalogOptionCounts?
    public let prepMinutes: Int?
    /// What it is made with or in: sizes, milks, extras.
    public let modifiers: [StorefrontModifierGroupDTO]?
    /// The till it is kept in step with: `square`, `shopify` or `stripe_products`.
    public let externalProvider: String?
    public let imageUrl: String?
    public let imageFileId: String?
    /// Where it is sold; empty is every location.
    public let soldAt: [String]?
    public let details: Details?
    /// Its batch, open or over; nil for an item that has none.
    public let batch: ItemBatchDTO?
    /// How it can be had: `pickup`, `local_delivery`.
    public let fulfillmentModes: [String]?
    /// Its count is too old to go by; nil while it isn't, and from an older server.
    public let oldCount: OldCount?
    /// Counted by hand, and nobody has said when.
    public let countUndated: Bool?

    public struct OldCount: Decodable, Sendable, Hashable {
        /// The business can say itself that it is still right; a register's count is the register's.
        public let byHand: Bool?

        private enum CodingKeys: String, CodingKey {
            case byHand = "by_hand"
        }
    }

    /// What an import kept beside the item, and when it was counted.
    public struct Details: Decodable, Sendable, Hashable {
        /// Its sizes or colors couldn't be imported.
        public let choicesLeftOut: Bool?
        /// When somebody typed its count, or said that it is still right.
        public let countedAt: String?

        private enum CodingKeys: String, CodingKey {
            case choicesLeftOut = "choices_left_out"
            case countedAt = "counted_at"
        }

        public init(from decoder: any Decoder) throws {
            let read = try? decoder.container(keyedBy: CodingKeys.self)
            choicesLeftOut = read?.lenient(Bool.self, forKey: .choicesLeftOut)
            countedAt = read?.lenient(String.self, forKey: .countedAt)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, description, kind, status, currency, category, modifiers, details, batch
        case fulfillmentModes = "fulfillment_modes"
        case oldCount = "old_count"
        case countUndated = "count_undated"
        case soldAt = "available_at_location_ids"
        case imageUrl = "image_url"
        case imageFileId = "image_file_id"
        case prepMinutes = "prep_minutes"
        case isOrderable = "is_orderable"
        case inStock = "in_stock"
        case trackInventory = "track_inventory"
        case stockQuantity = "stock_quantity"
        case optionCounts = "option_counts"
        case externalProvider = "external_provider"
        case priceCents = "price_cents"
        case priceMaxCents = "price_max_cents"
        case priceUnit = "price_unit"
        case durationMinutes = "duration_minutes"
        case isFeatured = "is_featured"
        case taxDeductible = "tax_deductible"
        case suggestedAmounts = "suggested_amounts"
        case sortOrder = "sort_order"
        case categoryId = "category_id"
    }
}

/// `GET /api/businesses/:businessId/catalog/items` envelope decoded with
/// the owner-editable row shape. Route `backend/routes/businesses.js:2386`.
public struct BusinessCatalogManagedItemsResponse: Decodable, Sendable, Hashable {
    public let items: [BusinessCatalogManagedItemDTO]

    private enum CodingKeys: String, CodingKey {
        case items
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        items = try c.decodeIfPresent([BusinessCatalogManagedItemDTO].self, forKey: .items) ?? []
    }
}

/// `POST` / `PATCH` item envelope — `{ item }`.
/// Routes `backend/routes/businesses.js:2339` + `:2425`.
public struct BusinessCatalogItemEnvelope: Decodable, Sendable, Hashable {
    public let item: BusinessCatalogManagedItemDTO?
}

/// Body for item create / update. Mirrors `createCatalogItemSchema`
/// (`backend/routes/businesses.js:233`) — snake_case keys.
///
/// The catalog editor is a *full-form* editor: every key it owns is always
/// sent, and a cleared field goes out as an explicit JSON `null` (which the
/// schema allows) so clearing a price / duration / category actually
/// sticks. Android serialises the identical shape through
/// `BusinessCatalogItemRequestJsonAdapter`.
public struct BusinessCatalogItemRequest: Encodable, Sendable, Hashable {
    public let name: String
    public let description: String?
    public let kind: String
    public let status: String
    public let priceCents: Int?
    public let priceMaxCents: Int?
    public let priceUnit: String?
    public let durationMinutes: Int?
    public let isFeatured: Bool
    public let categoryId: String?
    /// A create's client key (`client_request_id`): one per intended item,
    /// reused on a retry so a lost reply can't add it twice. Updates leave it nil.
    public let clientRequestId: String?
    /// Ordering it for pickup (Wave D); nil leaves it as it is.
    public let ordering: Ordering?
    /// Its photo; nil leaves the one it has.
    public let photo: Photo?
    /// Where it is sold, empty being every location; nil leaves it as it is.
    public let soldAt: [String]?

    public enum Photo: Sendable, Hashable {
        case removed
        case uploaded(url: String, fileId: String?)
    }

    public struct Ordering: Sendable, Hashable {
        public enum Stock: Sendable, Hashable {
            /// As it is: orders may have changed the count while the editor was open.
            case unchanged
            case notCounted
            case counted(Int)
        }

        /// How long it takes and its options, as the editor holds them.
        public struct Making: Sendable, Hashable {
            public let prepMinutes: Int?
            public let modifiers: [StorefrontModifierGroupDTO]

            public init(prepMinutes: Int?, modifiers: [StorefrontModifierGroupDTO]) {
                self.prepMinutes = prepMinutes
                self.modifiers = modifiers
            }
        }

        /// A count for each size (`option_counts`).
        public enum Sizes: Sendable, Hashable {
            /// As they are: nothing about them changed.
            case unchanged
            /// Back to one count for the item.
            case ended
            case counted(group: String, counts: [CatalogSizeCount])
        }

        public let isOrderable: Bool
        public let stock: Stock
        /// The count the editor opened with, sent beside a changed one; nil where nobody counted.
        public let seen: Int?
        /// Nil leaves both as they are.
        public let making: Making?
        public let sizes: Sizes

        public init(isOrderable: Bool, stock: Stock, seen: Int? = nil, making: Making? = nil, sizes: Sizes = .unchanged) {
            self.isOrderable = isOrderable
            self.stock = stock
            self.seen = seen
            self.making = making
            self.sizes = sizes
        }
    }

    public init(
        name: String,
        description: String?,
        kind: String,
        status: String,
        priceCents: Int?,
        priceMaxCents: Int?,
        priceUnit: String?,
        durationMinutes: Int?,
        isFeatured: Bool,
        categoryId: String?,
        clientRequestId: String? = nil,
        ordering: Ordering? = nil,
        photo: Photo? = nil,
        soldAt: [String]? = nil
    ) {
        self.name = name
        self.description = description
        self.kind = kind
        self.status = status
        self.priceCents = priceCents
        self.priceMaxCents = priceMaxCents
        self.priceUnit = priceUnit
        self.durationMinutes = durationMinutes
        self.isFeatured = isFeatured
        self.categoryId = categoryId
        self.clientRequestId = clientRequestId
        self.ordering = ordering
        self.photo = photo
        self.soldAt = soldAt
    }

    /// The same body carrying a create's client key.
    public func withClientRequestId(_ id: String?) -> BusinessCatalogItemRequest {
        BusinessCatalogItemRequest(
            name: name,
            description: description,
            kind: kind,
            status: status,
            priceCents: priceCents,
            priceMaxCents: priceMaxCents,
            priceUnit: priceUnit,
            durationMinutes: durationMinutes,
            isFeatured: isFeatured,
            categoryId: categoryId,
            clientRequestId: id,
            ordering: ordering,
            photo: photo,
            soldAt: soldAt
        )
    }

    private enum CodingKeys: String, CodingKey {
        case name, description, kind, status
        case priceCents = "price_cents"
        case priceMaxCents = "price_max_cents"
        case priceUnit = "price_unit"
        case durationMinutes = "duration_minutes"
        case isFeatured = "is_featured"
        case categoryId = "category_id"
        case clientRequestId = "client_request_id"
        case isOrderable = "is_orderable"
        case trackInventory = "track_inventory"
        case stockQuantity = "stock_quantity"
        case seenQuantity = "seen_quantity"
        case optionCounts = "option_counts"
        case prepMinutes = "prep_minutes"
        case modifiers
        case soldAt = "available_at_location_ids"
        case imageUrl = "image_url"
        case imageFileId = "image_file_id"
    }

    /// Explicit — the synthesized encoder would `encodeIfPresent` the
    /// optionals and silently drop the nulls that clear a field.
    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(name, forKey: .name)
        try container.encode(description, forKey: .description)
        try container.encode(kind, forKey: .kind)
        try container.encode(status, forKey: .status)
        try container.encode(priceCents, forKey: .priceCents)
        try container.encode(priceMaxCents, forKey: .priceMaxCents)
        try container.encode(priceUnit, forKey: .priceUnit)
        try container.encode(durationMinutes, forKey: .durationMinutes)
        try container.encode(isFeatured, forKey: .isFeatured)
        try container.encode(categoryId, forKey: .categoryId)
        try container.encodeIfPresent(clientRequestId, forKey: .clientRequestId)
        try container.encodeIfPresent(soldAt, forKey: .soldAt)
        switch photo {
        case nil:
            break
        case .removed:
            try container.encodeNil(forKey: .imageUrl)
            try container.encodeNil(forKey: .imageFileId)
        case let .uploaded(url, fileId):
            try container.encode(url, forKey: .imageUrl)
            try container.encode(fileId, forKey: .imageFileId)
        }
        if let ordering {
            try container.encode(ordering.isOrderable, forKey: .isOrderable)
            if let making = ordering.making {
                try container.encode(making.prepMinutes, forKey: .prepMinutes)
                try container.encode(making.modifiers, forKey: .modifiers)
            }
            switch ordering.stock {
            case .unchanged:
                break
            case .notCounted:
                try container.encode(false, forKey: .trackInventory)
                try container.encodeNil(forKey: .stockQuantity)
                try container.encode(ordering.seen, forKey: .seenQuantity)
            case let .counted(count):
                try container.encode(true, forKey: .trackInventory)
                try container.encode(count, forKey: .stockQuantity)
                try container.encode(ordering.seen, forKey: .seenQuantity)
            }
            switch ordering.sizes {
            case .unchanged:
                break
            case .ended:
                try container.encodeNil(forKey: .optionCounts)
            case let .counted(group, counts):
                try container.encode(CatalogSizeCountsBody(groupId: group, counts: counts), forKey: .optionCounts)
                // Asked where they are counted for the first time: what was sold meanwhile isn't counted back in.
                try container.encode(ordering.seen, forKey: .seenQuantity)
            }
        }
    }
}

// MARK: - Reorder

/// One `{ id, sort_order }` pair in the reorder body.
public struct BusinessCatalogReorderEntry: Encodable, Sendable, Hashable {
    public let id: String
    public let sortOrder: Int

    public init(id: String, sortOrder: Int) {
        self.id = id
        self.sortOrder = sortOrder
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case sortOrder = "sort_order"
    }
}

/// `POST …/catalog/items/reorder` body — `{ items: [{ id, sort_order }] }`.
/// Route `backend/routes/businesses.js:2504`.
public struct BusinessCatalogReorderRequest: Encodable, Sendable, Hashable {
    public let items: [BusinessCatalogReorderEntry]

    public init(items: [BusinessCatalogReorderEntry]) {
        self.items = items
    }
}

/// `POST …/catalog/items/bulk` body for showing, hiding, archiving or putting back.
public struct BusinessCatalogStatusRequest: Encodable, Sendable, Hashable {
    let itemIds: [String]
    let status: String

    private enum CodingKeys: String, CodingKey {
        case itemIds = "item_ids"
        case status
    }
}

/// `POST …/catalog/items/bulk` answer: how many items changed.
struct BusinessCatalogBulkResponse: Decodable {
    let updated: Int
}

/// `POST /api/upload/catalog-item-media/:businessId` answer: both go on the item when it is saved.
struct CatalogItemPhotoDTO: Decodable, Hashable {
    let url: String
    let fileId: String?

    private enum CodingKeys: String, CodingKey {
        case url
        case fileId = "file_id"
    }
}
