//
//  BusinessProfileContent.swift
//  Pantopus
//
//  A10.6 — Render-only models for the single-scroll Business Profile.
//  The view-model projects `BusinessDetailResponse` (+ optional
//  `BusinessPublicResponse` + `PublicProfile`) onto these so the view
//  layer never touches DTOs directly.
//
//  B3.1 reshape: the screen moved from a tabbed profile to a single
//  scroll of sections — banner header, stat strip, category chips,
//  About, Hours, Service area, Services, Recent work, Reviews, and a
//  sticky Contact / Book (or Call) dock. The data primitives below back
//  both the populated frame and the newly-claimed + closed secondary
//  frame (`EmptyBlock`s for unfilled sections).
//

import Foundation

// MARK: - Header

/// Banner-header content. Rendered through the shared `BizBannerHeader`
/// primitive (cover banner + overlapping logo + verified disc + chips).
public struct BusinessProfileHeader: Sendable, Hashable {
    public let displayName: String
    public let handle: String?
    public let locality: String?
    public let isVerified: Bool
    /// Optional logo glyph (sample frames use `sparkles` / `pawPrint`);
    /// `nil` falls back to initials derived from `displayName`.
    public let logoIcon: PantopusIcon?
    public let logoImageURL: URL?
    public let bannerImageURL: URL?

    public init(
        displayName: String,
        handle: String?,
        locality: String?,
        isVerified: Bool,
        logoIcon: PantopusIcon? = nil,
        logoImageURL: URL? = nil,
        bannerImageURL: URL? = nil
    ) {
        self.displayName = displayName
        self.handle = handle
        self.locality = locality
        self.isVerified = isVerified
        self.logoIcon = logoIcon
        self.logoImageURL = logoImageURL
        self.bannerImageURL = bannerImageURL
    }
}

// MARK: - Category chips

/// Per-category accent. The lead category is tinted; the rest are neutral.
public enum BusinessCategoryAccent: Sendable, Hashable {
    case business
    case cleaning
    case handyman
    case pet
    case neutral
}

/// One category chip in the `CategoryRow`.
public struct BusinessCategoryChip: Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public let icon: PantopusIcon?
    public let accent: BusinessCategoryAccent

    public init(id: String, label: String, icon: PantopusIcon?, accent: BusinessCategoryAccent) {
        self.id = id
        self.label = label
        self.icon = icon
        self.accent = accent
    }
}

// MARK: - About

/// A trust chip under the About copy ("Bonded & insured", "Since 2019").
public struct BusinessAboutChip: Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public let icon: PantopusIcon

    public init(id: String, label: String, icon: PantopusIcon) {
        self.id = id
        self.label = label
        self.icon = icon
    }
}

// MARK: - Hours

/// Open / Closed status header for the Hours table + banner status chip.
public struct BusinessOpenState: Sendable, Hashable {
    public let isOpen: Bool
    /// "Open now" / "Closed now".
    public let statusLabel: String
    /// "Closes 6:00 PM" / "Opens tomorrow at 8:00 AM".
    public let statusDetail: String
    /// Banner chip label: "Open now" / "Closed · opens 8 AM".
    public let chipLabel: String

    public init(isOpen: Bool, statusLabel: String, statusDetail: String, chipLabel: String) {
        self.isOpen = isOpen
        self.statusLabel = statusLabel
        self.statusDetail = statusDetail
        self.chipLabel = chipLabel
    }
}

/// One Hours-table day row.
public struct BusinessHoursRow: Sendable, Hashable, Identifiable {
    public let id: String
    public let dayLabel: String
    /// "8 AM – 5 PM", a line for each time it opens that day, or "Closed".
    public let timeLabel: String
    public let isClosed: Bool
    public let isToday: Bool

    public init(id: String, dayLabel: String, timeLabel: String, isClosed: Bool, isToday: Bool = false) {
        self.id = id
        self.dayLabel = dayLabel
        self.timeLabel = timeLabel
        self.isClosed = isClosed
        self.isToday = isToday
    }
}

// MARK: - Service area

/// Service-area card content (a `MapPreview` + address summary + directions).
public struct BusinessServiceArea: Sendable, Hashable {
    /// Headline line ("Based near 5th & Birch" / "Cedar Heights").
    public let title: String
    /// Secondary line ("Exact address shared after booking").
    public let detail: String?
    /// Coverage line ("Serves Elm Park & Cedar Heights — within 4 mi").
    public let serviceArea: String?
    public let latitude: Double?
    public let longitude: Double?
    /// The point is a home-based business's approximate one.
    public let isApproximate: Bool

    public init(
        title: String,
        detail: String?,
        serviceArea: String?,
        latitude: Double?,
        longitude: Double?,
        isApproximate: Bool = false
    ) {
        self.title = title
        self.detail = detail
        self.serviceArea = serviceArea
        self.latitude = latitude
        self.longitude = longitude
        self.isApproximate = isApproximate
    }

    public var hasCoordinates: Bool {
        latitude != nil && longitude != nil
    }

    /// Directions go to an exact point only, never to the area around someone's home.
    public var offersDirections: Bool {
        hasCoordinates && !isApproximate
    }
}

// MARK: - Services

/// One priced service offering.
public struct BusinessServiceRow: Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let detail: String?
    public let priceLabel: String
    /// Price sub-line ("per visit", "flat").
    public let unit: String?
    public let icon: PantopusIcon
    /// "Ask for a quote" shows on it (business Wave C).
    public let asksQuote: Bool
    /// "Book" shows on it instead: a time can be picked online.
    public let booking: BusinessServiceBooking?
    /// What its business lets customers do with it, in place of both buttons; empty where it chose nothing more.
    public let ways: [ServiceWay]
    /// Its photo, where the business gave it one.
    public let imageURL: String?

    public init(
        id: String,
        name: String,
        detail: String?,
        priceLabel: String,
        unit: String? = nil,
        icon: PantopusIcon = .tag,
        asksQuote: Bool = false,
        booking: BusinessServiceBooking? = nil,
        ways: [ServiceWay] = [],
        imageURL: String? = nil
    ) {
        self.imageURL = imageURL
        self.ways = ways
        self.id = id
        self.name = name
        self.detail = detail
        self.priceLabel = priceLabel
        self.unit = unit
        self.icon = icon
        self.asksQuote = asksQuote
        self.booking = booking
    }
}

// MARK: - Gallery

/// Tint role for a "Recent work" gallery tile placeholder.
public enum BusinessGalleryTint: Sendable, Hashable {
    case primary
    case success
    case slate
    case deep
}

/// One "Recent work" gallery item. Maps to the `GalleryStrip` primitive's
/// `GalleryTile` in the view layer (keeps this model SwiftUI-free).
public struct BusinessGalleryItem: Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String?
    public let tint: BusinessGalleryTint
    public let imageURL: URL?
    /// When non-nil the tile renders a dark "+N" see-all overlay.
    public let moreCount: Int?

    public init(
        id: String,
        label: String?,
        tint: BusinessGalleryTint = .slate,
        imageURL: URL? = nil,
        moreCount: Int? = nil
    ) {
        self.id = id
        self.label = label
        self.tint = tint
        self.imageURL = imageURL
        self.moreCount = moreCount
    }
}

// MARK: - Reviews

/// Rating histogram summary for the Reviews section.
public struct BusinessReviewSummary: Sendable, Hashable {
    public let average: Double
    public let count: Int
    /// Five fractions in `0...1`, ordered 5★→1★.
    public let distribution: [Double]

    public init(average: Double, count: Int, distribution: [Double]) {
        self.average = average
        self.count = count
        self.distribution = distribution
    }
}

/// One review card.
public struct BusinessReviewCard: Sendable, Hashable, Identifiable {
    public let id: String
    public let reviewerName: String
    public let reviewerAvatarURL: URL?
    public let rating: Int
    public let body: String
    /// Relative timestamp + optional service context ("1w · Standard clean").
    public let timestamp: String
    public let verified: Bool
    /// The business's published reply; `nil` until it answers.
    public internal(set) var ownerReply: String?
    /// From someone who paid the business through Pantopus: the "Paid customer" mark.
    public let paidCustomer: Bool
    /// Who wrote it, for a report.
    public let reviewerId: String?
    public let photos: [PostMediaItem]

    public init(
        id: String,
        reviewerName: String,
        reviewerAvatarURL: URL?,
        rating: Int,
        body: String,
        timestamp: String,
        verified: Bool = false,
        ownerReply: String? = nil,
        paidCustomer: Bool = false,
        reviewerId: String? = nil,
        photoURLs: [String]? = nil
    ) {
        // A review can carry documents too (every kind the upload takes); only its pictures are drawn.
        let documents: Set<String> = ["pdf", "doc", "docx", "xls", "xlsx", "txt"]
        photos = PostMediaItem.items(urls: photoURLs ?? []).filter { !documents.contains($0.url.pathExtension.lowercased()) }
        self.id = id
        self.reviewerName = reviewerName
        self.reviewerAvatarURL = reviewerAvatarURL
        self.rating = max(0, min(5, rating))
        self.body = body
        self.timestamp = timestamp
        self.verified = verified
        self.ownerReply = ownerReply
        self.paidCustomer = paidCustomer
        self.reviewerId = reviewerId
    }
}

/// Where the Reviews section's own read stands. The page never waits for it, and the section doesn't say
/// "No reviews yet" until a read has said so.
public enum BusinessReviewsRead: Sendable, Hashable {
    /// The first read is out and there is nothing to show yet.
    case loading
    /// The rows are the last answer (a refused read leaves none); another read may be out behind them.
    case loaded
    /// The first read failed, so there are no rows. `message` says why; the section offers a retry.
    case failed(message: String)
    /// A later read failed. The rows read at `shownAt` stay, and the section offers a retry.
    case refreshFailed(shownAt: Date)
}

// MARK: - Action dock

/// The sticky bottom dock. Primary is "Book" where a service books online,
/// else "Ask for a quote" (business Wave C), with "Contact" (message) beside
/// it, or "Contact" alone where neither is offered; the secondary swaps
/// between "Book" (open, established) and "Call" (newly-claimed / closed),
/// with an optional closed note.
public struct BusinessActionDock: Sendable, Hashable {
    public enum Secondary: Sendable, Hashable {
        case book
        case call
    }

    /// Ghost button beside Contact; `nil` shows Contact alone.
    public let secondary: Secondary?
    /// Closed note ("Closed now — messages answered at 8 AM"); `nil` when open.
    public let note: String?
    public let asksQuote: Bool
    /// The business's booking page, where one of its services books online: "Book" takes the place of "Ask for a
    /// quote".
    public let bookingPageSlug: String?

    public init(secondary: Secondary?, note: String?, asksQuote: Bool = false, bookingPageSlug: String? = nil) {
        self.secondary = secondary
        self.note = note
        self.asksQuote = asksQuote
        self.bookingPageSlug = bookingPageSlug
    }
}

// MARK: - Top-level payload

/// Top-level content payload emitted by `BusinessProfileViewModel`.
public struct BusinessProfileContent: Sendable, Hashable {
    public let businessId: String
    public let header: BusinessProfileHeader
    public let stats: [BusinessStatCell]
    public let categories: [BusinessCategoryChip]
    /// Every category it names, as it names them, for endorsing it.
    public let allCategories: [String]
    public let about: String?
    public let aboutChips: [BusinessAboutChip]
    public let status: BusinessOpenState?
    public let hours: [BusinessHoursRow]
    /// Its holidays in the next 30 days, under the weekly hours.
    public let holidayHours: [BusinessHolidayRow]
    public let serviceArea: BusinessServiceArea?
    /// Where else it is, under its main place; empty with one location.
    public let otherLocations: [BusinessOtherLocation]
    /// Where its services can be had by walking in, each with its hours; its main place too.
    public let walkInPlaces: [BusinessOtherLocation]
    public let services: [BusinessServiceRow]
    public let gallery: [BusinessGalleryItem]
    public let reviewSummary: BusinessReviewSummary?
    public internal(set) var reviews: [BusinessReviewCard]
    /// Where the reviews' own read stands; content built with its reviews in hand is `.loaded`.
    public let reviewsRead: BusinessReviewsRead
    public let dock: BusinessActionDock
    /// Seed for the Saved Places bookmark affordance when this profile has a saveable location.
    public let savedPlace: PendingSavePlace?
    /// Drives the "Just opened on Pantopus" trust note + empty sections.
    public let isNewlyClaimed: Bool
    /// Used by the "Call" dock action (`tel:` link).
    public let phoneNumber: String?
    /// The business's own site, which "Website" opens.
    public let websiteURL: URL?
    /// Surfaced so the host can switch chrome (Edit) when the viewer owns
    /// the business. B3.1 doesn't render owner chrome (that's B3.2 / A10.7).
    public let viewerIsOwner: Bool
    /// The business's public page (web `/b/:username`) is live, so Share can
    /// hand out that link.
    public let hasPublicPage: Bool
    /// P1: licence, bond and insurance lines from the official record the business proved (`business_claim`).
    /// Empty draws no card.
    public let trustLines: [BusinessTrustLine]
    public let trustSource: String?
    public let trustCheckedOn: String?
    /// On the business's team (the owner included): no customer's buttons (Book, Ask for a quote, Message, Follow).
    public let viewerOnTeam: Bool
    /// Its newest live Business Moments this person may see (the business map's card, contract §11).
    public let liveMoments: [BusinessLiveMoment]
    /// Its booking page while customers can book it (contract §11); nil for its own team.
    public let bookingPage: BusinessBookingPage?
    /// What can be ordered for pickup (Wave D), in place of the Services list; nil while it takes no orders.
    let storefront: Storefront?
    /// Its punch card (Phase C1), with how far this person is; nil without one.
    let loyalty: LoyaltySummaryDTO?
    /// It sells its own gift cards (Phase C1); nil while they are off for this person.
    let giftCards: GiftCardOfferDTO?

    init(
        businessId: String,
        header: BusinessProfileHeader,
        stats: [BusinessStatCell],
        categories: [BusinessCategoryChip],
        allCategories: [String] = [],
        about: String?,
        aboutChips: [BusinessAboutChip],
        status: BusinessOpenState?,
        hours: [BusinessHoursRow],
        holidayHours: [BusinessHolidayRow] = [],
        serviceArea: BusinessServiceArea?,
        otherLocations: [BusinessOtherLocation] = [],
        walkInPlaces: [BusinessOtherLocation] = [],
        services: [BusinessServiceRow],
        gallery: [BusinessGalleryItem],
        reviewSummary: BusinessReviewSummary?,
        reviews: [BusinessReviewCard],
        reviewsRead: BusinessReviewsRead = .loaded,
        dock: BusinessActionDock,
        savedPlace: PendingSavePlace? = nil,
        isNewlyClaimed: Bool,
        phoneNumber: String?,
        websiteURL: URL?,
        viewerIsOwner: Bool,
        hasPublicPage: Bool = false,
        trustLines: [BusinessTrustLine] = [],
        trustSource: String? = nil,
        trustCheckedOn: String? = nil,
        viewerOnTeam: Bool = false,
        liveMoments: [BusinessLiveMoment] = [],
        bookingPage: BusinessBookingPage? = nil,
        storefront: Storefront? = nil,
        loyalty: LoyaltySummaryDTO? = nil,
        giftCards: GiftCardOfferDTO? = nil
    ) {
        self.businessId = businessId
        self.header = header
        self.stats = stats
        self.categories = categories
        self.allCategories = allCategories
        self.about = about
        self.aboutChips = aboutChips
        self.status = status
        self.hours = hours
        self.holidayHours = holidayHours
        self.serviceArea = serviceArea
        self.otherLocations = otherLocations
        self.walkInPlaces = walkInPlaces
        self.services = services
        self.gallery = gallery
        self.reviewSummary = reviewSummary
        self.reviews = reviews
        self.reviewsRead = reviewsRead
        self.dock = dock
        self.savedPlace = savedPlace
        self.isNewlyClaimed = isNewlyClaimed
        self.phoneNumber = phoneNumber
        self.websiteURL = websiteURL
        self.viewerIsOwner = viewerIsOwner
        self.hasPublicPage = hasPublicPage
        self.trustLines = trustLines
        self.trustSource = trustSource
        self.trustCheckedOn = trustCheckedOn
        self.viewerOnTeam = viewerOnTeam || viewerIsOwner
        self.liveMoments = liveMoments
        self.bookingPage = bookingPage
        self.storefront = storefront
        self.loyalty = loyalty
        self.giftCards = giftCards
    }
}

/// Top-level render state for the Business Profile screen.
public enum BusinessProfileState: Sendable, Equatable {
    case loading
    case loaded(BusinessProfileContent)
    case notFound
    case error(message: String)
}
