@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling.invitee.confirm

import app.pantopus.android.data.api.models.mailoffers.OfferPreviewDto
import app.pantopus.android.data.api.models.scheduling.BookableHostDto
import app.pantopus.android.data.api.models.scheduling.PackageCreditDto
import app.pantopus.android.data.api.models.scheduling.PublicEventTypeView
import app.pantopus.android.data.api.models.scheduling.PublicPageView
import app.pantopus.android.data.scheduling.SchedulingError
import app.pantopus.android.ui.screens.scheduling._shared.BookedBusiness
import app.pantopus.android.ui.screens.scheduling.invitee.discovery.LinkedOpening

/**
 * Models shared by the A6 invitee commit flow (D1 intake → D2 review → D3
 * confirmed) and the D4 manage surface. Kept Compose-free so the view-model and
 * `ConfirmUtils` can be unit-tested on the JVM.
 */

/** The host's intake question schema (forward-compatible — see `ConfirmUtils`). */
enum class IntakeFieldType { Text, Textarea, Select, Multiselect, Checkbox, Phone }

data class IntakeQuestion(
    val id: String? = null,
    val label: String,
    val fieldType: IntakeFieldType = IntakeFieldType.Text,
    val options: List<String> = emptyList(),
    val required: Boolean = false,
    val sortOrder: Int = 0,
)

/** A single answer value — text, multi-select choices, or a checkbox flag. */
sealed interface AnswerValue {
    data class Text(val value: String) : AnswerValue

    data class Choices(val value: List<String>) : AnswerValue

    data class Flag(val value: Boolean) : AnswerValue
}

/**
 * Optional signed-in invitee identity used to prefill D1 ("Booking as …").
 * Mirrors iOS `InviteePrefill`; supplied by the slot-picker hand-off when a
 * booker is signed in. Absent for the anonymous public path (the common case).
 */
data class InviteePrefill(
    val name: String,
    val email: String,
)

/** The controlled intake form state. */
data class IntakeValues(
    val firstName: String = "",
    val lastName: String = "",
    val email: String = "",
    val phone: String = "",
    /** Where a service done at the customer's is (Wave C). */
    val address: String = "",
    /** Keyed by `ConfirmUtils.questionKey(q, i)`. */
    val answers: Map<String, AnswerValue> = emptyMap(),
    /** Optional guest emails (sent inside `answers.guest_emails`). */
    val guests: List<String> = emptyList(),
    /**
     * True while a signed-in identity is prefilled — collapses the editable
     * name/email fields into the "Booking as" chip. Cleared by "Not you?".
     */
    val isPrefilled: Boolean = false,
)

/** The step the single-destination commit flow is on. */
enum class ConfirmStep { Details, Review, Payment, Confirmed }

/**
 * Everything A5's slot picker hands to the A6 commit flow. Passed as an
 * in-process composable argument (the flow is a local step of A5's
 * `book/{slug}` destination — there is no separate route, so the DTOs travel as
 * objects, not nav-arg strings).
 */
data class InviteeConfirmArgs(
    val slug: String? = null,
    val eventTypeSlug: String? = null,
    val oneOffToken: String? = null,
    val eventType: PublicEventTypeView,
    val page: PublicPageView? = null,
    val opening: LinkedOpening? = null,
    val hostName: String,
    val ownerType: String? = null,
    val questions: List<IntakeQuestion> = emptyList(),
    val startAtUtc: String,
    val endAtUtc: String? = null,
    val tz: String,
    /** Signed-in invitee identity to prefill D1, when one is known. */
    val prefill: InviteePrefill? = null,
    /** Who they asked for, when several people share the service; null: anyone. */
    val host: BookableHostDto? = null,
    /** A fresh choice after changed terms starts a new review, even for the same time. */
    val termsRefresh: Int = 0,
    /** The signed-in reviewer, even when booking for someone else. */
    val reviewerId: String? = null,
) {
    /** "Maria, Juniper Home Care" when someone was asked for, else just whose service it is. */
    val withWhom: String get() = host?.let { "${it.name}, $hostName" } ?: hostName
}

/** The terminal D3 payload, set once the booking is created. */
data class ConfirmedData(
    val bookingId: String,
    val manageToken: String?,
    val sentToEmail: String,
    val requiresApproval: Boolean,
    val confirmationMessage: String?,
    /** Non-null for priced bookings (behind the paid flag). */
    val paid: PaidConfirmInfo? = null,
    /** Where it is, in the server's words (Wave C). */
    val whereText: String? = null,
    /** Booked by someone signed in: it's in My bookings, and they get a notice. Only a guest is emailed. */
    val signedIn: Boolean = false,
    /** Whoever is looking has an account, even when they booked with another email. */
    val hasAccount: Boolean = false,
    /** "Paid with 1 session of 5 massages. 3 left."; null when no package was used. */
    val packageText: String? = null,
)

/** Receipt summary once the payment is in; both amounts are the server's own text (Wave C). */
data class PaidConfirmInfo(
    /** What was paid when booking. */
    val paidText: String,
    /** What is left to pay after; null: nothing, it was paid in full. */
    val balanceText: String? = null,
    /** The monospace transaction/timestamp line under the amounts. */
    val txnLine: String? = null,
)

/**
 * The full commit-flow state — a single data class (rather than a sealed
 * Loading/Loaded set) because the flow is seeded with its data up front and is
 * a multi-step form, not a fetchable surface. The fetchable A6 surface (D4
 * manage) uses the sealed [ManageBookingUiState] instead.
 */
data class ConfirmFlowState(
    val step: ConfirmStep = ConfirmStep.Details,
    val values: IntakeValues = IntakeValues(),
    val shownErrors: Map<String, String> = emptyMap(),
    val slotStartUtc: String = "",
    val slotEndUtc: String? = null,
    val tz: String = "UTC",
    val submitting: Boolean = false,
    val conflict: SchedulingError.Conflict? = null,
    val errorMessage: String? = null,
    /** The refusal that is about a booking they already have: under it is the way to My bookings. */
    val earlierBooking: String? = null,
    /** The server let the time go before it was paid for, and another is picked. Nothing is held until it's booked. */
    val timeLetGo: Boolean = false,
    val clientSecret: String? = null,
    /** The card sheet took the payment; only the server's word is missing. */
    val paymentTaken: Boolean = false,
    val manageToken: String? = null,
    /**
     * The id of the booking `submit()` created — stashed even when the flow
     * detours through [ConfirmStep.Payment] (where [confirmed] isn't built yet)
     * so the post-payment [ConfirmedData] and its receipt/nav carry the real id.
     */
    val createdBookingId: String? = null,
    val confirmed: ConfirmedData? = null,
    /** Where the booking made is, in the server's words. */
    val whereText: String? = null,
    /** The business that was booked, to write to. */
    val business: BookedBusiness? = null,
    /** A booking to open on its own page: it was paid for and let go all the same, and the page says what became of the money. */
    val openBooking: String? = null,
    /** What the host says to someone who has booked. */
    val confirmationMessage: String? = null,
    /** Wave E: the mail coupon on this booking, as the server takes it off; null when there is none. */
    val coupon: OfferPreviewDto? = null,
    /** The server is being asked what the coupon takes off: Pay waits for the price. */
    val couponChecking: Boolean = false,
    /** Why the coupon that came along isn't off the price. */
    val couponNote: String? = null,
    /** The server hasn't said whether the coupon can be used: it stays, and nothing is booked before it is asked again. */
    val couponRetry: Boolean = false,
    /** The way on while the coupon is in use. */
    val couponHint: String? = null,
    /** A package the customer holds that can pay for this; null when they have none. */
    val credit: PackageCreditDto? = null,
    /** One session of [credit] pays for it, and nothing is charged. */
    val usingCredit: Boolean = false,
    /** Why the package couldn't be used. */
    val creditNote: String? = null,
    /**
     * True when the entered email resolves to an existing account — surfaces the
     * D1 "You have an account" info banner. No public lookup endpoint exists yet,
     * so this stays false today (deferred backend signal).
     */
    val existingAccount: Boolean = false,
    /** The old review cannot be submitted again. The customer must choose from the refreshed page. */
    val changedTerms: String? = null,
    /** Close this review without releasing or repeating work that may have reached the server. */
    val accountChanged: Boolean = false,
) {
    /** The review can't be booked before the coupon has been asked about again. A package session doesn't need it. */
    val waitsForCoupon: Boolean get() = step == ConfirmStep.Review && couponRetry && !usingCredit && !timeLetGo
}

// ─── D4 manage state ─────────────────────────────────────────────────────────

/** The four-state idiom for the fetchable D4 manage surface. */
sealed interface ManageBookingUiState {
    data object Loading : ManageBookingUiState

    /** Token expired / invalid — the TokenAccept-style error halo. */
    data object Expired : ManageBookingUiState

    data class Error(val message: String) : ManageBookingUiState

    data class Loaded(val data: ManageBookingData) : ManageBookingUiState
}

/** Lifecycle status the manage surface renders a badge + actions for. */
enum class ManageStatus { Confirmed, Pending, Past, Cancelled }

data class ManageBookingData(
    val token: String,
    val status: ManageStatus,
    val eventName: String,
    val hostName: String,
    val ownerType: String?,
    val startUtc: String?,
    val endUtc: String?,
    val whenLabel: String,
    val tzLabel: String,
    /** Null: no place to show. */
    val locationLabel: String?,
    val locationSub: String?,
    val inviteeName: String?,
    /** What was said when it was cancelled. */
    val cancelReason: String? = null,
    /** The business said no to it, rather than it being cancelled. */
    val declined: Boolean = false,
    /** What became of its money once it was cancelled. */
    val cancelledMoneyText: String? = null,
    /** That money isn't back yet, and asking again tries again. */
    val canRetryRefund: Boolean = false,
    val cancellationPolicy: String?,
    val pageSlug: String?,
    val canReschedule: Boolean,
    val canCancel: Boolean,
    /** Active but both actions are gated by the cutoff/policy window. */
    val windowClosed: Boolean,
    /** What cancelling now gives back of what they paid; null when no money comes into it. */
    val refundText: String? = null,
    /** "$60.00 deposit paid · $160.00 to pay after", from the server (Wave C). */
    val moneyText: String? = null,
    /** The bill to pay now, and its Pay button's words. */
    val bill: String? = null,
    val billText: String? = null,
    /** It waits to be paid for, and this is what's paid now. */
    val payNowText: String? = null,
    /** A quote's visit that was dropped: what the job's card says, and its Cancel job while it's there. */
    val quoteJob: ManageQuoteJob? = null,
    /** Read only: its link's time is up, and it's only there to read (Wave C follow-up 6). */
    val closed: Boolean = false,
)
