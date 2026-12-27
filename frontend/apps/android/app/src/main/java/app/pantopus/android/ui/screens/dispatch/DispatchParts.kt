package app.pantopus.android.ui.screens.dispatch

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.data.api.models.dispatch.DispatchAccessDto
import app.pantopus.android.data.api.models.dispatch.DispatchAddressDto
import app.pantopus.android.data.api.models.dispatch.DispatchDto
import app.pantopus.android.data.api.models.dispatch.DispatchQuoteDto
import app.pantopus.android.data.api.models.dispatch.DispatchWindowDto
import app.pantopus.android.data.api.models.dispatch.ScopePacketDto
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.StatusChip
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.screens.place.components.placeSurface
import app.pantopus.android.ui.screens.place.detail.TodayHairline
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale

// The pieces of one "What do you need?" request's page (Track A 2A): what every role reads of the job, the requester's
// quotes side by side, the booked job, and the business's job. Every sentence and amount is the server's.

/** A quote card's width in the side-by-side row on a phone; wider windows split the row evenly. */
private val QUOTE_CARD_WIDTH = 248.dp

/** From this width the quotes sit side by side without scrolling. */
private val SIDE_BY_SIDE_MIN = 600.dp

/** The job: what it is, where (the area only for a business that hasn't got it), the words, the facts, the photos. */
@Composable
internal fun DispatchJobHeader(dispatch: DispatchDto) {
    val scope = dispatch.scope
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("dispatch.header")) {
        Text(
            scope?.categoryLabel?.takeIf { it.isNotBlank() } ?: "Your request",
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        dispatch.statusText?.takeIf { it.isNotBlank() }?.let {
            StatusChip(it, statusVariant(dispatch.status), modifier = Modifier.testTag("dispatch.status"))
        }
        (dispatch.confirmNote ?: dispatch.supportNote ?: dispatch.moneyNote)?.takeIf { it.isNotBlank() }?.let {
            Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appText, modifier = Modifier.testTag("dispatch.note"))
        }
        val where = listOfNotNull(dispatch.areaLabel?.takeIf { it.isNotBlank() }, dispatch.distanceText?.takeIf { it.isNotBlank() })
        if (where.isNotEmpty()) IconLine(PantopusIcon.MapPin, where.joinToString(" · "))
        if (dispatch.licenseRequired == true) IconLine(PantopusIcon.ShieldCheck, "Licensed pros only")
        ScopeFacts(scope)
    }
}

/** The words, the home's facts (never an address), the wanted time and the photos. */
@Composable
private fun ScopeFacts(scope: ScopePacketDto?) {
    scope ?: return
    scope.summary?.takeIf { it.isNotBlank() }?.let {
        Text(it, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText, modifier = Modifier.testTag("dispatch.summary"))
    }
    urgencyWords(scope.urgency)?.let { IconLine(PantopusIcon.Clock, it) }
    windowText(scope.preferredWindow)?.let { IconLine(PantopusIcon.CalendarDays, it) }
    val facts = scope.homeFacts
    val homeLine =
        listOfNotNull(
            facts?.homeType?.takeIf { it.isNotBlank() }?.replaceFirstChar { it.uppercase() },
            facts?.yearBuilt?.let { "Built $it" } ?: facts?.builtDecade?.takeIf { it.isNotBlank() }?.let { "Built in the $it" },
            facts?.stories?.let { if (it == 1) "1 story" else "$it stories" },
            facts?.sqft?.let { "${"%,d".format(Locale.US, it)} sq ft" }
                ?: facts?.sqftAbout?.let { "about ${"%,d".format(Locale.US, it)} sq ft" },
        )
    if (homeLine.isNotEmpty()) IconLine(PantopusIcon.Home, homeLine.joinToString(" · "))
    DispatchServerPhotos(scope.photos.orEmpty(), modifier = Modifier.padding(top = Spacing.s1))
}

/**
 * A window in words: its times on this phone's clock ("Sat Dec 26, 9:00 AM to 11:00 AM"), else the server's label.
 * Times first: a label the server writes is only a day (addendum 2B.11).
 */
internal fun windowText(window: DispatchWindowDto?): String? {
    window ?: return null
    val start = zoned(window.startAt) ?: return window.label?.takeIf { it.isNotBlank() }
    val end = zoned(window.endAt)
    val day = DateTimeFormatter.ofPattern("EEE MMM d", Locale.US)
    val time = DateTimeFormatter.ofPattern("h:mm a", Locale.US)
    val from = "${day.format(start)}, ${time.format(start)}"
    return when {
        end == null -> from
        end.toLocalDate() == start.toLocalDate() -> "$from to ${time.format(end)}"
        else -> "$from to ${day.format(end)}, ${time.format(end)}"
    }
}

/** One moment on this phone's clock ("Thu Dec 24, 3:00 PM"). */
internal fun momentText(iso: String?): String? = zoned(iso)?.let { DateTimeFormatter.ofPattern("EEE MMM d, h:mm a", Locale.US).format(it) }

private fun zoned(iso: String?): ZonedDateTime? {
    if (iso.isNullOrBlank()) return null
    val instant = runCatching { Instant.parse(iso) }.getOrNull() ?: runCatching { OffsetDateTime.parse(iso).toInstant() }.getOrNull()
    return instant?.atZone(ZoneId.systemDefault())
}

@Composable
internal fun IconLine(
    icon: PantopusIcon,
    text: String,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        PantopusIconImage(icon, null, size = 15.dp, tint = PantopusColors.appTextSecondary)
        Text(text, fontSize = 14.sp, color = PantopusColors.appTextSecondary)
    }
}

private fun urgencyWords(urgency: String?): String? =
    when (urgency) {
        "emergency" -> "As soon as possible"
        "soon" -> "Soon"
        "flexible" -> "Flexible timing"
        else -> null
    }

internal fun statusVariant(status: String?): StatusChipVariant =
    when (status) {
        "scheduled", "in_motion", "confirmed", "recorded" -> StatusChipVariant.Success
        "offers_ready", "reported_done", "changed" -> StatusChipVariant.Warning
        "needs_attention" -> StatusChipVariant.ErrorVariant
        "routing" -> StatusChipVariant.Info
        else -> StatusChipVariant.Neutral
    }

@Composable
internal fun SectionHeading(text: String) {
    Text(
        text,
        fontSize = 17.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.padding(top = Spacing.s2).semantics { heading() },
    )
}

// ─── The requester ────────────────────────────────────────────────

/**
 * The quotes that arrived, side by side (spec §4 2A step 6): up to three, each with its price, deposit, time and notes,
 * and Approve when the server allows it. Only what arrived is shown: never how many were asked or who passed.
 */
@Composable
internal fun QuoteComparison(
    quotes: List<DispatchQuoteDto>,
    canApprove: Boolean,
    onApprove: (DispatchQuoteDto) -> Unit,
    onMessage: (DispatchQuoteDto) -> Unit,
) {
    val shown = quotes.filter { !it.inviteId.isNullOrBlank() && !it.totalText.isNullOrBlank() }
    if (shown.isEmpty()) return
    SectionHeading(if (shown.size == 1) "Your quote" else "Compare your quotes")
    BoxWithConstraints(modifier = Modifier.fillMaxWidth().testTag("dispatch.quotes")) {
        val even = maxWidth >= SIDE_BY_SIDE_MIN
        Row(
            modifier = (if (even) Modifier.fillMaxWidth() else Modifier.horizontalScroll(rememberScrollState())).height(IntrinsicSize.Max),
            horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            shown.forEach { quote ->
                QuoteCard(
                    quote = quote,
                    canApprove = canApprove,
                    onApprove = { onApprove(quote) },
                    onMessage = { onMessage(quote) }.takeIf { !quote.roomId.isNullOrBlank() },
                    modifier = (if (even) Modifier.weight(1f) else Modifier.width(QUOTE_CARD_WIDTH)).fillMaxHeight(),
                )
            }
        }
    }
}

@Composable
private fun QuoteCard(
    quote: DispatchQuoteDto,
    canApprove: Boolean,
    onApprove: () -> Unit,
    onMessage: (() -> Unit)?,
    modifier: Modifier,
) {
    Column(
        modifier = modifier.placeSurface().padding(14.dp).testTag("dispatch.quote"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            quote.business?.name.orEmpty(),
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        businessFacts(quote.rating, quote.reviewCount, quote.licenseVerified)?.let {
            Text(it, fontSize = 12.5.sp, color = PantopusColors.appTextSecondary)
        }
        Text(quote.totalText.orEmpty(), fontSize = 24.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        quote.depositText?.takeIf { it.isNotBlank() && (quote.depositCents ?: 0) > 0 }?.let {
            Text("$it deposit to book", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        }
        windowText(quote.proposedWindow)?.let { IconLine(PantopusIcon.CalendarDays, it) }
        quote.scopeNotes?.takeIf { it.isNotBlank() }?.let {
            Text(it, fontSize = 13.sp, lineHeight = 18.sp, color = PantopusColors.appText, maxLines = 4, overflow = TextOverflow.Ellipsis)
        }
        Column(
            modifier = Modifier.weight(1f, fill = false).padding(top = Spacing.s2),
            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
        ) {
            if (canApprove && quote.state != "accepted") {
                PrimaryButton(
                    title = "Choose this quote",
                    onClick = onApprove,
                    modifier = Modifier.fillMaxWidth().testTag("dispatch.quote.approve"),
                )
            }
            onMessage?.let {
                GhostButton(title = "Message", onClick = it, modifier = Modifier.fillMaxWidth().testTag("dispatch.quote.message"))
            }
        }
    }
}

/** "★ 4.8 (12) · Licensed". */
internal fun businessFacts(
    rating: Double?,
    reviews: Int?,
    licensed: Boolean?,
): String? =
    listOfNotNull(
        rating?.let { "★ " + String.format(Locale.US, "%.1f", it) + (reviews?.takeIf { n -> n > 0 }?.let { n -> " ($n)" } ?: "") },
        "Licensed".takeIf { licensed == true },
    ).joinToString(" · ").ifEmpty { null }

/** Before any quote: who they chose to ask, as sent (never with a status), and that quotes come here and to chat. */
@Composable
internal fun WaitingForQuotes(dispatch: DispatchDto) {
    val asked = dispatch.invitedBusinesses.orEmpty().mapNotNull { it.name?.takeIf { name -> name.isNotBlank() } }
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.waiting"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("Quotes will show here", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        if (asked.isNotEmpty()) Text("You asked ${namesList(asked)}.", fontSize = 13.sp, color = PantopusColors.appTextSecondary)
        Text(
            "Each quote also arrives in your messages. We'll let you know when one comes in.",
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
        )
    }
}

private fun namesList(names: List<String>): String =
    when (names.size) {
        1 -> names[0]
        2 -> "${names[0]} and ${names[1]}"
        else -> names.dropLast(1).joinToString(", ") + " and " + names.last()
    }

/** 2B: asking people privately; the requester never sees who, or how many were asked. */
@Composable
internal fun AskingPeople() {
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.askingPeople"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("Asking people near you", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        Text(
            "We ask them privately. You'll hear as soon as someone can help.",
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
        )
    }
}

/** An approval waiting on its deposit: the same quote, with the card to try again. */
@Composable
internal fun PendingDeposit(
    dispatch: DispatchDto,
    busy: Boolean,
    onPay: () -> Unit,
) {
    val pay = dispatch.pendingApproval?.pay ?: return
    val business = dispatch.fulfiller?.name?.takeIf { it.isNotBlank() } ?: "the business"
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.pendingDeposit"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text("You chose $business", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        Text(
            "Pay the ${pay.amountText ?: "deposit"} deposit to book it. Nothing is booked until it goes through.",
            fontSize = 13.sp,
            lineHeight = 18.sp,
            color = PantopusColors.appTextSecondary,
        )
        PrimaryButton(
            title = pay.amountText?.takeIf { it.isNotBlank() }?.let { "Pay $it deposit" } ?: "Pay the deposit",
            onClick = onPay,
            isLoading = busy,
            modifier = Modifier.fillMaxWidth().testTag("dispatch.pendingDeposit.pay"),
        )
    }
}

/** The booked job, for the requester: who, when, the price, their address and the access note's window. */
@Composable
internal fun BookedJob(
    dispatch: DispatchDto,
    onMessage: (() -> Unit)?,
    onEditAccess: (() -> Unit)?,
    onRemoveAccess: (() -> Unit)?,
) {
    val person = dispatch.fulfiller == null
    val business = (dispatch.fulfiller?.name ?: dispatch.fulfillerPerson?.name)?.takeIf { it.isNotBlank() } ?: return
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(horizontal = 14.dp).testTag("dispatch.booked"),
    ) {
        DetailRow(if (person) "Helping" else "Business", business)
        windowText(dispatch.scheduledWindow)?.let {
            TodayHairline()
            DetailRow("When", it)
        }
        dispatch.priceText?.takeIf { it.isNotBlank() }?.let {
            TodayHairline()
            DetailRow("Price", it)
        }
        dispatch.depositText?.takeIf { it.isNotBlank() && (dispatch.depositCents ?: 0) > 0 }?.let {
            TodayHairline()
            DetailRow("Deposit", it)
        }
        addressText(dispatch.address)?.let {
            TodayHairline()
            DetailRow("Address", it)
        }
    }
    AccessNoteCard(dispatch.access, business, onEditAccess, onRemoveAccess)
    onMessage?.let {
        GhostButton(title = "Message $business", onClick = it, modifier = Modifier.fillMaxWidth().testTag("dispatch.message"))
    }
}

/** The access note and its window: who sees it, from when until when; change or take it back. */
@Composable
private fun AccessNoteCard(
    access: DispatchAccessDto?,
    business: String,
    onEdit: (() -> Unit)?,
    onRemove: (() -> Unit)?,
) {
    // Nothing was said about getting in, and nothing can be added any more: no empty card.
    if (onEdit == null && accessKindWords(access?.kind) == null && access?.hasInstructions != true) return
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.access"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("Getting in", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        accessKindWords(access?.kind)?.let { Text(it, fontSize = 14.sp, color = PantopusColors.appText) }
        access?.instructions?.takeIf { it.isNotBlank() }?.let { Text(it, fontSize = 14.sp, color = PantopusColors.appText) }
        if (access?.hasInstructions == true) {
            Text(
                "$business sees your note only from a day before the visit until a day after. It's erased when the job is done.",
                fontSize = 12.5.sp,
                lineHeight = 17.sp,
                color = PantopusColors.appTextSecondary,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            onEdit?.let {
                GhostButton(
                    title = if (access?.hasInstructions == true) "Change note" else "Add a note",
                    onClick = it,
                    modifier = Modifier.weight(1f).testTag("dispatch.access.edit"),
                )
            }
            if (access?.hasInstructions == true) {
                onRemove?.let {
                    GhostButton(title = "Remove note", onClick = it, modifier = Modifier.weight(1f).testTag("dispatch.access.remove"))
                }
            }
        }
    }
}

internal fun accessKindWords(kind: String?): String? =
    when (kind) {
        "exterior_only" -> "Outside work only"
        "porch_pickup" -> "Porch pickup"
        "gate_code" -> "Gate code"
        "smart_lock_token" -> "Smart lock code"
        "person_present" -> "Someone will be home"
        else -> null
    }

internal fun addressText(address: DispatchAddressDto?): String? {
    address ?: return null
    val street = listOfNotNull(address.line1?.takeIf { it.isNotBlank() }, address.line2?.takeIf { it.isNotBlank() }).joinToString(", ")
    val city = listOfNotNull(address.city, address.state).filter { it.isNotBlank() }.joinToString(", ")
    return listOf(street, listOf(city, address.postalCode.orEmpty()).filter { it.isNotBlank() }.joinToString(" "))
        .filter { it.isNotBlank() }
        .joinToString("\n")
        .ifEmpty { null }
}

@Composable
internal fun DetailRow(
    label: String,
    value: String,
) {
    Row(modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        Text(label, fontSize = 14.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.width(88.dp))
        Text(value, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appText, modifier = Modifier.weight(1f))
    }
}

/** What the business sent when it marked the job done. */
@Composable
internal fun ProofCard(dispatch: DispatchDto) {
    val proof = dispatch.completionProof ?: return
    val notes = proof.notes?.takeIf { it.isNotBlank() }
    val photos = proof.media.orEmpty()
    if (notes == null && photos.isEmpty()) return
    Column(
        modifier = Modifier.fillMaxWidth().placeSurface().padding(14.dp).testTag("dispatch.proof"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text("What they did", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        notes?.let { Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appText) }
        DispatchServerPhotos(photos)
    }
}
