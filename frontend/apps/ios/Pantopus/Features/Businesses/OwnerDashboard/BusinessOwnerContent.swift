//
//  BusinessOwnerContent.swift
//  Pantopus
//
//  A10.7 — Render-only models for the single-business owner dashboard.
//  The owner view is the owner-facing twin of A10.6: it reuses the exact
//  public render (`BusinessProfileContent`, from B3.1) for the
//  "preview as neighbor" frame, and overlays owner-only chrome — live
//  status, insight tiles, a profile-strength card, edit-affordance rows,
//  and a per-review reply composer — for the owner / edit frame.
//
//  The shared business truth lives in `publicProfile`; the owner frame
//  reads its header / status / categories / about / hours / service area /
//  services / gallery / rating summary from there, so the two frames can
//  never describe different businesses (the design's shared `MARLOW`
//  const).
//
//  Design reference: `docs/designs/A10/business-owner-frames.jsx`
//  (FrameOwnerEdit + FramePreviewPublic) and
//  `docs/new-design-parity-batch2.md` § A10.7. Business violet throughout.
//

import Foundation

// MARK: - Insights

/// One "This week" insight tile — views / actions / customers (Wave F), or views / followers / reviews from an older
/// server — each with an optional trend pill against the previous 7 days and an optional note. Drives `InsightTiles`.
public struct OwnerInsightTile: Sendable, Hashable, Identifiable {
    public let id: String
    public let icon: PantopusIcon
    public let value: String
    public let label: String
    /// The trend pill; `nil` renders none (the server sent no trend).
    public let trend: BusinessTrendPill?
    /// A quiet line under the label ("all-time · 2 new").
    public let note: String?
    /// The whole tile for VoiceOver; nil reads its value and label.
    public let spoken: String?

    /// `delta` is an upward week-over-week pill ("18%"), as the tiles drew before Wave F.
    public init(
        id: String,
        icon: PantopusIcon,
        value: String,
        label: String,
        delta: String? = nil,
        trend: BusinessTrendPill? = nil,
        note: String? = nil,
        spoken: String? = nil
    ) {
        self.id = id
        self.icon = icon
        self.value = value
        self.label = label
        self.trend = trend ?? delta.map { BusinessTrendPill(direction: .up, text: $0) }
        self.note = note
        self.spoken = spoken
    }
}

// MARK: - Profile strength

/// One checklist row in the profile-strength card. Done rows strike through;
/// pending rows surface an inline CTA ("Add").
public struct OwnerStrengthStep: Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public let done: Bool
    /// Inline CTA label on a pending step ("Add"); `nil` on done steps.
    public let ctaLabel: String?

    public init(id: String, label: String, done: Bool, ctaLabel: String? = nil) {
        self.id = id
        self.label = label
        self.done = done
        self.ctaLabel = ctaLabel
    }
}

/// Profile-strength card content: a percentage + caption + completion
/// checklist. Mirrors the existing strength-meter idiom (a progress bar
/// over a per-rule list) for the owner's "finish these" page-completion.
public struct OwnerProfileStrength: Sendable, Hashable {
    /// 0...100 completeness.
    public let percent: Int
    /// "One step from a complete page".
    public let caption: String
    public let steps: [OwnerStrengthStep]

    public init(percent: Int, caption: String, steps: [OwnerStrengthStep]) {
        self.percent = max(0, min(100, percent))
        self.caption = caption
        self.steps = steps
    }
}

// MARK: - Owner reviews (reply composer)

/// One recent review in the owner frame. When `reply` is non-nil the card
/// renders the business's published reply (violet left-border); otherwise it
/// renders the inline `ReviewReplyComposer` ("Reply").
public struct OwnerReviewItem: Sendable, Hashable, Identifiable {
    public let id: String
    public let reviewerName: String
    public let reviewerAvatarURL: URL?
    /// Relative time + service context ("2d · Deep clean").
    public let meta: String
    public let rating: Int
    public let body: String
    /// The owner's reply, if already sent. `nil` → show the reply composer.
    public let reply: String?
    /// From someone who paid the business through Pantopus: the "Paid customer" mark.
    public let paidCustomer: Bool

    public init(
        id: String,
        reviewerName: String,
        reviewerAvatarURL: URL?,
        meta: String,
        rating: Int,
        body: String,
        reply: String? = nil,
        paidCustomer: Bool = false
    ) {
        self.id = id
        self.reviewerName = reviewerName
        self.reviewerAvatarURL = reviewerAvatarURL
        self.meta = meta
        self.rating = max(0, min(5, rating))
        self.body = body
        self.reply = reply
        self.paidCustomer = paidCustomer
    }
}

// MARK: - Founding offer

/// First-50 "Founding Business" offer banner. Present only when the offer
/// is still active, this business has not already claimed a slot, and the
/// owner has not dismissed the banner — the same three-way gate RN applies
/// (`src/app/businesses/[id]/index.tsx:108-119`).
public struct OwnerFoundingOffer: Sendable, Hashable {
    /// `slots_remaining` from `GET /api/businesses/founding-offer/status`.
    public let slotsRemaining: Int
    /// True while `POST …/founding-offer/claim` is in flight.
    public let isClaiming: Bool

    public init(slotsRemaining: Int, isClaiming: Bool = false) {
        self.slotsRemaining = slotsRemaining
        self.isClaiming = isClaiming
    }
}

// MARK: - Top-level payload

/// Top-level content for the owner dashboard. `publicProfile` is the exact
/// A10.6 render reused by the preview frame and read by the owner frame's
/// shared sections; the remaining fields are owner-only overlays.
public struct BusinessOwnerContent: Sendable, Hashable {
    public let access: BusinessTeamAccessDTO

    public func allows(_ permission: String) -> Bool {
        access.hasAccess && (access.isOwner == true || access.permissions.contains(permission))
    }

    public let businessId: String
    /// Whether the page is published / live ("Page is live").
    public let isLive: Bool
    /// Edit-recency meta ("Edited 3d ago").
    public let editedMeta: String
    public let insights: [OwnerInsightTile]
    public let profileStrength: OwnerProfileStrength
    /// Section-header affordance on Reviews ("2 to reply"); `nil` when none.
    public let reviewsToReplyLabel: String?
    public let reviews: [OwnerReviewItem]
    /// The shared public render — reused verbatim for "preview as neighbor"
    /// and read by the owner frame for the business's own data.
    public let publicProfile: BusinessProfileContent
    /// True when `access.role_base` ∈ `owner | admin | editor` — the same
    /// gate React Native puts on its "Post as this business" composer
    /// (`src/app/businesses/[id]/index.tsx:67`). The dashboard no longer
    /// offers that composer: businesses reply, they don't post to Pulse
    /// (Pulse S1; `POST /api/businesses/:businessId/posts` answers
    /// `BUSINESS_CANNOT_POST`).
    public let canPostAsBusiness: Bool
    /// Founding-business offer banner; `nil` renders nothing.
    public let foundingOffer: OwnerFoundingOffer?
    /// Drives the header chip: "Business · Verified" only when verified,
    /// otherwise the "Verification pending" state the My businesses card shows.
    public let isVerified: Bool
    /// The 7-day Insights answer in its Wave F shape (`business_insights_v2` on): it opens Insights at once and
    /// brings the action queue, the Insights link and the Customers row. Nil keeps the dashboard as it was.
    public let liveInsights: BusinessInsightsResponse?
    /// The dashboard's `features.insights_v2` (Wave F); nil from a server that doesn't say.
    public let insightsV2: Bool?
    /// Storefront orders waiting to be accepted (Wave D); nil where this member runs no orders, or from a server
    /// without storefronts, and then nothing of orders shows.
    public let pendingOrders: Int?
    /// Refunds asked for, waiting for an answer here.
    public let refundAsks: BusinessDashboardResponse.RefundAsks?
    /// Returns that wait for the shop.
    public let returnAsks: BusinessDashboardResponse.RefundAsks?
    /// Tables asked for, waiting for an answer here.
    public let tableRequests: BusinessDashboardResponse.TableRequests?
    /// Streets that want a Crew Day this business could run.
    public let crewDayRequests: BusinessDashboardResponse.CrewDayRequests?
    public let pickupLine: String?

    /// Wave F's surfaces show: the dashboard says the switch is on, or (an older server) Insights answered in the
    /// Wave F shape.
    public var hasInsightsV2: Bool {
        insightsV2 ?? (liveInsights != nil)
    }

    public init(
        businessId: String,
        isLive: Bool,
        editedMeta: String,
        insights: [OwnerInsightTile],
        profileStrength: OwnerProfileStrength,
        reviewsToReplyLabel: String?,
        reviews: [OwnerReviewItem],
        publicProfile: BusinessProfileContent,
        canPostAsBusiness: Bool = false,
        foundingOffer: OwnerFoundingOffer? = nil,
        isVerified: Bool = false,
        access: BusinessTeamAccessDTO = .init(hasAccess: true, isOwner: true, roleBase: "owner"),
        liveInsights: BusinessInsightsResponse? = nil,
        insightsV2: Bool? = nil,
        pendingOrders: Int? = nil,
        refundAsks: BusinessDashboardResponse.RefundAsks? = nil,
        returnAsks: BusinessDashboardResponse.RefundAsks? = nil,
        tableRequests: BusinessDashboardResponse.TableRequests? = nil,
        crewDayRequests: BusinessDashboardResponse.CrewDayRequests? = nil,
        pickupLine: String? = nil
    ) {
        self.refundAsks = refundAsks
        self.returnAsks = returnAsks
        self.tableRequests = tableRequests
        self.crewDayRequests = crewDayRequests
        self.pickupLine = pickupLine
        self.insightsV2 = insightsV2
        self.pendingOrders = pendingOrders
        self.access = access
        self.liveInsights = liveInsights?.isWaveF == true ? liveInsights : nil
        self.foundingOffer = foundingOffer
        self.isVerified = isVerified
        self.businessId = businessId
        self.isLive = isLive
        self.editedMeta = editedMeta
        self.insights = insights
        self.profileStrength = profileStrength
        self.reviewsToReplyLabel = reviewsToReplyLabel
        self.reviews = reviews
        self.publicProfile = publicProfile
        self.canPostAsBusiness = canPostAsBusiness
    }

    /// Roles the backend's `profile.edit` permission resolves to for the
    /// business-post route (`backend/routes/businesses.js:4198`).
    public static let postingRoles: Set<String> = ["owner", "admin", "editor"]

    /// `publicProfile` for the preview frame, with the replies this dashboard
    /// holds: the public read comes from before a reply saved here, and the
    /// preview shows what neighbors see now.
    public var previewProfile: BusinessProfileContent {
        var profile = publicProfile
        profile.reviews = publicProfile.reviews.map { card in
            guard let reply = reviews.first(where: { $0.id == card.id })?.reply else { return card }
            var replied = card
            replied.ownerReply = reply
            return replied
        }
        return profile
    }

    /// Returns a copy with `reply` set on the review matching `reviewId`.
    /// Backs the local-state reply stub (no backend in B3.2).
    public func applyingReply(_ reply: String, to reviewId: String) -> BusinessOwnerContent {
        let updated = reviews.map { review -> OwnerReviewItem in
            guard review.id == reviewId else { return review }
            return OwnerReviewItem(
                id: review.id,
                reviewerName: review.reviewerName,
                reviewerAvatarURL: review.reviewerAvatarURL,
                meta: review.meta,
                rating: review.rating,
                body: review.body,
                reply: reply,
                paidCustomer: review.paidCustomer
            )
        }
        return BusinessOwnerContent(
            businessId: businessId,
            isLive: isLive,
            editedMeta: editedMeta,
            insights: insights,
            profileStrength: profileStrength,
            reviewsToReplyLabel: recomputeReplyLabel(after: updated),
            reviews: updated,
            publicProfile: publicProfile,
            canPostAsBusiness: canPostAsBusiness,
            foundingOffer: foundingOffer,
            isVerified: isVerified,
            access: access,
            liveInsights: liveInsights,
            insightsV2: insightsV2,
            pendingOrders: pendingOrders,
            refundAsks: refundAsks,
            returnAsks: returnAsks,
            tableRequests: tableRequests,
            crewDayRequests: crewDayRequests,
            pickupLine: pickupLine
        )
    }

    /// Returns a copy with a different founding-offer banner state — used
    /// for the dismiss (`nil`) and the in-flight claim spinner.
    public func withFoundingOffer(_ offer: OwnerFoundingOffer?) -> BusinessOwnerContent {
        BusinessOwnerContent(
            businessId: businessId,
            isLive: isLive,
            editedMeta: editedMeta,
            insights: insights,
            profileStrength: profileStrength,
            reviewsToReplyLabel: reviewsToReplyLabel,
            reviews: reviews,
            publicProfile: publicProfile,
            canPostAsBusiness: canPostAsBusiness,
            foundingOffer: offer,
            isVerified: isVerified,
            access: access,
            liveInsights: liveInsights,
            insightsV2: insightsV2,
            pendingOrders: pendingOrders,
            refundAsks: refundAsks,
            returnAsks: returnAsks,
            tableRequests: tableRequests,
            crewDayRequests: crewDayRequests,
            pickupLine: pickupLine
        )
    }

    /// Add a completed optional section without replacing other live state. `liveInsights` replaces the kept answer
    /// only when given (`.some(nil)` clears it).
    func withAdditionalContent(
        insights: [OwnerInsightTile]? = nil,
        reviews: [OwnerReviewItem]? = nil,
        publicProfile: BusinessProfileContent? = nil,
        liveInsights: BusinessInsightsResponse?? = nil
    ) -> BusinessOwnerContent {
        BusinessOwnerContent(
            businessId: businessId,
            isLive: isLive,
            editedMeta: editedMeta,
            insights: insights ?? self.insights,
            profileStrength: profileStrength,
            reviewsToReplyLabel: reviews.map { recomputeReplyLabel(after: $0) } ?? reviewsToReplyLabel,
            reviews: reviews ?? self.reviews,
            publicProfile: publicProfile ?? self.publicProfile,
            canPostAsBusiness: canPostAsBusiness,
            foundingOffer: foundingOffer,
            isVerified: isVerified,
            access: access,
            liveInsights: liveInsights ?? self.liveInsights,
            insightsV2: insightsV2,
            pendingOrders: pendingOrders,
            refundAsks: refundAsks,
            returnAsks: returnAsks,
            tableRequests: tableRequests,
            crewDayRequests: crewDayRequests,
            pickupLine: pickupLine
        )
    }

    private func recomputeReplyLabel(after updated: [OwnerReviewItem]) -> String? {
        let pending = updated.filter { $0.reply == nil }.count
        return pending > 0 ? "\(pending) to reply" : nil
    }
}

/// Top-level render state for the owner dashboard.
public enum BusinessOwnerState: Sendable, Equatable {
    case loading
    case loaded(BusinessOwnerContent)
    case notFound
    case error(message: String)
}
