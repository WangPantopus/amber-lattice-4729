@file:Suppress("PackageNaming", "TooManyFunctions", "MagicNumber")

package app.pantopus.android.ui.screens.scheduling.invitee.confirm

import app.pantopus.android.data.api.models.mailoffers.OfferPreviewDto
import app.pantopus.android.data.api.models.scheduling.PackageCreditDto
import app.pantopus.android.data.api.models.scheduling.PublicCreateBookingRequest
import app.pantopus.android.data.api.models.scheduling.PublicEventTypeView
import app.pantopus.android.data.api.models.scheduling.PublicPageView
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

/**
 * Pure helpers behind A6 — D1 intake validation, D2 price/checkout math, and
 * the shared summary-card formatting. Ported 1:1 from the web W6 `confirmUtils`
 * so the two platforms stay in lockstep; kept free of Compose / network so it
 * is exercised on the plain JVM (see `ConfirmUtilsTest`).
 *
 * NOTE ON QUESTIONS: the live public read (`GET /public/book/:slug` + `…/slots`)
 * does NOT expose an event type's intake questions today — [PublicEventTypeView]
 * has no `questions` field (only the host-authed `GET /event-types/:id` returns
 * them). D1 therefore renders questions DEFENSIVELY: if a future public payload
 * adds them they render dynamically; until then the form is the base
 * name / email / phone (+ optional guests). The `answers` object is still sent
 * on create — the backend accepts arbitrary keys.
 */
object ConfirmUtils {
    private val EMAIL_RE = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")

    fun isValidEmail(value: String): Boolean = EMAIL_RE.matches(value.trim())

    private fun answerIsEmpty(value: AnswerValue?): Boolean =
        when (value) {
            null -> true
            is AnswerValue.Text -> value.value.isBlank()
            is AnswerValue.Choices -> value.value.isEmpty()
            is AnswerValue.Flag -> !value.value // an unchecked required checkbox counts as empty
        }

    /** Stable key for a question's answer + error map. */
    fun questionKey(
        question: IntakeQuestion,
        index: Int,
    ): String = question.id?.takeIf { it.isNotBlank() } ?: "q$index"

    /**
     * Validate the intake form. Returns a `{ field -> message }` map; empty = valid.
     * Field keys: `firstName` · `email` · `<questionKey>` · `guest<i>`.
     */
    fun validateIntake(
        values: IntakeValues,
        questions: List<IntakeQuestion> = emptyList(),
        addressNeeded: Boolean = false,
    ): Map<String, String> {
        val errors = linkedMapOf<String, String>()
        if (addressNeeded && values.address.trim().length < MIN_ADDRESS) errors["address"] = "Enter the address they should come to"

        // One name is enough: not everyone has two.
        if (values.firstName.isBlank()) errors["firstName"] = "Enter your first name"

        val email = values.email.trim()
        when {
            email.isEmpty() -> errors["email"] = "Enter your email address"
            !isValidEmail(email) -> errors["email"] = "Enter a valid email address"
        }

        phoneError(values.phone)?.let { errors["phone"] = it }

        questions.forEachIndexed { index, question ->
            val key = questionKey(question, index)
            val answer = values.answers[key]
            if (question.required && answerIsEmpty(answer)) {
                errors[key] = "This question is required"
            }
            if (question.fieldType == IntakeFieldType.Phone && !answerIsEmpty(answer)) {
                val digits = (answer as? AnswerValue.Text)?.value?.filter { it.isDigit() }.orEmpty()
                if (digits.length < MIN_PHONE_DIGITS) errors[key] = "Enter a valid phone number"
            }
        }

        values.guests.forEachIndexed { index, guest ->
            val trimmed = guest.trim()
            if (trimmed.isNotEmpty() && !isValidEmail(trimmed)) {
                errors["guest$index"] = "Enter a valid email address"
            }
        }

        return errors
    }

    /** A phone number is theirs to leave out; one that is typed has to be one, as on the web. */
    private fun phoneError(phone: String): String? =
        "Enter a valid phone number".takeIf { phone.isNotBlank() && phone.count(Char::isDigit) < MIN_PHONE_DIGITS }

    fun isIntakeValid(
        values: IntakeValues,
        questions: List<IntakeQuestion> = emptyList(),
    ): Boolean = validateIntake(values, questions).isEmpty()

    /** Build the POST body for `publicCreateBooking` from the intake form. */
    fun buildBookingRequest(
        values: IntakeValues,
        startAtUtc: String,
        durationMin: Int? = null,
        timezone: String? = null,
        questions: List<IntakeQuestion> = emptyList(),
        addressNeeded: Boolean = false,
        requestedHostId: String? = null,
    ): PublicCreateBookingRequest {
        val name = "${values.firstName.trim()} ${values.lastName.trim()}".trim()
        val answers = linkedMapOf<String, Any?>()

        questions.forEachIndexed { index, question ->
            val answer = values.answers[questionKey(question, index)]
            if (!answerIsEmpty(answer)) {
                val label = question.label.takeIf { it.isNotBlank() } ?: questionKey(question, index)
                answers[label] =
                    when (answer) {
                        is AnswerValue.Text -> answer.value
                        is AnswerValue.Choices -> answer.value
                        is AnswerValue.Flag -> answer.value
                        null -> null
                    }
            }
        }

        val guests = values.guests.map { it.trim() }.filter { it.isNotEmpty() }
        if (guests.isNotEmpty()) answers["guest_emails"] = guests

        val phone = values.phone.trim()
        return PublicCreateBookingRequest(
            address = values.address.trim().takeIf { addressNeeded && it.isNotEmpty() },
            startAt = startAtUtc,
            name = name,
            email = values.email.trim(),
            durationMin = durationMin,
            phone = phone.ifEmpty { null },
            timezone = timezone?.ifBlank { null },
            answers = answers.ifEmpty { null },
            requestedHostId = requestedHostId,
        )
    }

    // ─── Money / pricing (D2) ───────────────────────────────────────────────

    /**
     * [eventType] at its price less a mail coupon, as the server books it: a deposit stays one while both parts can be
     * put on a card, else the whole price is paid now. Without a coupon it is as it was.
     */
    fun lessCoupon(
        eventType: PublicEventTypeView,
        coupon: OfferPreviewDto?,
    ): PublicEventTypeView {
        if (coupon == null) return eventType
        val net = coupon.netCents
        // The server says what this booking charges and gives back with the coupon on it.
        coupon.booking?.let { told ->
            return eventType.copy(
                priceCents = net,
                priceText = coupon.netText.ifBlank { formatCents(net, eventType.currency) },
                payNowCents = told.payNowCents,
                payNowText = told.payNowText,
                balanceText = told.balanceText,
                refundText = told.refundText,
            )
        }
        val deposit = eventType.depositCents ?: 0
        val staysDeposit = deposit >= MIN_CARD_CENTS && net - deposit >= MIN_CARD_CENTS
        val netText = coupon.netText.ifBlank { formatCents(net, eventType.currency) }
        return eventType.copy(
            priceCents = net,
            priceText = netText,
            payNowCents = if (staysDeposit) deposit else net,
            payNowText = if (staysDeposit) formatCents(deposit, eventType.currency) else netText,
            balanceText = if (staysDeposit) formatCents(net - deposit, eventType.currency) else null,
            // Not said by the server: the service's own line is for its full price.
            refundText = null,
        )
    }

    /** The package that can pay for [eventType]: one for this very service first, then the one bought first. */
    fun usableCredit(
        credits: List<PackageCreditDto>,
        eventType: PublicEventTypeView,
        page: PublicPageView?,
        now: Instant = Instant.now(),
    ): PackageCreditDto? =
        credits
            .filter { credit ->
                val pkg = credit.bookingPackage
                val fits =
                    if (pkg?.eventTypeId != null) {
                        pkg.eventTypeId == eventType.id
                    } else {
                        pkg?.ownerId != null && pkg.ownerId == page?.ownerId
                    }
                val ended = credit.expiresAt?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }
                fits && credit.usable != false && (credit.remaining ?: 0) > 0 && (ended == null || ended.isAfter(now))
            }.sortedWith(compareBy({ it.bookingPackage?.eventTypeId == null }, { it.purchasedAt.orEmpty() }))
            .firstOrNull()

    /** Primary CTA label for the review step: what the server says is paid when booking, or nothing (Wave C). */
    fun reviewCtaLabel(
        payNowText: String?,
        paidEnabled: Boolean,
    ): String = if (paidEnabled && !payNowText.isNullOrBlank()) "Pay $payNowText & book" else "Confirm booking"

    /**
     * Exact currency string for a line item / total ("$40.00", "$0.00").
     * Unlike `MoneyAndFlag.formatPrice` (which collapses 0 to "Free"), this
     * always renders the amount — the review breakdown needs the literal value.
     */
    fun formatCents(
        cents: Int,
        currency: String? = DEFAULT_CURRENCY,
    ): String {
        val code = currency?.takeIf { it.isNotBlank() }?.uppercase() ?: DEFAULT_CURRENCY
        val amount = cents / CENTS_PER_UNIT
        return runCatching {
            java.text.NumberFormat.getCurrencyInstance(Locale.US).apply {
                this.currency = java.util.Currency.getInstance(code)
            }.format(amount)
        }.getOrElse { "%.2f %s".format(amount, code) }
    }

    // ─── Time + timezone formatting ──────────────────────────────────────────

    private fun safeInstant(iso: String?): Instant? {
        if (iso.isNullOrBlank()) return null
        return runCatching { Instant.parse(iso) }
            .recoverCatching { OffsetDateTime.parse(iso).toInstant() }
            .getOrNull()
    }

    private fun zone(tz: String?): ZoneId = runCatching { ZoneId.of(tz ?: "UTC") }.getOrDefault(ZoneId.of("UTC"))

    /** "Wed, Jun 17 · 9:30–10:00 AM" rendered in [tz]; collapses a shared meridiem. */
    fun formatSlotRange(
        startUtc: String,
        endUtc: String?,
        tz: String,
    ): String {
        val start = safeInstant(startUtc) ?: return startUtc
        val z = zone(tz)
        val startZ = start.atZone(z)
        val datePart = startZ.format(DATE_FMT)
        val startTime = startZ.format(TIME_NO_MERIDIEM)
        val startMeridiem = startZ.format(MERIDIEM_ONLY)
        val end = safeInstant(endUtc) ?: return "$datePart · $startTime $startMeridiem".trim()
        val endZ = end.atZone(z)
        val endTime = endZ.format(TIME_NO_MERIDIEM)
        val endMeridiem = endZ.format(MERIDIEM_ONLY)
        val startLabel = if (startMeridiem == endMeridiem) startTime else "$startTime $startMeridiem"
        return "$datePart · $startLabel–$endTime $endMeridiem".trim()
    }

    /** Human timezone label for the chip, e.g. "Pacific Time (PDT)". */
    fun tzChipLabel(
        tz: String,
        atUtc: String? = null,
    ): String {
        val z = zone(tz)
        val instant = safeInstant(atUtc) ?: Instant.now()
        val zdt = instant.atZone(z)
        val long =
            runCatching { z.getDisplayName(TextStyle.FULL, Locale.US) }
                .getOrNull()
                ?.takeIf { it.isNotBlank() && it != tz }
                ?: tz.substringAfterLast('/').replace('_', ' ')
        val abbr = runCatching { zdt.format(ABBR_ONLY) }.getOrNull()?.takeIf { it.length <= ABBR_MAX && it.none { c -> c.isDigit() } }
        return if (abbr.isNullOrBlank()) long else "$long ($abbr)"
    }

    /** Plain-language location summary ("Video call", "In person", …). */
    fun locationLabel(
        mode: String?,
        detail: String?,
    ): LocationLabel =
        when (mode) {
            "video" -> LocationLabel("Pantopus video", "Join link is sent after you book.")
            "phone" -> LocationLabel("Phone call", detail?.trim()?.ifEmpty { null } ?: "We'll call the number you provide.")
            "in_person" ->
                LocationLabel(
                    detail?.trim()?.ifEmpty { null } ?: "In person",
                    if (detail?.isNotBlank() == true) null else "Address is sent after you book.",
                )
            "ask" -> LocationLabel("They'll ask you", "Location is arranged after booking.")
            "custom" -> LocationLabel(detail?.trim()?.ifEmpty { null } ?: "Details to follow", null)
            else -> LocationLabel("Details to follow", null)
        }

    /**
     * Where a booking is. A business's is the server's words (Wave C) or, for a call, what it was; with neither there is
     * no place to show, rather than one made up.
     */
    fun placeLabel(
        ownerType: String?,
        whereText: String?,
        mode: String?,
        detail: String?,
    ): LocationLabel? {
        val where = whereText?.trim().orEmpty()
        return when {
            where.isNotEmpty() -> LocationLabel(where, null)
            ownerType != OWNER_BUSINESS || mode in CALL_MODES -> locationLabel(mode, detail)
            else -> null
        }
    }

    /** "30 min" · "1 hr" · "1 hr 30 min". */
    fun durationLabel(min: Int?): String {
        if (min == null || min <= 0) return ""
        if (min < MINUTES_PER_HOUR) return "$min min"
        val hrs = min / MINUTES_PER_HOUR
        val rem = min % MINUTES_PER_HOUR
        return if (rem == 0) "$hrs hr" else "$hrs hr $rem min"
    }

    fun initials(value: String?): String {
        val parts = value.orEmpty().trim().split(Regex("\\s+")).filter { it.isNotBlank() }
        if (parts.isEmpty()) return "?"
        return parts.take(2).joinToString("") { it.first().uppercase() }
    }

    /** First word of a name ("Maria Kessler" → "Maria"); blank-safe. */
    fun firstName(value: String?): String =
        value.orEmpty().trim().split(Regex("\\s+")).firstOrNull()?.takeIf { it.isNotBlank() } ?: value.orEmpty().trim()

    /** True for booking statuses that have already concluded (read-only manage). */
    fun isPastBooking(
        status: String?,
        endUtc: String?,
    ): Boolean {
        if (status == "completed" || status == "no_show") return true
        if (status != "confirmed" && status != "rescheduled") return false
        val end = safeInstant(endUtc) ?: return false
        return end.isBefore(Instant.now())
    }

    /** Resolve the device IANA zone, falling back to UTC. */
    fun deviceTimezone(): String = runCatching { ZonedDateTime.now().zone.id }.getOrDefault("UTC")

    /**
     * The receipt's monospace transaction line ("TXN_4F9C20A1 · Jun 13, 2026 ·
     * 9:41 AM"). The booking id is the real transaction reference; [paidAtUtc]
     * (or now, for the represented checkout) supplies the timestamp.
     */
    fun receiptTxnLine(
        bookingId: String,
        paidAtUtc: String? = null,
        tz: String = deviceTimezone(),
    ): String {
        val ref =
            bookingId.filter { it.isLetterOrDigit() }.takeLast(TXN_REF_LEN).uppercase().ifBlank { "RECEIPT" }
        val at = (safeInstant(paidAtUtc) ?: Instant.now()).atZone(zone(tz))
        val date = at.format(TXN_DATE_FMT)
        val time = at.format(TXN_TIME_FMT)
        return "TXN_$ref · $date · $time"
    }

    private const val MIN_PHONE_DIGITS = 7
    private const val MINUTES_PER_HOUR = 60
    private const val ABBR_MAX = 5
    private const val TXN_REF_LEN = 8
    private const val DEFAULT_CURRENCY = "USD"
    private const val CENTS_PER_UNIT = 100.0
    private val DATE_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.US)
    private val TIME_NO_MERIDIEM: DateTimeFormatter = DateTimeFormatter.ofPattern("h:mm", Locale.US)
    private val MERIDIEM_ONLY: DateTimeFormatter = DateTimeFormatter.ofPattern("a", Locale.US)
    private val ABBR_ONLY: DateTimeFormatter = DateTimeFormatter.ofPattern("zzz", Locale.US)
    private const val MIN_ADDRESS = 5
    const val MAX_ADDRESS = 300
    const val OWNER_BUSINESS = "business"
    private val CALL_MODES = setOf("phone", "video", "custom")

    /** The least a card is charged, as the server splits a price into a deposit and what is left. */
    private const val MIN_CARD_CENTS = 50
    private val TXN_DATE_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.US)
    private val TXN_TIME_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
}

/**
 * What booking it takes, in cents; 0 for nothing. A business's is the server's `pay_now_cents`. A person's or a home's
 * priced event type has no such field and is charged its whole price when it is booked.
 */
val PublicEventTypeView.chargedNowCents: Int get() = payNowCents ?: priceCents ?: 0

/** That amount in words: the server's own for a business, and a person's price written out; null when nothing is taken. */
val PublicEventTypeView.chargedNowText: String?
    get() =
        payNowText?.takeIf { it.isNotBlank() }
            ?: priceCents?.takeIf { payNowCents == null && it > 0 }?.let { ConfirmUtils.formatCents(it, currency) }

/**
 * Whose it is, where no page says (a one-off link): the server says where only a business's service is done, so one that
 * says so, either way, is a business's.
 */
val PublicEventTypeView.ownerTypeShown: String? get() = ConfirmUtils.OWNER_BUSINESS.takeIf { addressNeeded != null }

/** Plain-language location summary for the booking. */
data class LocationLabel(
    val label: String,
    val sub: String?,
)
