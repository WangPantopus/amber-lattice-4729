@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.scheduling.bookings

import app.pantopus.android.data.api.models.scheduling.BookingActionsDto
import app.pantopus.android.data.api.models.scheduling.BookingDetailResponse
import app.pantopus.android.data.api.models.scheduling.BookingDto
import app.pantopus.android.data.api.models.scheduling.BookingMoneyDto
import app.pantopus.android.data.api.models.scheduling.BookingParticipantDto
import app.pantopus.android.data.api.models.scheduling.BookingTeamPersonDto
import app.pantopus.android.data.api.models.scheduling.CancelChoiceDto
import app.pantopus.android.data.api.models.scheduling.ReviewedBooking
import app.pantopus.android.data.api.models.scheduling.reviewed
import app.pantopus.android.data.scheduling.SchedulingOwner
import app.pantopus.android.ui.screens.businesses.money.BookingPayLink
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillStatus
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingPillar
import app.pantopus.android.ui.theme.PantopusIcon

/** One intake answer rendered in the expandable card. */
data class IntakeAnswer(val label: String, val value: String)

/** A booking's location, mapped from the event type's `location_mode`. */
data class LocationInfo(val icon: PantopusIcon, val value: String, val sub: String?)

/**
 * One node in the booking status timeline (design frames 1/3/5 · "Status" card).
 * Mirrors iOS `BookingTimelineStep`.
 */
data class TimelineStep(val label: String, val time: String?, val done: Boolean)

/** A chat with a booking's customer, as its business or as oneself. */
data class BookingChat(
    val roomId: String,
    val customerId: String,
    val customerName: String,
    val asBusinessUserId: String?,
)

/** The mapped detail view model the E2 screen renders. */
data class BookingDetailData(
    val id: String,
    val owner: SchedulingOwner,
    val pillar: SchedulingPillar,
    val ownerLabel: String,
    val status: BookingStatus,
    val pillStatus: SchedulingPillStatus,
    val eventName: String,
    val whenRange: String,
    val startUtc: String?,
    val endUtc: String?,
    val requesterName: String,
    val requesterFirstName: String,
    val requesterInitials: String,
    val requesterSub: String,
    /** What they wrote for a number when they booked, as they typed it. */
    val requesterPhone: String? = null,
    /** The number in it that a tap dials; null when it holds none, and then it is only read. */
    val requesterDial: String? = null,
    /** Who to message, when they have an account and this person may write to them. */
    val requesterUserId: String? = null,
    val location: LocationInfo?,
    /** "Room 2 and Chair 1": what a business's booking holds, for its own team. */
    val reserved: LocationInfo? = null,
    val intakeAnswers: List<IntakeAnswer>,
    /** Who on a business's team goes to it. */
    val assignedUserId: String? = null,
    /** Their name, where the viewer may read the team. */
    val assignedName: String? = null,
    /** Who Reassign offers, from the server (decisions 4 and 11, Dec 8); null when it didn't say. */
    val reassignTo: List<MemberOption>? = null,
    val timeline: List<TimelineStep>,
    val cancelledNote: String?,
    /** The customer cancelled it themself. */
    val cancelledByRequester: Boolean = false,
    val rescheduled: Boolean,
    val eventEnded: Boolean,
    val hasConflict: Boolean,
    val hasPayment: Boolean,
    val creditRedeemed: Boolean,
    val currency: String?,
    // Server-/status-derived gates for the dock + kebab actions.
    val canApprove: Boolean,
    val canDecline: Boolean,
    val canReschedule: Boolean,
    val canReassign: Boolean,
    val canCancel: Boolean,
    val canMarkNoShow: Boolean = false,
    /** It has started, and the server lets this person mark it done. */
    val canMarkDone: Boolean = false,
    /** The service has several seats: who has one, how many are left, and who waits. */
    val hasSeats: Boolean = false,
    val participant: BookingParticipantDto? = null,
    /** "$60.00 deposit paid · $160.00 to collect", from the server (Wave C). */
    val moneyText: String? = null,
    /** What cancelling it does, in the server's words (Wave C). */
    val cancelText: String? = null,
    /** Set while this person may send the bill for what's left. */
    val collectText: String? = null,
    /** Asked first, as the web does. */
    val collectAsk: CollectAsk? = null,
    /** A cancelled one's refund, in the server's words for the business (decision 10, Dec 8). */
    val refund: RefundShown? = null,
    /** A quote's visit: what Cancel offers (unschedule it, or cancel the job), as the server words them. */
    val cancelChoices: List<CancelChoiceDto> = emptyList(),
    /** Set instead while the guest, who has no account, can be sent a payment link. */
    val payLink: BookingPayLink? = null,
    /** The time and person this page shows, sent with every change to it. */
    val reviewed: ReviewedBooking? = null,
    /** A business's booking that is over, for someone who runs its bookings: the same person, another time. */
    val canBookAgain: Boolean = false,
    /** Its service, when several people share one start. */
    val classId: String? = null,
) {
    /** It was done, missed or cancelled, and this person isn't only a guest of it. */
    val isOver: Boolean
        get() = participant == null && status in setOf(BookingStatus.Completed, BookingStatus.NoShow, BookingStatus.Cancelled)

    val isActive: Boolean get() = status == BookingStatus.Pending || status == BookingStatus.Confirmed

    /** Who it's with, as the Reassign sheet names people; null until a name is known. */
    val assignedOption: MemberOption?
        get() = assignedUserId?.let { id -> assignedName?.let { MemberOption(id, initialsOf(it), it) } }

    /** Whether anything is in the "More actions" menu. */
    val hasMenu: Boolean get() = canDecline || canReschedule || canReassign || canCancel || canMarkNoShow || hasSeats
}

data class BookingRsvpUiState(val busy: Boolean = false, val error: String? = null)

/** E2 lifecycle state. */
sealed interface BookingDetailUiState {
    data object Loading : BookingDetailUiState

    data class Loaded(val data: BookingDetailData) : BookingDetailUiState

    data class Error(val message: String) : BookingDetailUiState
}

/** Local E3 Approve/Decline sheet state (driven by [BookingDetailViewModel]). */
data class ApproveDeclineSheetState(
    val pillar: SchedulingPillar,
    val requesterName: String,
    val requesterInitials: String,
    val requesterSub: String,
    val slotLabel: String,
    val intakeCount: Int,
    /** True when this booking's slot overlaps a confirmed booking.
     *  Drives the amber ConflictBanner inside the sheet (design Frame 3 / FrameConflict).
     *  Stays false until the booking payload exposes an overlap flag. */
    val hasConflict: Boolean = false,
    val declineExpanded: Boolean = false,
    val selectedReason: String? = null,
    val note: String = "",
    val submitting: Boolean = false,
    val approving: Boolean = false,
    val errorMessage: String? = null,
)

/** The fixed decline reasons the E3 sheet offers (last is free-text "Other"). */
val DECLINE_REASONS: List<String> =
    listOf("Time doesn't work", "Fully booked", "Not a fit", "Other")

private val FIRST_NUMBER = Regex("""\+?\(?\d[\d\s().-]*""")

/**
 * The number a tap dials: the first one written, without an extension or other words after it (the web's `dialable`).
 * The field takes any 40 characters, so only its digits and a plus in front reach the dialer; null when it holds no number.
 */
internal fun dialable(phone: String): String? = FIRST_NUMBER.find(phone)?.value?.filter { it.isDigit() || it == '+' }

/** Map a `location_mode` to its icon + labels. */
fun locationInfoFor(mode: String?): LocationInfo? =
    when (mode) {
        "video" -> LocationInfo(PantopusIcon.Video, "Video call", "Link sent on confirm")
        "phone" -> LocationInfo(PantopusIcon.Phone, "Phone call", "We'll share the number")
        "in_person" -> LocationInfo(PantopusIcon.MapPin, "In person", "Location shared on confirm")
        "custom" -> LocationInfo(PantopusIcon.MapPin, "Custom location", "Details on confirm")
        "ask" ->
            LocationInfo(
                PantopusIcon.MessageCircle,
                "Decide together",
                "You'll agree on a place",
            )
        else -> null
    }

/** What it holds of the business's rooms and equipment: for the business's team, never the customer's own booking. */
private fun BookingDetailResponse.reservedFor(pillar: SchedulingPillar): LocationInfo? =
    reservedText
        ?.takeIf { it.isNotBlank() && participant == null && pillar == SchedulingPillar.Business }
        ?.let { LocationInfo(PantopusIcon.DoorOpen, it, "Held for this visit") }

/** Build the mapped detail data from the host detail response + resolved owner. */
fun BookingDetailResponse.toDetailData(owner: SchedulingOwner): BookingDetailData {
    val status = BookingStatus.fromRaw(booking.status)
    val pillar = owner.toPillar()
    val isActive = status == BookingStatus.Pending || status == BookingStatus.Confirmed
    val name = booking.inviteeName?.takeIf { it.isNotBlank() } ?: "Guest"
    val sub = booking.inviteeEmail?.takeIf { it.isNotBlank() } ?: "Invitee"
    val ended = eventEnded(booking.endAt)
    val answers =
        booking.intakeAnswers
            ?.entries
            ?.mapNotNull { (k, v) ->
                v?.toString()?.takeIf { it.isNotBlank() }?.let {
                    IntakeAnswer(
                        k,
                        it,
                    )
                }
            }
            .orEmpty()
    return BookingDetailData(
        id = booking.id,
        owner = owner,
        pillar = pillar,
        ownerLabel = ownerLabelFor(pillar),
        status = status,
        pillStatus = status.toPillStatus(),
        eventName = listOfNotNull(serviceName, eventType?.name).firstOrNull { it.isNotBlank() } ?: "Booking",
        whenRange = rangeLabel(booking.startAt, booking.endAt),
        startUtc = booking.startAt,
        endUtc = booking.endAt,
        requesterName = name,
        requesterFirstName = name.split(" ").firstOrNull()?.takeIf { it.isNotBlank() } ?: name,
        requesterInitials = initialsOf(name),
        requesterSub = sub,
        requesterPhone = booking.inviteePhone?.trim()?.takeIf { it.isNotEmpty() },
        requesterDial = booking.inviteePhone?.let(::dialable),
        location = placeFor(pillar),
        reserved = reservedFor(pillar),
        requesterUserId = booking.inviteeUserId?.takeIf { it.isNotBlank() },
        intakeAnswers = answers,
        assignedUserId = booking.hostUserId?.takeIf { pillar == SchedulingPillar.Business },
        assignedName = assignedMember?.takeIf { it.id == booking.hostUserId }?.name?.takeIf { it.isNotBlank() },
        reassignTo = reassignCandidates?.filter { it.id.isNotBlank() }?.map { it.toMemberOption() },
        timeline = timelineFor(booking, status, ended, waitsForPayment()),
        cancelledNote =
            booking.cancelReason?.takeIf {
                status == BookingStatus.Cancelled || status == BookingStatus.Declined
            },
        cancelledByRequester = booking.cancelledBy != null && booking.cancelledBy == booking.inviteeUserId,
        rescheduled = !booking.previousStartAt.isNullOrBlank(),
        eventEnded = ended,
        // The booking payload carries no overlap flag yet, so the conflict banner
        // (design frame 6) stays wired-but-hidden until the backend surfaces it.
        hasConflict = false,
        hasPayment = !booking.paymentId.isNullOrBlank(),
        creditRedeemed = !booking.packageCreditId.isNullOrBlank(),
        currency = null,
        canApprove = status == BookingStatus.Pending && allows { approve },
        canDecline = status == BookingStatus.Pending && allows { decline },
        canReschedule = isActive && allows { reschedule },
        canReassign = isActive && pillar != SchedulingPillar.Personal && allows { reassign },
        // A request is declined; one that only waits to be paid for is cancelled.
        canCancel = (status == BookingStatus.Confirmed && allows { cancel }) || waitsForPayment(),
        canMarkNoShow = participant == null && actions?.noShow == true,
        canMarkDone = mayMarkDone(),
        hasSeats = hasSeats(),
        classId = booking.eventTypeId.takeIf { hasSeats() },
        participant = participant,
        moneyText = moneyText(),
        cancelText = cancelText?.takeIf { it.isNotBlank() },
        collectText = collectText(),
        collectAsk = collectAsk(),
        refund = refundShown(),
        cancelChoices = cancelChoices(),
        payLink = payLinkPrefill(),
        reviewed = booking.reviewed(),
    )
}

/** What came of a cancelled business booking's payment, as the business reads it; Try again while it's still owed. */
data class RefundShown(
    val text: String,
    val canRetry: Boolean,
    val supportUrl: String?,
)

/** A quote's visit's choices, each with something to call it by. */
private fun BookingDetailResponse.cancelChoices(): List<CancelChoiceDto> =
    quoteVisit?.cancelChoices.orEmpty().filter { it.key.isNotBlank() && !it.label.isNullOrBlank() }

private fun BookingDetailResponse.refundShown(): RefundShown? {
    val money = cancellationPayment ?: return null
    val text = money.businessMessage?.takeIf { it.isNotBlank() } ?: return null
    return RefundShown(text = text, canRetry = money.canRetry == true, supportUrl = money.supportUrl?.takeIf { it.isNotBlank() })
}

private fun BookingDetailResponse.mayMarkDone(): Boolean = participant == null && actions?.complete == true

/** Whether this person may do it: as the server says for a business's booking, and anyone who runs it for the others. */
private fun BookingDetailResponse.allows(action: BookingActionsDto.() -> Boolean?): Boolean =
    participant == null && (actions == null || actions.action() == true)

/** Its service has several seats, so it has a roster and a waitlist; the guest's own view of it shows neither. */
private fun BookingDetailResponse.hasSeats(): Boolean = participant == null && (eventType?.seatCap ?: 1) > 1

/** Nobody has to say yes to it yet: its customer hasn't paid. Such a one can be cancelled, where a request is declined. */
private fun BookingDetailResponse.waitsForPayment(): Boolean =
    participant == null && BookingStatus.fromRaw(booking.status) == BookingStatus.Pending && actions?.cancel == true

/** A business's booking says where it is or, for a call, what it is; never a place made up from its kind. */
private fun BookingDetailResponse.placeFor(pillar: SchedulingPillar): LocationInfo? {
    val where = (whereText ?: booking.whereText)?.takeIf { it.isNotBlank() }
    val mode = eventType?.locationMode
    return when {
        where != null -> LocationInfo(PantopusIcon.MapPin, where, null)
        pillar == SchedulingPillar.Business && mode !in setOf("phone", "video", "custom") -> null
        else -> locationInfoFor(mode)
    }
}

private fun BookingDetailResponse.moneyText(): String? = (money ?: booking.money)?.text?.takeIf { it.isNotBlank() }

private fun BookingDetailResponse.payLinkPrefill(): BookingPayLink? {
    val link = payLink?.takeIf { actions?.payLink == true } ?: return null
    val amount = link.amountCents?.takeIf { it > 0 } ?: return null
    return BookingPayLink(
        bookingId = link.bookingId ?: booking.id,
        label = link.label.orEmpty(),
        amountCents = amount,
        guestName = booking.inviteeName,
        guestEmail = booking.inviteeEmail,
        atShop = link.atShop,
    )
}

/** "Collect $160.00?", as the web asks it: only the sum they say yes to is billed. */
data class CollectAsk(
    val title: String,
    val text: String,
    val cents: Int?,
    /** It changed after they said yes, and they are asked again. */
    val changed: Boolean = false,
) {
    /** The same question with what is left [now]. */
    fun again(now: BookingMoneyDto): CollectAsk =
        CollectAsk(
            title = "${collectWords(now)}?",
            text = if (changed) text else "What’s left to pay just changed. Nothing was sent yet. $text",
            cents = now.balanceCents,
            changed = true,
        )
}

private fun BookingDetailResponse.collectAsk(): CollectAsk? =
    collectText()?.let { asksToCollect(it, money ?: booking.money, booking.inviteeName) }

private fun asksToCollect(
    words: String,
    money: BookingMoneyDto?,
    inviteeName: String?,
): CollectAsk {
    val who = inviteeName?.trim()?.takeIf { it.isNotEmpty() } ?: "The customer"
    return CollectAsk("$words?", "$who gets a bill to pay by card.", money?.balanceCents)
}

private fun collectWords(money: BookingMoneyDto?): String =
    money?.balanceText?.takeIf { it.isNotBlank() }?.let { "Collect $it" } ?: "Collect the balance"

/** Someone the server named, as the Reassign sheet shows people. */
internal fun BookingTeamPersonDto.toMemberOption(): MemberOption {
    val shown = name?.takeIf { it.isNotBlank() } ?: return MemberOption(id, "·", "Member")
    return MemberOption(id, initialsOf(shown), shown)
}

private fun BookingDetailResponse.collectText(): String? {
    if (actions?.collectBalance != true) return null
    return collectWords(money ?: booking.money)
}

/**
 * Derive the status-timeline nodes (design frames 1/3/5) from created/updated
 * stamps + the lifecycle status, mirroring iOS `timelineSteps`.
 */
private fun timelineFor(
    booking: BookingDto,
    status: BookingStatus,
    ended: Boolean,
    waitsForPayment: Boolean,
): List<TimelineStep> {
    val steps = mutableListOf(TimelineStep("Requested", shortStamp(booking.createdAt), done = true))
    val updatedAt = booking.updatedAt
    val startAt = booking.startAt
    when (status) {
        BookingStatus.Pending ->
            steps += TimelineStep(if (waitsForPayment) "Waiting for payment" else "Awaiting approval", null, done = false)
        BookingStatus.Confirmed, BookingStatus.Completed -> {
            steps += TimelineStep("Confirmed", shortStamp(updatedAt), done = true)
            steps +=
                TimelineStep(
                    if (ended) "Met" else "Meeting",
                    shortStamp(startAt),
                    done = ended,
                )
        }
        BookingStatus.NoShow -> {
            steps += TimelineStep("Confirmed", null, done = true)
            steps += TimelineStep("No-show", shortStamp(updatedAt), done = true)
        }
        BookingStatus.Cancelled ->
            steps += TimelineStep("Cancelled", shortStamp(updatedAt), done = true)
        BookingStatus.Declined ->
            steps += TimelineStep("Declined", shortStamp(updatedAt), done = true)
    }
    return steps
}

private fun ownerLabelFor(pillar: SchedulingPillar): String =
    when (pillar) {
        SchedulingPillar.Personal -> "Personal"
        SchedulingPillar.Home -> "Home"
        SchedulingPillar.Business -> "Business"
    }
