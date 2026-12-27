//
//  CatalogImportDTOs.swift
//  Pantopus
//
//  Importing a catalog (Wave D, wire contract §4 and addendum I1 to I4): the job that reads a website, photos, a file
//  or a starter list, what it found, and publishing what the owner kept.
//

import Foundation

public struct CatalogImportJobDTO: Decodable, Sendable, Hashable, Identifiable {
    public enum Status: String, Decodable, Sendable, Hashable {
        case running
        case readyForReview = "ready_for_review"
        case published
        case failed
        case expired
    }

    public let id: String
    public let lane: String
    public let sourceRef: String?
    public let detectedPlatform: String?
    public let status: Status
    /// "Reading your menu page…" while it runs, "Found 38 items in 4 categories" after.
    public let progressMessage: String?
    public let categories: [CatalogImportCategoryDTO]
    public let items: [CatalogImportItemDTO]
    /// Sentences to read before publishing ("These are starting prices. Change them to yours.").
    public let warnings: [String]
    public let errorCode: String?
    public let errorMessage: String?
    public let suggestedLanes: [String]

    private enum CodingKeys: String, CodingKey {
        case id, lane, status, categories, items, warnings
        case sourceRef = "source_ref"
        case detectedPlatform = "detected_platform"
        case progressMessage = "progress_message"
        case errorCode = "error_code"
        case errorMessage = "error_message"
        case suggestedLanes = "suggested_lanes"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        lane = c.lenient(String.self, forKey: .lane) ?? ""
        sourceRef = c.lenient(String.self, forKey: .sourceRef)
        detectedPlatform = c.lenient(String.self, forKey: .detectedPlatform)
        status = try c.decode(Status.self, forKey: .status)
        progressMessage = c.lenient(String.self, forKey: .progressMessage)
        categories = c.lossyList(CatalogImportCategoryDTO.self, forKey: .categories)
        items = c.lossyList(CatalogImportItemDTO.self, forKey: .items)
        warnings = c.lenient([String].self, forKey: .warnings) ?? []
        errorCode = c.lenient(String.self, forKey: .errorCode)
        errorMessage = c.lenient(String.self, forKey: .errorMessage)
        suggestedLanes = c.lenient([String].self, forKey: .suggestedLanes) ?? []
    }
}

public struct CatalogImportCategoryDTO: Codable, Sendable, Hashable, Identifiable {
    public let tempId: String
    public let name: String
    public let sortOrder: Int

    public var id: String {
        tempId
    }

    private enum CodingKeys: String, CodingKey {
        case name
        case tempId = "temp_id"
        case sortOrder = "sort_order"
    }
}

public struct CatalogImportItemDTO: Decodable, Sendable, Hashable, Identifiable {
    public let tempId: String
    public let selected: Bool
    public let categoryTempId: String?
    public let name: String
    public let description: String?
    public let kind: String
    public let priceCents: Int?
    public let priceMaxCents: Int?
    public let priceUnit: String?
    public let durationMinutes: Int?
    public let modifiers: [StorefrontModifierGroupDTO]
    public let sourceImageURL: String?
    /// The item already in the catalog this line is: publishing updates it.
    public let duplicateOfItemId: String?
    /// Read from photos or a page's words, so its price is worth a look.
    public let wantsPriceCheck: Bool

    public var id: String {
        tempId
    }

    private enum CodingKeys: String, CodingKey {
        case selected, name, description, kind, modifiers, confidence
        case tempId = "temp_id"
        case categoryTempId = "category_temp_id"
        case priceCents = "price_cents"
        case priceMaxCents = "price_max_cents"
        case priceUnit = "price_unit"
        case durationMinutes = "duration_minutes"
        case sourceImageURL = "source_image_url"
        case duplicateOfItemId = "duplicate_of_item_id"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tempId = try c.decode(String.self, forKey: .tempId)
        selected = c.lenient(Bool.self, forKey: .selected) ?? true
        categoryTempId = c.lenient(String.self, forKey: .categoryTempId)
        name = try c.decode(String.self, forKey: .name)
        description = c.lenient(String.self, forKey: .description)
        kind = c.lenient(String.self, forKey: .kind) ?? "other"
        priceCents = c.lenient(Int.self, forKey: .priceCents)
        priceMaxCents = c.lenient(Int.self, forKey: .priceMaxCents)
        priceUnit = c.lenient(String.self, forKey: .priceUnit)
        durationMinutes = c.lenient(Int.self, forKey: .durationMinutes)
        modifiers = c.lossyList(StorefrontModifierGroupDTO.self, forKey: .modifiers)
        sourceImageURL = c.lenient(String.self, forKey: .sourceImageURL)
        duplicateOfItemId = c.lenient(String.self, forKey: .duplicateOfItemId)
        wantsPriceCheck = c.lenient(String.self, forKey: .confidence) == "ai_extracted"
    }
}

/// `{ job }` from every import route.
public struct CatalogImportJobResponse: Decodable, Sendable, Hashable {
    public let job: CatalogImportJobDTO
}

// MARK: - Starting

public struct CatalogImportURLBody: Encodable, Sendable, Hashable {
    public let url: String
}

public struct CatalogImportTemplateBody: Encodable, Sendable, Hashable {
    public let templateKey: String

    private enum CodingKeys: String, CodingKey {
        case templateKey = "template_key"
    }
}

/// A trade's starter list ("Bakery", 12 items).
public struct CatalogTemplateDTO: Decodable, Sendable, Hashable, Identifiable {
    public let key: String
    public let label: String
    public let itemCount: Int
    public let sampleItems: [String]

    public var id: String {
        key
    }

    private enum CodingKeys: String, CodingKey {
        case key, label
        case itemCount = "item_count"
        case sampleItems = "sample_items"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        key = try c.decode(String.self, forKey: .key)
        label = try c.decode(String.self, forKey: .label)
        itemCount = c.lenient(Int.self, forKey: .itemCount) ?? 0
        sampleItems = c.lenient([String].self, forKey: .sampleItems) ?? []
    }
}

public struct CatalogTemplatesResponse: Decodable, Sendable, Hashable {
    /// The ones for the business's own categories.
    public let recommended: [CatalogTemplateDTO]
    public let all: [CatalogTemplateDTO]

    private enum CodingKeys: String, CodingKey {
        case recommended, all
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        recommended = c.lossyList(CatalogTemplateDTO.self, forKey: .recommended)
        all = c.lossyList(CatalogTemplateDTO.self, forKey: .all)
    }
}

// MARK: - Publishing

/// `POST …/import/jobs/:id/publish`: only the lines the owner kept, as they left them.
public struct CatalogImportPublishBody: Encodable, Sendable, Hashable {
    public let categories: [CatalogImportCategoryDTO]
    public let items: [Item]
    public let autoEnableBooking: Bool
    public let enableOrderingNow: Bool
    public let replaceDuplicates: Bool

    public struct Item: Encodable, Sendable, Hashable {
        public let tempId: String
        public let categoryTempId: String?
        public let name: String
        public let kind: String
        public let priceCents: Int?
        public let priceMaxCents: Int?
        public let durationMinutes: Int?
        public let isOrderable: Bool
        public let enableBooking: Bool

        private enum CodingKeys: String, CodingKey {
            case name, kind
            case tempId = "temp_id"
            case categoryTempId = "category_temp_id"
            case priceCents = "price_cents"
            case priceMaxCents = "price_max_cents"
            case durationMinutes = "duration_minutes"
            case isOrderable = "is_orderable"
            case enableBooking = "enable_booking"
        }

        /// What is left out keeps what the import read, so "no price" is written out.
        public func encode(to encoder: any Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(tempId, forKey: .tempId)
            try c.encode(categoryTempId, forKey: .categoryTempId)
            try c.encode(name, forKey: .name)
            try c.encode(kind, forKey: .kind)
            try c.encode(priceCents, forKey: .priceCents)
            try c.encode(priceMaxCents, forKey: .priceMaxCents)
            try c.encode(durationMinutes, forKey: .durationMinutes)
            try c.encode(isOrderable, forKey: .isOrderable)
            try c.encode(enableBooking, forKey: .enableBooking)
        }
    }

    private enum CodingKeys: String, CodingKey {
        case categories, items
        case autoEnableBooking = "auto_enable_booking"
        case enableOrderingNow = "enable_ordering_now"
        case replaceDuplicates = "replace_duplicates"
    }
}

public struct CatalogImportPublishedDTO: Decodable, Sendable, Hashable {
    public let createdCount: Int
    public let updatedCount: Int
    public let skippedCount: Int
    public let orderableCount: Int
    public let bookableCount: Int
    public let quoteCount: Int
    public let orderingEnabled: Bool
    public let payoutReady: Bool
    public let bookingBlocked: Blocked?
    public let orderingBlocked: Blocked?

    /// Why something asked for at publish wasn't switched on, and where that is put right.
    public struct Blocked: Decodable, Sendable, Hashable {
        public let code: String
        public let text: String
        /// `hours` or `location`.
        public let fix: String?
    }

    private enum CodingKeys: String, CodingKey {
        case createdCount = "created_count"
        case updatedCount = "updated_count"
        case skippedCount = "skipped_count"
        case orderableCount = "orderable_count"
        case bookableCount = "bookable_count"
        case quoteCount = "quote_count"
        case orderingEnabled = "ordering_enabled"
        case payoutReady = "payout_ready"
        case bookingBlocked = "booking_blocked"
        case orderingBlocked = "ordering_blocked"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        createdCount = c.lenient(Int.self, forKey: .createdCount) ?? 0
        updatedCount = c.lenient(Int.self, forKey: .updatedCount) ?? 0
        skippedCount = c.lenient(Int.self, forKey: .skippedCount) ?? 0
        orderableCount = c.lenient(Int.self, forKey: .orderableCount) ?? 0
        bookableCount = c.lenient(Int.self, forKey: .bookableCount) ?? 0
        quoteCount = c.lenient(Int.self, forKey: .quoteCount) ?? 0
        orderingEnabled = c.lenient(Bool.self, forKey: .orderingEnabled) ?? false
        payoutReady = c.lenient(Bool.self, forKey: .payoutReady) ?? false
        bookingBlocked = c.lenient(Blocked.self, forKey: .bookingBlocked)
        orderingBlocked = c.lenient(Blocked.self, forKey: .orderingBlocked)
    }
}
