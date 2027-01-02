package app.pantopus.android.data.api.models.dispatch

import app.pantopus.android.data.api.models.businessquotes.BusinessQuoteLineItem
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

// "What do you need?" (Track A, Real-World Dispatch Stage 2): one ask, sent privately to the right businesses.
// `backend/routes/dispatch.js`, under `/api/dispatch`: spec §5 (the frozen wire contract) plus the Wave 2 contract
// addendum's `ta-core` section (C, D). Off unless the server has it on for the caller: every route then answers 404 and
// none of these keys appears anywhere, so nothing of it is drawn. Every field is read as optional (production and the
// store apps run older servers than this app, and a later server may send a state this app doesn't know); what is
// absent is not drawn. Every amount, state and sentence is the server's: the app never adds amounts up, works a state
// out or decides a button from a status (`actions` says what this viewer may do).

/** A time someone wants, or one a business proposes; [label] is the server's words ("Sat Dec 26, 9 to 11 AM"). */
@JsonClass(generateAdapter = true)
data class DispatchWindowDto(
    @Json(name = "start_at") val startAt: String? = null,
    @Json(name = "end_at") val endAt: String? = null,
    val label: String? = null,
)

/** A photo with its location data already stripped at upload. */
@JsonClass(generateAdapter = true)
data class DispatchPhotoDto(
    val id: String? = null,
    val url: String? = null,
)

/**
 * What the server allows about the home: never an address. The requester reads exact [yearBuilt] and [sqft]; a business
 * reads them banded ([builtDecade] "1970s", [sqftAbout] to the nearest 250).
 */
@JsonClass(generateAdapter = true)
data class DispatchHomeFactsDto(
    @Json(name = "home_type") val homeType: String? = null,
    @Json(name = "year_built") val yearBuilt: Int? = null,
    @Json(name = "built_decade") val builtDecade: String? = null,
    val stories: Int? = null,
    val sqft: Int? = null,
    @Json(name = "sqft_about") val sqftAbout: Int? = null,
)

/** The job as a business reads it, and as the requester checks it before sending (role-filtered by the server). */
@JsonClass(generateAdapter = true)
data class ScopePacketDto(
    val category: String? = null,
    @Json(name = "category_label") val categoryLabel: String? = null,
    /** What invited businesses read: scrubbed of emails, phone numbers, links and street lines. */
    val summary: String? = null,
    /** `emergency`, `soon` or `flexible`. */
    val urgency: String? = null,
    @Json(name = "home_facts") val homeFacts: DispatchHomeFactsDto? = null,
    val photos: List<DispatchPhotoDto>? = null,
    @Json(name = "preferred_window") val preferredWindow: DispatchWindowDto? = null,
    /** The requester's own words; only the requester ever reads them. */
    val prompt: String? = null,
)

/** A business as a row names it. */
@JsonClass(generateAdapter = true)
data class DispatchBusinessRefDto(
    val id: String? = null,
    val name: String? = null,
    val username: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
)

/** "You paid them $180 last fall": a business this person paid before for this kind of work. */
@JsonClass(generateAdapter = true)
data class DispatchPaidBeforeDto(
    @Json(name = "last_paid_cents") val lastPaidCents: Int? = null,
    @Json(name = "last_paid_text") val lastPaidText: String? = null,
    @Json(name = "last_paid_at") val lastPaidAt: String? = null,
    @Json(name = "job_title") val jobTitle: String? = null,
)

/**
 * One entry of `candidates_preview`: a business someone could invite (`kind = business`), or, for people who could
 * help (2B), one count only (`kind = people`, [eligibleCount]): never a name, a distance or a list.
 */
@JsonClass(generateAdapter = true)
data class DispatchCandidateDto(
    val kind: String? = null,
    val business: DispatchBusinessRefDto? = null,
    val rating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int? = null,
    @Json(name = "license_verified") val licenseVerified: Boolean? = null,
    @Json(name = "distance_miles") val distanceMiles: Double? = null,
    /** "about 2.5 mi". */
    @Json(name = "distance_text") val distanceText: String? = null,
    @Json(name = "paid_before") val paidBefore: DispatchPaidBeforeDto? = null,
    /** `paid_before`, `licensed` or `nearby`: why it ranks where it does. There is no paid ranking. */
    val reason: String? = null,
    /** The server's suggested 2 or 3. */
    val preselected: Boolean? = null,
    @Json(name = "eligible_count") val eligibleCount: Int? = null,
) {
    /** A business with what a row needs; a count of people is never one. */
    val businessId: String?
        get() {
            val ref = business ?: return null
            return ref.id?.takeIf { kind != KIND_PEOPLE && it.isNotBlank() && !ref.name.isNullOrBlank() }
        }

    companion object {
        const val KIND_PEOPLE = "people"
    }
}

/** One quote that arrived and still stands, for the requester's side by side. Declines never appear (D2-INV-3). */
@JsonClass(generateAdapter = true)
data class DispatchQuoteDto(
    @Json(name = "invite_id") val inviteId: String? = null,
    val business: DispatchBusinessRefDto? = null,
    val rating: Double? = null,
    @Json(name = "review_count") val reviewCount: Int? = null,
    @Json(name = "license_verified") val licenseVerified: Boolean? = null,
    @Json(name = "quote_id") val quoteId: String? = null,
    @Json(name = "total_cents") val totalCents: Int? = null,
    @Json(name = "total_text") val totalText: String? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "deposit_text") val depositText: String? = null,
    @Json(name = "scope_notes") val scopeNotes: String? = null,
    @Json(name = "proposed_window") val proposedWindow: DispatchWindowDto? = null,
    /** Sent back on approve exactly as received (D2-INV-5). */
    @Json(name = "terms_digest") val termsDigest: String? = null,
    /** The Wave C conversation with this business. */
    @Json(name = "room_id") val roomId: String? = null,
    /** `quoted` or `accepted`. */
    val state: String? = null,
)

/** The access note's state; [instructions] only where the server allows this viewer to read it. */
@JsonClass(generateAdapter = true)
data class DispatchAccessDto(
    val kind: String? = null,
    @Json(name = "has_instructions") val hasInstructions: Boolean? = null,
    val instructions: String? = null,
    @Json(name = "valid_from") val validFrom: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
)

/** The street: the requester always; the business doing the job only inside its access window (D2-INV-2). */
@JsonClass(generateAdapter = true)
data class DispatchAddressDto(
    val line1: String? = null,
    val line2: String? = null,
    val city: String? = null,
    val state: String? = null,
    @Json(name = "postal_code") val postalCode: String? = null,
)

/** What the business doing the job sent when it marked it done. */
@JsonClass(generateAdapter = true)
data class DispatchProofDto(
    val notes: String? = null,
    val media: List<DispatchPhotoDto>? = null,
    @Json(name = "reported_at") val reportedAt: String? = null,
)

/** "Something's wrong" was reported: the Pantopus team knows; [supportUrl] reaches them. */
@JsonClass(generateAdapter = true)
data class DispatchAttentionDto(
    @Json(name = "opened_at") val openedAt: String? = null,
    @Json(name = "support_url") val supportUrl: String? = null,
)

/**
 * What to pay now: a Wave C deposit invoice ([invoiceId], 2A) paid with the existing deposit sheet, or a card hold on the
 * `dispatch` rail ([clientSecret] and the sheet's keys, 2B Crew Days and paid help) shown with the same payment sheet.
 */
@JsonClass(generateAdapter = true)
data class DispatchPayDto(
    @Json(name = "invoice_id") val invoiceId: String? = null,
    @Json(name = "amount_cents") val amountCents: Int? = null,
    @Json(name = "amount_text") val amountText: String? = null,
    @Json(name = "payment_id") val paymentId: String? = null,
    @Json(name = "client_secret") val clientSecret: String? = null,
    @Json(name = "customer_id") val customerId: String? = null,
    @Json(name = "ephemeral_key") val ephemeralKey: String? = null,
    @Json(name = "publishable_key") val publishableKey: String? = null,
)

/** An approval waiting for its deposit: the dispatch becomes scheduled once the payment lands. */
@JsonClass(generateAdapter = true)
data class DispatchPendingApprovalDto(
    @Json(name = "invite_id") val inviteId: String? = null,
    val pay: DispatchPayDto? = null,
)

/** The business's customer, once it has the job (what any Wave C business sees of its customer). */
@JsonClass(generateAdapter = true)
data class DispatchCustomerDto(
    val id: String? = null,
    val name: String? = null,
    @Json(name = "avatar_url") val avatarUrl: String? = null,
)

/** What THIS viewer may do now: buttons are drawn from these, never from the status. */
@JsonClass(generateAdapter = true)
data class DispatchActionsDto(
    val route: Boolean? = null,
    val approve: Boolean? = null,
    val cancel: Boolean? = null,
    val confirm: Boolean? = null,
    val attention: Boolean? = null,
    @Json(name = "mark_in_motion") val markInMotion: Boolean? = null,
    @Json(name = "report_done") val reportDone: Boolean? = null,
    val quote: Boolean? = null,
    val decline: Boolean? = null,
    /** 2B: a person asked for a favor or paid help may take it (first accept wins). */
    val accept: Boolean? = null,
    /** 2B: a card hold of the caller's still wants its card (`POST /:id/pay`). */
    val pay: Boolean? = null,
    /** 2B: the one who was paid may give it all back before payout. */
    val refund: Boolean? = null,
    /** The requester of a finished job: look at what "Save to my home" would keep. */
    @Json(name = "review_home_save") val reviewHomeSave: Boolean? = null,
)

/** A business's own invite, as it reads it. Its own declined invite is simply gone. */
@JsonClass(generateAdapter = true)
data class DispatchInviteDto(
    val id: String? = null,
    @Json(name = "dispatch_id") val dispatchId: String? = null,
    @Json(name = "business_id") val businessId: String? = null,
    /** `sent`, `quoted`, `accepted`, `released` or `expired`. */
    val status: String? = null,
    @Json(name = "sent_at") val sentAt: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "responded_at") val respondedAt: String? = null,
    @Json(name = "quote_id") val quoteId: String? = null,
    @Json(name = "quote_cents") val quoteCents: Int? = null,
    @Json(name = "quote_text") val quoteText: String? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "proposed_window") val proposedWindow: DispatchWindowDto? = null,
    /** 2B: `favor` or `paid` for a person asked. */
    val pool: String? = null,
    @Json(name = "offer_cents") val offerCents: Int? = null,
    @Json(name = "offer_text") val offerText: String? = null,
    /** "You get $34.00": the offer less the fee, for paid help. */
    @Json(name = "what_you_get_text") val whatYouGetText: String? = null,
)

/** One dispatch, serialized for the caller's role (`GET /api/dispatch/:id`). */
@JsonClass(generateAdapter = true)
data class DispatchDto(
    val id: String = "",
    /** `requester`, `invited`, `fulfiller` or `released`. */
    @Json(name = "viewer_role") val viewerRole: String? = null,
    @Json(name = "dispatch_kind") val dispatchKind: String? = null,
    @Json(name = "route_mode") val routeMode: String? = null,
    @Json(name = "license_required") val licenseRequired: Boolean? = null,
    /** "Camas, WA": all an invited business ever sees of where. */
    @Json(name = "area_label") val areaLabel: String? = null,
    val scope: ScopePacketDto? = null,
    @Json(name = "created_at") val createdAt: String? = null,
    @Json(name = "updated_at") val updatedAt: String? = null,
    // The requester and the business doing the job.
    val status: String? = null,
    /** One calm line for this viewer ("Waiting for quotes", "Scheduled for Sat Dec 26"). */
    @Json(name = "status_text") val statusText: String? = null,
    /** What happens by itself without an answer to finished work; what support decided; how a paid deposit comes back. Whole sentences. */
    @Json(name = "confirm_note") val confirmNote: String? = null,
    @Json(name = "support_note") val supportNote: String? = null,
    @Json(name = "money_note") val moneyNote: String? = null,
    @Json(name = "scheduled_window") val scheduledWindow: DispatchWindowDto? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "price_text") val priceText: String? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "deposit_text") val depositText: String? = null,
    @Json(name = "linked_quote_id") val linkedQuoteId: String? = null,
    /** The Wave C conversation of the accepted quote. */
    @Json(name = "room_id") val roomId: String? = null,
    @Json(name = "completion_proof") val completionProof: DispatchProofDto? = null,
    val attention: DispatchAttentionDto? = null,
    // The requester only.
    @Json(name = "home_id") val homeId: String? = null,
    @Json(name = "routing_expires_at") val routingExpiresAt: String? = null,
    /** Who they chose to ask, exactly as sent: never with a status. */
    @Json(name = "invited_businesses") val invitedBusinesses: List<DispatchBusinessRefDto>? = null,
    /** Only quotes that arrived and still stand. */
    val quotes: List<DispatchQuoteDto>? = null,
    val fulfiller: DispatchBusinessRefDto? = null,
    @Json(name = "pending_approval") val pendingApproval: DispatchPendingApprovalDto? = null,
    @Json(name = "home_log_id") val homeLogId: String? = null,
    /** The terms the requester approved; for a Crew Day moved by the crew, the new ones to approve. */
    @Json(name = "terms_digest") val termsDigest: String? = null,
    // An invited or released business only.
    val invite: DispatchInviteDto? = null,
    // The requester; the business doing the job only inside its window.
    val address: DispatchAddressDto? = null,
    val access: DispatchAccessDto? = null,
    // The business doing the job.
    val customer: DispatchCustomerDto? = null,
    @Json(name = "distance_text") val distanceText: String? = null,
    val actions: DispatchActionsDto? = null,
    // 2B.
    /** The person helping, once they accepted ("Jonah R."). */
    @Json(name = "fulfiller_person") val fulfillerPerson: DispatchPersonDto? = null,
    /** The dispatch's payments on the rail (a service has one, role `price`). */
    val payment: List<DispatchPaymentDto>? = null,
    @Json(name = "crew_day") val crewDay: CrewDayDto? = null,
)

/** A shop purchase: Wave D's own storefront and bag, never a second checkout here. */
@JsonClass(generateAdapter = true)
data class StorefrontHandoffDto(
    val username: String? = null,
    val business: DispatchBusinessRefDto? = null,
    val items: List<StorefrontHandoffItemDto>? = null,
    /** `/b/<username>?order=1&source=dispatch`. */
    @Json(name = "deep_link") val deepLink: String? = null,
)

@JsonClass(generateAdapter = true)
data class StorefrontHandoffItemDto(
    val id: String? = null,
    val name: String? = null,
    @Json(name = "price_cents") val priceCents: Int? = null,
    @Json(name = "price_text") val priceText: String? = null,
    @Json(name = "image_url") val imageUrl: String? = null,
    /** `/b/<username>?item=<id>&order=1&source=dispatch`. */
    @Json(name = "deep_link") val deepLink: String? = null,
)

/** Nobody to suggest (D2-INV-4): a calm ask ready for the Pulse composer, never an empty list alone. */
@JsonClass(generateAdapter = true)
data class DispatchFallbackDto(
    val kind: String? = null,
    val text: String? = null,
)

// ─── The requester ────────────────────────────────────────────────

/** `POST /api/dispatch/draft` (spec §5.1). The same [clientRequestId] is the same draft. */
@JsonClass(generateAdapter = true)
data class DraftDispatchRequest(
    val prompt: String,
    @Json(name = "dispatch_kind") val dispatchKind: String? = null,
    @Json(name = "home_id") val homeId: String? = null,
    @Json(name = "photo_file_ids") val photoFileIds: List<String>? = null,
    @Json(name = "rebook_business_id") val rebookBusinessId: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String,
)

/** The draft's answer: what fits, the businesses to pick from, the shop to buy from, or the calm fallback. */
@JsonClass(generateAdapter = true)
data class DraftDispatchResponse(
    val dispatch: DispatchDto? = null,
    @Json(name = "suggested_route") val suggestedRoute: String? = null,
    @Json(name = "license_required") val licenseRequired: Boolean? = null,
    @Json(name = "candidates_preview") val candidatesPreview: List<DispatchCandidateDto>? = null,
    @Json(name = "storefront_handoff") val storefrontHandoff: StorefrontHandoffDto? = null,
    val fallback: DispatchFallbackDto? = null,
    /** 2B: what people nearby take for paid help (a range from at least 5). */
    @Json(name = "price_hint") val priceHint: PriceHintDto? = null,
    /** 2B: a crew already coming near the person, to join. */
    @Json(name = "crew_day") val crewDay: CrewDayDto? = null,
)

/** The only words a requester may change before sending (`scope_edits`). */
@JsonClass(generateAdapter = true)
data class DispatchScopeEditsDto(
    val summary: String? = null,
    val urgency: String? = null,
)

/** `POST /api/dispatch/:id/route`: sends the draft to the 1–3 businesses the person approved. Nothing is sent before. */
@JsonClass(generateAdapter = true)
data class RouteDispatchRequest(
    @Json(name = "selected_business_ids") val selectedBusinessIds: List<String>? = null,
    @Json(name = "scope_edits") val scopeEdits: DispatchScopeEditsDto? = null,
    @Json(name = "preferred_window") val preferredWindow: DispatchWindowDto? = null,
    /** 2B: `favor` or `individual_paid` asks people (no businesses). */
    @Json(name = "route_mode") val routeMode: String? = null,
    /** 2B paid help: the fixed amount offered. */
    @Json(name = "offer_cents") val offerCents: Int? = null,
    /** 2B: start a Crew Day with the one business chosen. */
    @Json(name = "crew_day") val crewDay: Boolean? = null,
    /** 2B: join the Crew Day already coming. */
    @Json(name = "crew_day_group_id") val crewDayGroupId: String? = null,
)

/** `{ dispatch }`: what most dispatch routes answer. */
@JsonClass(generateAdapter = true)
data class DispatchEnvelope(
    val dispatch: DispatchDto? = null,
)

/** `GET /api/dispatch/mine`: the requester's own (drafts are never listed). */
@JsonClass(generateAdapter = true)
data class DispatchPageDto(
    val dispatches: List<DispatchDto>? = null,
    @Json(name = "next_cursor") val nextCursor: String? = null,
)

/** `POST /api/dispatch/:id/approve` (spec §5.1). */
@JsonClass(generateAdapter = true)
data class ApproveDispatchRequest(
    /** Left out to approve a Crew Day's moved date (the dispatch is `changed`). */
    @Json(name = "invite_id") val inviteId: String?,
    @Json(name = "terms_digest") val termsDigest: String,
    @Json(name = "access_kind") val accessKind: String? = null,
    @Json(name = "access_instructions") val accessInstructions: String? = null,
    @Json(name = "client_request_id") val clientRequestId: String,
)

/** The approve answer: scheduled now, or a Wave C deposit to pay by card first ([pay]). */
@JsonClass(generateAdapter = true)
data class ApproveDispatchResponse(
    val dispatch: DispatchDto? = null,
    val pay: DispatchPayDto? = null,
)

/** `POST /api/dispatch/:id/access`: sets or replaces the access note while scheduled, or takes it back ([revoke]). */
@JsonClass(generateAdapter = true)
data class DispatchAccessRequest(
    @Json(name = "access_kind") val accessKind: String? = null,
    @Json(name = "access_instructions") val accessInstructions: String? = null,
    val revoke: Boolean? = null,
)

/**
 * `POST /api/dispatch/:id/attention` and `/cancel`: the business acted for (nothing typed is taken), and on a cancel the
 * requester's own reason, if they gave one ([DispatchCancelReason]).
 */
@JsonClass(generateAdapter = true)
data class DispatchNoteRequest(
    @Json(name = "business_id") val businessId: String? = null,
    val reason: String? = null,
)

/** Why somebody calls off their own request, in the words tasks use. Only they read it again. */
enum class DispatchCancelReason(
    val wireValue: String,
    val label: String,
) {
    ChangedPlans("changed_plans", "Changed plans"),
    FoundSomeoneElse("found_someone_else", "Found someone else"),
    TooExpensive("too_expensive", "Too expensive"),
    Other("other", "Other reason"),
}

// ─── A business's private invites (its Quotes) ──────────────────────

/** `GET /api/dispatch/invites/mine` row: the invite plus what the business may read of the job before quoting. */
@JsonClass(generateAdapter = true)
data class DispatchInviteCardDto(
    val id: String? = null,
    @Json(name = "dispatch_id") val dispatchId: String? = null,
    @Json(name = "business_id") val businessId: String? = null,
    val status: String? = null,
    @Json(name = "sent_at") val sentAt: String? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    @Json(name = "quote_id") val quoteId: String? = null,
    @Json(name = "quote_text") val quoteText: String? = null,
    val category: String? = null,
    @Json(name = "category_label") val categoryLabel: String? = null,
    val summary: String? = null,
    @Json(name = "area_label") val areaLabel: String? = null,
    @Json(name = "distance_text") val distanceText: String? = null,
    val urgency: String? = null,
    @Json(name = "preferred_window") val preferredWindow: DispatchWindowDto? = null,
    @Json(name = "photo_count") val photoCount: Int? = null,
    @Json(name = "license_required") val licenseRequired: Boolean? = null,
    /** `/app/dispatch/<dispatch_id>?business_id=<business_id>`. */
    @Json(name = "deep_link") val deepLink: String? = null,
    /** 2B: `favor` or `paid` for a person asked. */
    val pool: String? = null,
    @Json(name = "offer_text") val offerText: String? = null,
    @Json(name = "what_you_get_text") val whatYouGetText: String? = null,
    @Json(name = "crew_day") val crewDay: CrewDayDto? = null,
)

/** `GET /api/dispatch/invites/mine` (spec §5.2): open invites, `sent` and `quoted`. */
@JsonClass(generateAdapter = true)
data class DispatchInvitePageDto(
    val invites: List<DispatchInviteCardDto>? = null,
    @Json(name = "next_cursor") val nextCursor: String? = null,
)

/**
 * `POST /api/dispatch/invites/:inviteId/respond` (spec §5.2). `decline` is one tap and carries nothing else; `quote`
 * carries the whole price, the deposit, the notes and the window, and sends a real Wave C quote.
 */
@JsonClass(generateAdapter = true)
data class RespondDispatchInviteRequest(
    val action: String,
    @Json(name = "quote_cents") val quoteCents: Int? = null,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "quote_scope_notes") val quoteScopeNotes: String? = null,
    @Json(name = "proposed_window") val proposedWindow: DispatchWindowDto? = null,
    @Json(name = "business_id") val businessId: String? = null,
    // The business's existing Wave C quote form may send its own keys beside those (same meaning and limits).
    val title: String? = null,
    @Json(name = "line_items") val lineItems: List<BusinessQuoteLineItem>? = null,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "expires_at") val expiresAt: String? = null,
    /** The same id again is the same quote. */
    @Json(name = "client_request_id") val clientRequestId: String? = null,
)

/** The respond answer: the dispatch and invite as they are now (absent after a decline). */
@JsonClass(generateAdapter = true)
data class RespondDispatchInviteResponse(
    val dispatch: DispatchDto? = null,
    val invite: DispatchInviteDto? = null,
)

/** `POST /api/dispatch/:id/status` (spec §5.2): the business doing the job is on its way, or done with proof. */
@JsonClass(generateAdapter = true)
data class DispatchStatusRequest(
    val status: String,
    @Json(name = "completion_proof") val completionProof: DispatchProofRequest? = null,
    @Json(name = "business_id") val businessId: String? = null,
)

@JsonClass(generateAdapter = true)
data class DispatchProofRequest(
    @Json(name = "media_file_ids") val mediaFileIds: List<String>? = null,
    val notes: String? = null,
)

/**
 * `POST /invites/{inviteId}/preview` (addendum 2A.Q): the quote's own keys; the server prices it for the requester it
 * would go to (Wave C's rule for that person) and names nobody. Answers Wave C's preview as it is.
 */
@JsonClass(generateAdapter = true)
data class DispatchInvitePreviewRequest(
    @Json(name = "business_id") val businessId: String? = null,
    @Json(name = "quote_cents") val quoteCents: Int,
    @Json(name = "deposit_cents") val depositCents: Int? = null,
    @Json(name = "tax_cents") val taxCents: Int? = null,
    @Json(name = "line_items") val lineItems: List<BusinessQuoteLineItem>? = null,
)
