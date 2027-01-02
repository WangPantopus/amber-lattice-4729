@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.compose.gig

import app.pantopus.android.data.api.models.gigs.AlreadyPostedDto
import app.pantopus.android.data.api.models.gigs.CareDetailsDto
import app.pantopus.android.data.api.models.gigs.EventDetailsDto
import app.pantopus.android.data.api.models.gigs.LogisticsDetailsDto
import app.pantopus.android.data.api.models.gigs.MagicTaskItemDto
import app.pantopus.android.data.api.models.gigs.RemoteDetailsDto
import app.pantopus.android.data.gigs.GigFormReply
import app.pantopus.android.ui.screens.deals.handle.HandleItTerms
import app.pantopus.android.ui.screens.gigs.GigsCategory

/**
 * A12.8 — the describe-first Post-a-Task wizard: four steps + a success
 * terminal. Step 1 renders either the Magic describe surface (default)
 * or the manual category grid, toggled by [ComposeMode].
 */
enum class GigComposeStep(
    val ordinal0: Int,
) {
    Describe(0),
    FillGaps(1),
    BudgetMode(2),
    Review(3),
    Success(4),

    /** "What must the job include?", between the gaps and the price while `gig_scope` is on; last here, as drafts keep the numbers. */
    Includes(5),
    ;

    /**
     * One-indexed position used in the "N of 4" top-bar readout, or
     * `null` for the success terminal.
     */
    val stepNumber: Int?
        get() =
            when (this) {
                Describe -> 1
                FillGaps -> 2
                BudgetMode -> 3
                Review -> 4
                Includes, Success -> null
            }

    companion object {
        /** Total number of "step N of M" steps shown in the readout. */
        const val PROGRESS_TOTAL: Int = 4

        fun fromOrdinal(value: Int): GigComposeStep = entries.firstOrNull { it.ordinal0 == value } ?: Describe
    }
}

/**
 * The category the user picks (or Magic detects): every category the
 * backend accepts (`VALID_CATEGORIES`, web's `GIG_CATEGORIES`). The first
 * eight mirror the chip palette in `gigs-frames.jsx` CATS; `Other` is the
 * catch-all the composer keeps but doesn't offer as a tile. Keys match
 * [GigsCategory].
 */
enum class GigComposeCategory(
    val key: String,
) {
    Handyman("handyman"),
    Cleaning("cleaning"),
    Moving("moving"),
    PetCare("petcare"),
    ChildCare("childcare"),
    Tutoring("tutoring"),
    Delivery("delivery"),
    Tech("tech"),
    Photography("photography"),
    Cooking("cooking"),
    Gardening("gardening"),
    EventHelp("eventhelp"),
    Errands("errands"),
    GroceryPickup("grocerypickup"),
    Plumbing("plumbing"),
    Electrical("electrical"),
    Hvac("hvac"),
    Roofing("roofing"),
    GeneralContractor("generalcontractor"),
    LandscapingPro("landscapingpro"),
    HomeInspector("homeinspector"),
    PaintingPro("paintingpro"),
    Flooring("flooring"),
    Other("other"),
    ;

    /** The feed's category for this one (same key): its label, color and glyph. */
    val gigsCategory: GigsCategory
        get() = GigsCategory.entries.firstOrNull { it.key == key } ?: GigsCategory.Other

    val label: String
        get() = gigsCategory.label

    /**
     * The backend's category name (`magicTaskService.js` VALID_CATEGORIES),
     * sent on `POST /api/gigs/magic-post` as iOS and web send it.
     */
    val backendLabel: String
        get() =
            when (this) {
                Handyman -> "Handyman"
                Cleaning -> "Cleaning"
                Moving -> "Moving"
                PetCare -> "Pet Care"
                ChildCare -> "Child Care"
                Tutoring -> "Tutoring"
                Delivery -> "Delivery"
                Tech -> "Tech Support"
                Photography -> "Photography"
                Cooking -> "Cooking"
                Gardening -> "Gardening"
                EventHelp -> "Event Help"
                Errands -> "Errands"
                GroceryPickup -> "Grocery Pickup"
                Plumbing -> "Plumbing"
                Electrical -> "Electrical"
                Hvac -> "HVAC"
                Roofing -> "Roofing"
                GeneralContractor -> "General Contractor"
                LandscapingPro -> "Landscaping Pro"
                HomeInspector -> "Home Inspector"
                PaintingPro -> "Painting Pro"
                Flooring -> "Flooring"
                Other -> "Other"
            }

    companion object {
        /**
         * Maps a `GigsCategory.key` (or any unrecognised string) into
         * the compose enum. Used so the Hub's category-specific entry
         * preselects the right tile.
         */
        fun fromRawKey(raw: String?): GigComposeCategory? {
            val key = raw?.lowercase().orEmpty()
            if (key.isEmpty() || key == "all") return null
            return entries.firstOrNull { it.key == key }
        }

        /**
         * Maps a magic-draft `category` onto the compose enum. The backend
         * answers with display names ("Pet Care", "Tech Support",
         * "Event Help"…), so separators are ignored and any value outside
         * its list lands on Other. Mirrors iOS
         * `GigComposeCategory.from(backendCategory:)`. Null for blank input.
         */
        fun fromBackendCategory(raw: String?): GigComposeCategory? {
            val key =
                raw
                    ?.lowercase()
                    ?.replace("_", "")
                    ?.replace("-", "")
                    ?.replace(" ", "")
                    .orEmpty()
            if (key.isBlank()) return null
            if (key == "techsupport") return Tech
            return entries.firstOrNull { it.key == key } ?: Other
        }
    }
}

/**
 * A12.8 — entry mode for step 1. `Magic` is the default AI-assisted
 * describe path; `Manual` is the category-grid alternate reachable via
 * the "Pick category" ghost CTA.
 */
enum class ComposeMode { Magic, Manual }

/**
 * A12.8 — describe-step engagement tiles (One-time "Done once" /
 * Recurring "Weekly +" / Open-ended "Until done"). They prefill the
 * schedule downstream; how the task is priced is chosen on the price step
 * ([GigEngagementMode]).
 */
enum class GigComposeEngagementMode { OneTime, Recurring, OpenEnded }

/**
 * The three ways to post a task (docs/product/gigs-set-prices), each with its
 * wire `engagement_mode` and `pay_type`.
 */
enum class GigEngagementMode(
    val wireValue: String,
    val payType: String,
    val label: String,
    val subcopy: String,
    /** Test-tag suffix: the `price_style` the server gives the task. */
    val tag: String,
) {
    CuratedOffers("curated_offers", "fixed", "Set a price", "People say yes to it and you pick.", "set_price"),
    InstantAccept("instant_accept", "fixed", "Need now", "The first person with a verified home who accepts gets it.", "need_now"),
    Quotes("quotes", "offers", "Get quotes", "Each person names a price. Best for licensed or large work.", "quotes"),
    ;

    /** The poster names the price. */
    val asksPrice: Boolean get() = this != Quotes

    companion object {
        /**
         * What the composer opens on: Get quotes for licensed work, Set a price for everything else. Need now is always
         * the person's own choice, because it holds money on their card as soon as someone accepts.
         */
        fun opensOn(
            category: GigComposeCategory?,
            taskArchetype: String? = null,
        ): GigEngagementMode {
            val pro = GigComposeViewModel.ARCHETYPE_PRO_SERVICE
            val licensed = taskArchetype == pro || category?.let { GigComposeViewModel.archetypeForCategory(it) } == pro
            return if (licensed) Quotes else CuratedOffers
        }
    }
}

/** "How long will it take?": the lengths a typical price is known for. [words] finishes "Neighbors paid $35 to $55 for …". */
enum class GigTaskLength(
    val hours: Double?,
    val label: String,
    val words: String,
) {
    HalfHour(0.5, "30 min", "about 30 minutes"),
    OneHour(1.0, "1 hour", "about an hour"),
    TwoHours(2.0, "2 hours", "about 2 hours"),
    HalfDay(4.0, "Half a day", "about half a day"),
    NotSure(null, "Not sure", ""),
    ;

    /** On the review, beside the day: "about 1 hour". */
    val shortWords: String? get() = if (this == OneHour) "about 1 hour" else words.ifEmpty { null }

    companion object {
        /** Longer jobs than this have no length on the list (`gigStartingPrices.js`). */
        private const val LONGEST_HOURS = 6.0

        /** The length on the list nearest to a drafted estimate; null when there is none, or it is off the list. */
        fun nearest(hours: Double?): GigTaskLength? {
            if (hours == null || hours <= 0.0 || hours > LONGEST_HOURS) return null
            return entries.filter { it.hours != null }.minByOrNull { kotlin.math.abs((it.hours ?: 0.0) - hours) }
        }
    }
}

/** The saved card a Need now task is held on: its id from `GET /api/payments/methods`, and "Visa ···· 4242". */
data class GigHoldCard(
    val id: String,
    val label: String,
)

/** Schedule-type radio in the Fill-gaps "When" section. */
enum class GigComposeScheduleType(
    val label: String,
) {
    OneTime("One-time"),
    Recurring("Recurring"),
    Flexible("Flexible"),
    ;

    /**
     * Wire value forwarded as `schedule_type` on magic-post. `OneTime`
     * with a date is `scheduled`; everything else maps to `flexible`
     * (urgent posts override to `asap` at body-build time).
     */
    val wireValue: String
        get() =
            when (this) {
                OneTime -> "scheduled"
                Recurring -> "flexible"
                Flexible -> "flexible"
            }

    fun subcopy(): String =
        when (this) {
            OneTime -> "A single date and time."
            Recurring -> "Repeats on a regular cadence."
            Flexible -> "Whenever works for both of you."
        }
}

/** Location-mode radio in the Fill-gaps "Where" section. */
enum class GigComposeLocationMode(
    val label: String,
) {
    YourAddress("Your address"),
    APlace("A place"),
    Virtual("Virtual"),
    ;

    val wireMode: String
        get() =
            when (this) {
                YourAddress -> "home"
                APlace -> "address"
                Virtual -> "custom"
            }

    fun subcopy(): String =
        when (this) {
            YourAddress -> "Helpers come to the address on your account."
            APlace -> "Helpers come to a different address you'll enter."
            Virtual -> "Done over phone, video, or messages — no on-site visit."
        }
}

/**
 * E.1 — cancellation-policy tier surfaced by the composer's policy picker
 * sheet, in the website's words. What each really costs is `services/gigStopService.js`.
 */
enum class GigCancellationPolicy(
    val label: String,
    val detail: String,
    val wireValue: String,
) {
    Flexible("Flexible", "Free cancellation anytime before work starts.", "flexible"),
    Moderate("Standard", "Free within 1 hour of acceptance. 5% fee after.", "standard"),
    Strict("Strict", "Free within 10 minutes of acceptance. 10% fee after.", "strict"),
}

/** E.1 — the composer picker sheets, presented one-at-a-time over the wizard. */
enum class GigPickerSheet { Attachment, Category, Deadline, Policy, Urgency, Tags, Identity }

/**
 * P6c — one business the user can post on behalf of, projected from
 * `GET /api/businesses/my-businesses` (`backend/routes/businesses.js:680`).
 * [id] is the membership row's `business_user_id` — the business's
 * postable User id that rides magic-post as `beneficiary_user_id`.
 * Personal has no option object (it's the null selection).
 */
data class GigComposeIdentityOption(
    val id: String,
    val name: String,
)

/**
 * P0.2 — one in-flight (or failed) photo upload tile. Uploaded photos
 * graduate into [GigComposeFormState.photoIds] as URLs; these transient
 * tiles are never persisted (raw bytes can't survive process death anyway).
 */
data class GigComposePhotoUpload(
    val id: String,
    val failed: Boolean = false,
)

/**
 * P0.2 — raw bytes of a picked attachment, held by the view-model for
 * upload + retry. Not a data class — [bytes] is an array, so structural
 * equality would be misleading.
 */
class GigComposePickedPhoto(
    val filename: String,
    val mimeType: String,
    val bytes: ByteArray,
)

/**
 * Plain-old-data address fields collected for `APlace` (and, for
 * `YourAddress`, copied from the primary Home).
 */
data class GigComposePlaceAddress(
    val line1: String = "",
    val city: String = "",
    val state: String = "",
    val zip: String = "",
    /** The picked suggestion's point (`POST /api/geo/resolve`); a new Street clears it. */
    val latitude: Double? = null,
    val longitude: Double? = null,
    /** `YourAddress` — the Home it came from, so the task shows on that Home. */
    val homeId: String? = null,
) {
    val isComplete: Boolean
        get() =
            line1.trim().isNotEmpty() &&
                city.trim().isNotEmpty() &&
                state.trim().isNotEmpty() &&
                zip.trim().isNotEmpty()

    val hasPoint: Boolean get() = latitude != null && longitude != null
}

/** A12.8 — projected smart-template chip for the empty describe state. */
data class GigComposeTemplate(
    val id: String,
    val label: String,
    /** Emoji glyph (may be empty). */
    val icon: String,
    /** Text seeded into the describe field on tap. */
    val seedText: String,
)

/**
 * A12.8 — post-submit success metadata from magic-post: undo window +
 * notified counts for the success step.
 */
data class GigComposePostResult(
    val gigId: String,
    /** Epoch millis when the undo window closes. */
    val undoDeadlineEpochMs: Long,
    val nearbyHelpers: Int,
    val notifiedCount: Int,
    /** This form had been posted before, and its answer never came: nothing new was posted. */
    val alreadyPosted: AlreadyPostedDto? = null,
)

/**
 * Validation constants enforced at the UI layer. The backend also
 * validates (`backend/routes/magicTask.js:57`); these mirror the
 * prompt's stricter UI rules.
 */
object GigComposeLimits {
    const val TITLE_MIN: Int = 5
    const val TITLE_MAX: Int = 100
    const val DESCRIPTION_MIN: Int = 20
    const val DESCRIPTION_MAX: Int = 2000
    const val MAX_PHOTOS: Int = 6

    /** E.1 — gig tag cap. Mirrors `tags` `.max(5)` in the backend schema. */
    const val MAX_TAGS: Int = 5

    /** Magic Task describe textarea cap (matches A12.8 "184 / 500"). */
    const val DESCRIBE_MAX: Int = 500

    /** delivery_errand items cap — mirrors `items` `.max(20)`. */
    const val MAX_ITEMS: Int = 20
}

/**
 * delivery_errand route fields. Unlike the archetype JSONB modules these
 * ride as flat snake_case gig columns — `pickup_address`,
 * `pickup_notes`, `dropoff_address`, `dropoff_notes`,
 * `delivery_proof_required` (`backend/routes/gigs.js:481-486`; the read
 * side is `GigDto.pickupAddress`).
 */
data class GigDeliveryDetails(
    val pickupAddress: String = "",
    val pickupNotes: String = "",
    val dropoffAddress: String = "",
    val dropoffNotes: String = "",
    val proofRequired: Boolean = false,
) {
    val hasAnyData: Boolean
        get() =
            pickupAddress.isNotBlank() ||
                pickupNotes.isNotBlank() ||
                dropoffAddress.isNotBlank() ||
                dropoffNotes.isNotBlank() ||
                proofRequired
}

/**
 * pro_service_quote requirements — flat columns again
 * (`requires_license`, `license_type`, `requires_insurance`,
 * `scope_description`, `deposit_required`, `deposit_amount`;
 * `backend/routes/gigs.js:499-505`). [depositAmount] is held as text
 * like the budget fields and parsed at send time.
 */
data class GigProServiceDetails(
    val requiresLicense: Boolean = false,
    val licenseType: String = "",
    val requiresInsurance: Boolean = false,
    val scopeDescription: String = "",
    val depositRequired: Boolean = false,
    val depositAmount: String = "",
) {
    /**
     * A deposit toggle with no (positive) amount blocks the step —
     * mirrors RN's "amount required when the deposit toggle is on".
     */
    val isDepositAmountMissing: Boolean
        get() = depositRequired && (depositAmount.toDoubleOrNull() ?: 0.0) <= 0.0

    val hasAnyData: Boolean
        get() =
            requiresLicense ||
                licenseType.isNotBlank() ||
                requiresInsurance ||
                scopeDescription.isNotBlank() ||
                depositRequired ||
                depositAmount.isNotBlank()
}

/**
 * Snapshot of all wizard form state. Scalar fields mirror into
 * [androidx.lifecycle.SavedStateHandle] so the wizard survives config
 * changes and process death (module objects + items are kept in-memory
 * only — see [GigComposeViewModel]).
 */
data class GigComposeFormState(
    val step: Int = GigComposeStep.Describe.ordinal0,
    /** A12.8 — step-1 entry mode (Magic describe vs manual picker). */
    val composeMode: ComposeMode = ComposeMode.Magic,
    /** A12.8 — plain-English Magic Task input. */
    val describeText: String = "",
    /** Archetype-category parsed from [describeText] (debounced), mirrored into [category]. */
    val detectedArchetype: GigComposeCategory? = null,
    /** Backend `task_archetype` (e.g. "home_service") from the magic draft. */
    val taskArchetype: String? = null,
    val category: GigComposeCategory? = null,
    val title: String = "",
    val description: String = "",
    val photoIds: List<String> = emptyList(),
    /** The poster's price in dollars, as typed. Unused for quotes. */
    val price: String = "",
    /** How long it will take; null until one is chosen. */
    val length: GigTaskLength? = null,
    /** The card a Need now task is held on when someone accepts. */
    val holdCard: GigHoldCard? = null,
    val scheduleType: GigComposeScheduleType? = null,
    val scheduledStartISO: String? = null,
    val locationMode: GigComposeLocationMode? = null,
    val placeAddress: GigComposePlaceAddress = GigComposePlaceAddress(),
    /** `YourAddress` — the primary Home's address and point, loaded when that mode is picked. */
    val homeAddress: GigComposePlaceAddress? = null,
    /** E.1 — optional hard deadline (`deadline`), ISO-8601. null ⇒ flexible. */
    val deadlineISO: String? = null,
    /** E.1 — cancellation policy (`cancellation_policy`). null ⇒ backend default. */
    val cancellationPolicy: GigCancellationPolicy? = null,
    /** E.1 — boost flag (`is_urgent`). */
    val isUrgent: Boolean = false,
    /** E.1 — freeform tags (`tags`), stored without the leading `#`. */
    val tags: List<String> = emptyList(),
    /** The way of posting the person chose; null keeps the one the category opens on. */
    val engagementOverride: GigEngagementMode? = null,
    /** What the job must include (`gig_scope`); null: not asked yet, or not at all. */
    val includes: Includes? = null,
    /** "Let Pantopus handle it" (`deal_agent`): theirs alone, and it starts nothing before the task is posted. */
    val handleIt: HandleItTerms? = null,
    /** P6c — selected business identity (`beneficiary_user_id`). null = Personal. */
    val beneficiaryUserId: String? = null,
    /** P6c — display name of the selected business (chip label). */
    val beneficiaryLabel: String? = null,
    /** This form's own id, kept with it wherever it waits and sent with every try: posted twice, it is one task. */
    val requestId: String? = null,
    /** It was sent and got no answer: what is known of it. */
    val reply: GigFormReply? = null,
    // Archetype module objects — prefilled from the magic draft, edited
    // in Fill gaps, forwarded verbatim on magic-post. In-memory only.
    val careDetails: CareDetailsDto? = null,
    val logisticsDetails: LogisticsDetailsDto? = null,
    val remoteDetails: RemoteDetailsDto? = null,
    val eventDetails: EventDetailsDto? = null,
    /** delivery_errand shopping list (≤[GigComposeLimits.MAX_ITEMS]). */
    val items: List<MagicTaskItemDto> = emptyList(),
    /** delivery_errand route (flat `pickup_*` / `dropoff_*` columns). */
    val deliveryDetails: GigDeliveryDetails? = null,
    /** pro_service_quote requirements (flat `requires_*` columns). */
    val proServiceDetails: GigProServiceDetails? = null,
) {
    val currentStep: GigComposeStep
        get() = GigComposeStep.fromOrdinal(step)

    /** How the task is posted: the person's choice, or what its category opens on. */
    val way: GigEngagementMode
        get() = engagementOverride ?: GigEngagementMode.opensOn(category, taskArchetype)

    /** The price as a number above zero, or null. */
    val priceValue: Double?
        get() = price.toDoubleOrNull()?.takeIf { it > 0.0 }

    /** The price step is complete: a price for the first two ways, and a card to hold it on for Need now. */
    val hasValidPrice: Boolean
        get() = !way.asksPrice || (priceValue != null && (way != GigEngagementMode.InstantAccept || holdCard != null))

    /** Describe-step tile selection, derived from the schedule prefill. */
    val engagementMode: GigComposeEngagementMode
        get() =
            when (scheduleType) {
                GigComposeScheduleType.Recurring -> GigComposeEngagementMode.Recurring
                GigComposeScheduleType.Flexible -> GigComposeEngagementMode.OpenEnded
                else -> GigComposeEngagementMode.OneTime
            }

    /** True when any user-visible field carries data — drives the close-confirm gate. */
    val hasAnyData: Boolean
        get() =
            describeText.isNotEmpty() ||
                category != null ||
                title.isNotEmpty() ||
                description.isNotEmpty() ||
                photoIds.isNotEmpty() ||
                price.isNotEmpty() ||
                length != null ||
                scheduleType != null ||
                scheduledStartISO != null ||
                locationMode != null ||
                placeAddress.isComplete ||
                placeAddress.line1.isNotEmpty() ||
                deadlineISO != null ||
                cancellationPolicy != null ||
                isUrgent ||
                tags.isNotEmpty() ||
                items.isNotEmpty() ||
                deliveryDetails?.hasAnyData == true ||
                proServiceDetails?.hasAnyData == true

    companion object {
        val EMPTY = GigComposeFormState()
    }
}

/** Outbound navigation events the screen consumes. */
sealed interface GigComposeOutboundEvent {
    /** Pop the wizard with no further navigation. */
    data object Dismiss : GigComposeOutboundEvent

    /** Pop the wizard and say where the draft is. */
    data object DraftSaved : GigComposeOutboundEvent

    /** Pop the wizard and route to the newly-created gig's detail. */
    data class OpenGigDetail(
        val gigId: String,
    ) : GigComposeOutboundEvent

    /** Pop the wizard and open the editor of the task this form was posted as before. */
    data class EditGig(
        val gigId: String,
    ) : GigComposeOutboundEvent
}
