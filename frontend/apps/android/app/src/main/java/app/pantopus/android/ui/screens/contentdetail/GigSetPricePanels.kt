@file:Suppress("LongParameterList", "PackageNaming")
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.contentdetail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.gigs.GigBidDto
import app.pantopus.android.data.api.models.gigs.GigPriceStyle
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.bid.BidPurpose
import app.pantopus.android.ui.screens.deals.compare.ByPantopus
import app.pantopus.android.ui.screens.deals.compare.EndedReservationCard
import app.pantopus.android.ui.screens.deals.compare.ReservedForMe
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.gigs.gigMoney
import app.pantopus.android.ui.screens.gigs.inquiry.businessHasQuoted
import app.pantopus.android.ui.screens.gigs.pickByLabel
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.util.Locale
import kotlin.math.roundToInt

// MARK: - The poster's list

private val OFFERS_SHOWN = setOf("pending", "countered", "pending_payment", "accepted")

/** A business's quote on the task is an offer too, and it is compared further down the same page. */
@Composable
private fun NoOffersYet(needNow: Boolean) {
    QuietLine(
        when {
            needNow -> "The first person with a verified home who accepts gets it."
            businessHasQuoted() -> "No helper has offered yet. We'll tell you when someone does."
            else -> "Nobody has offered yet. We'll tell you when someone does."
        },
        "gigDetail.bids.empty",
    )
}

/**
 * The poster's list on a posted price: who said yes, who suggests another price, and one tap to pick or pass. It keeps
 * the server's order (verified homes first, then the posted price), and there is no counter-offer.
 */
@Composable
internal fun GigOfferPicksPanel(viewModel: GigDetailViewModel) {
    val offers by viewModel.bids.collectAsStateWithLifecycle()
    val rankings by viewModel.offerRankings.collectAsStateWithLifecycle()
    val readError by viewModel.bidsReadError.collectAsStateWithLifecycle()
    val refreshing by viewModel.bidsRefreshing.collectAsStateWithLifecycle()
    val inFlight by viewModel.bidActionInFlight.collectAsStateWithLifecycle()
    val checkout by viewModel.bidCheckout.state.collectAsStateWithLifecycle()
    var passing by remember { mutableStateOf<GigBidDto?>(null) }
    val shown = offers.filter { it.beingBooked == true || it.status?.lowercase(Locale.US) in OFFERS_SHOWN }
    // Pantopus is asking the bank for one of them: until it answers nobody else can be paid either.
    val isBooking = shown.any { it.beingBooked == true }
    val needNow = viewModel.gigSnapshot()?.priceStyle == GigPriceStyle.NEED_NOW

    PriceSection(title = if (shown.isEmpty()) "Offers" else "Offers (${shown.size})", testTag = "gigDetail.bids") {
        readError?.let { error ->
            Text(error, fontSize = 13.sp, color = MaterialTheme.colorScheme.error)
            TextButton(onClick = viewModel::retryOwnerBids, enabled = !refreshing) { Text(if (refreshing) "Retrying…" else "Retry") }
        }
        pickByLabel(firstToLapse(shown))?.let { time ->
            QuietLine("Pick by $time, or the first offer lapses.", "gigDetail.offers.pickBy")
        }
        if (shown.isEmpty() && readError == null) NoOffersYet(needNow)
        shown.forEach { offer ->
            OfferRow(
                offer = offer,
                ranking = rankings[offer.id],
                busy = inFlight != null || checkout.blocksNewBidActions || isBooking,
                onPick = { viewModel.acceptBidAsOwner(offer.id) },
                onPass = { passing = offer },
            )
        }
    }

    passing?.let { offer ->
        val name = offerName(offer)
        AlertDialog(
            onDismissRequest = { passing = null },
            title = { Text("Pass on $name's offer?") },
            text = {
                Text(
                    if (offer.isSuggestedPrice == true) {
                        "They're told, and can still do it for your price."
                    } else {
                        "They're told that you passed."
                    },
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        passing = null
                        viewModel.rejectBidAsOwner(offer.id, done = "You passed on $name's offer.")
                    },
                    modifier = Modifier.testTag("gigDetail.rejectConfirm"),
                ) { Text("Pass", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { passing = null }) { Text("Not now") } },
        )
    }
}

private fun firstToLapse(offers: List<GigBidDto>): String? =
    offers
        .filter { it.status?.lowercase(Locale.US) == "pending" && gigInstant(it.expiresAt) != null }
        .minByOrNull { checkNotNull(gigInstant(it.expiresAt)) }
        ?.expiresAt

private fun offerName(offer: GigBidDto): String = offer.bidderIdentity()?.resolvedDisplayName() ?: "Someone nearby"

private fun offerFacts(
    offer: GigBidDto,
    ranking: GigOfferRanking?,
): String? {
    val distance = offer.bidderDistanceMiles?.let { "${it.roundToInt()} mi away" }
    val facts = listOfNotNull(offer.offerHistory(ranking), distance)
    return facts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
}

@Composable
private fun OfferRow(
    offer: GigBidDto,
    ranking: GigOfferRanking?,
    busy: Boolean,
    onPick: () -> Unit,
    onPass: () -> Unit,
) {
    val tag = "gigDetail.bid_${offer.id}"
    val amount = gigMoney(offer.bidAmount ?: offer.amount ?: 0.0)
    PriceCard(testTag = tag) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            BidderAvatar(name = offerName(offer), avatarUrl = offer.bidderIdentity()?.resolvedAvatarUrl())
            Column(modifier = Modifier.weight(1f)) {
                Text(text = offerName(offer), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
                if (offer.bidderVerifiedHome == true) VerifiedHome()
                offerFacts(offer, ranking)?.let { facts ->
                    Text(
                        text = facts,
                        fontSize = 12.sp,
                        color = PantopusColors.appTextSecondary,
                        modifier = Modifier.testTag("$tag.helper"),
                    )
                }
            }
        }
        Text(
            text = if (offer.isSuggestedPrice == true) "Suggests $amount" else "Yes to $amount",
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            color = PantopusColors.appText,
            modifier = Modifier.testTag("$tag.price"),
        )
        DealBadge(offer.badge)
        offer.message?.takeIf { it.isNotBlank() }?.let { Text(text = it, fontSize = 13.sp, color = PantopusColors.appTextSecondary) }
        // The badge says that it is being booked, and there is nothing to tap.
        if (offer.beingBooked == true) return@PriceCard
        when (offer.status?.lowercase(Locale.US)) {
            "accepted" ->
                if (offer.badge == null) {
                    Text("Picked", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.success)
                }
            "pending_payment" ->
                BidActionButton(
                    label = "Finish payment",
                    prominent = true,
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().testTag("$tag.resume"),
                    onClick = onPick,
                )
            else ->
                Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    // Reserved by Pantopus: releasing is on Compare helpers.
                    if (!offer.isReserved) {
                        BidActionButton(
                            label = "Pass",
                            prominent = false,
                            enabled = !busy,
                            modifier = Modifier.weight(1f).testTag("$tag.reject"),
                            onClick = onPass,
                        )
                    }
                    BidActionButton(
                        label = "Pick",
                        prominent = true,
                        enabled = !busy,
                        modifier = Modifier.weight(1f).testTag("$tag.accept"),
                        onClick = onPick,
                    )
                }
        }
    }
}

@Composable
private fun VerifiedHome() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        PantopusIconImage(icon = PantopusIcon.ShieldCheck, contentDescription = null, size = 13.dp, tint = PantopusColors.primary600)
        Text(text = "Verified home", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
    }
}

// MARK: - A helper's own offer

/** What the helper said on a set price and how long the poster has to pick, with a way back. */
@Composable
@Suppress("CyclomaticComplexMethod")
internal fun GigMyOfferPanel(
    viewModel: GigDetailViewModel,
    /** The bid form with what the task asks for; null while `gig_scope` is off. */
    deals: GigDealRoutes? = null,
) {
    val offer by viewModel.viewerBid.collectAsStateWithLifecycle()
    val busy by viewModel.viewerBidActionInFlight.collectAsStateWithLifecycle()
    val gig = viewModel.gigSnapshot() ?: return
    val mine = offer ?: return
    val open = gig.status?.lowercase(Locale.US) == "open"
    val price = gigMoney(gig.price ?: 0.0)
    val suggested = mine.isSuggestedPrice == true
    val passed = open && suggested && mine.status?.lowercase(Locale.US) == "rejected"
    if (!mine.isWaiting && !passed) return

    PriceSection(title = "Your offer", testTag = "gigDetail.yourOffer") {
        EndedReservationCard(mine.endedReservation.takeIf { mine.reservation == null }, "gigDetail.yourOffer.ended")
        PriceCard(testTag = "gigDetail.yourOffer.card") {
            val until = pickByLabel(mine.expiresAt)?.let { " They have until $it to pick." }.orEmpty()
            // "Pantopus, for you": then the yes is Pantopus's, as they allowed, and the words say so.
            ByPantopus(mine.byLine)
            DealBadge(mine.badge)
            Text(
                text =
                    when {
                        passed -> "They passed on ${gigMoney(mine.bidAmount ?: 0.0)}. You can still do it for $price."
                        // Then it's until when they are reserved that counts, and that is said below.
                        open && mine.reservation != null ->
                            if (mine.byLine != null) "I said yes to ${gigMoney(mine.bidAmount ?: 0.0)} for you." else "${offerLine(mine)}."
                        open && mine.byLine != null ->
                            "I said yes to ${gigMoney(mine.bidAmount ?: 0.0)} for you.$until Nothing is booked yet."
                        open -> "${offerLine(mine)}.$until"
                        else -> "Someone else was picked for this one."
                    },
                fontSize = 14.sp,
                color = PantopusColors.appText,
                modifier = Modifier.testTag("gigDetail.yourOffer.line"),
            )
            ReservedForMe(mine.reservation, "gigDetail.yourOffer.reserved")
            if (open && viewModel.viewerCanEditBid()) {
                val reserved = mine.reservation != null
                if (suggested && !reserved) {
                    BidActionButton(
                        label = "Do it for $price instead",
                        prominent = true,
                        enabled = !busy,
                        modifier = Modifier.fillMaxWidth().testTag("gigDetail.yourOffer.postedPrice"),
                        // With things to answer, the form keeps the answers beside the new price.
                        onClick = {
                            if (deals != null && (gig.askedOfHelpers ?: 0) > 0) deals.onBid(BidPurpose.Yes) else viewModel.sayYesToPrice()
                        },
                    )
                }
            }
            if ((open && viewModel.viewerCanEditBid()) || viewModel.viewerIsBeingBooked()) {
                BidActionButton(
                    label = "Withdraw offer",
                    prominent = false,
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.yourOffer.takeBack"),
                    onClick = { viewModel.withdrawViewerBid() },
                )
            }
        }
    }
}

// MARK: - Bigger than described

/** The one new price a helper can ask for before starting, from both sides. */
@Composable
internal fun GigNewPricePanel(viewModel: GigDetailViewModel) {
    val state by viewModel.newPrice.collectAsStateWithLifecycle()
    val inFlight by viewModel.changeOrderActionInFlight.collectAsStateWithLifecycle()
    var asking by remember { mutableStateOf(false) }
    val busy = inFlight != null

    when (val ask = state) {
        null -> Unit
        GigNewPrice.CanAsk ->
            TextButton(
                onClick = { asking = true },
                modifier = Modifier.padding(horizontal = Spacing.s3).testTag("gigDetail.newPrice.ask"),
            ) { Text("Bigger than described?", fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600) }
        is GigNewPrice.Waiting ->
            NewPriceCard("You asked for ${gigMoney(ask.total)}. Waiting for an answer.") {
                BidActionButton(
                    label = "Take it back",
                    prominent = false,
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.newPrice.takeBack"),
                    onClick = { viewModel.takeBackNewPrice(ask.orderId) },
                )
            }
        is GigNewPrice.Kept ->
            NewPriceCard(
                "They're keeping it at ${gigMoney(ask.price)}. You can do it for that, or leave without a mark against you.",
            ) {
                BidActionButton(
                    label = "Leave this task",
                    prominent = false,
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().testTag("gigDetail.newPrice.leave"),
                    onClick = viewModel::leaveBiggerTask,
                )
            }
        is GigNewPrice.Asked -> AskedNewPrice(ask = ask, busy = busy, viewModel = viewModel)
    }

    val price = viewModel.gigSnapshot()?.price ?: 0.0
    if (asking) {
        PriceAskSheet(
            copy =
                PriceAskCopy(
                    title = "Bigger than described?",
                    amountLabel = "New total ($)",
                    hint = "You can ask once, before you start.",
                    verb = "Ask",
                    submit = { "Ask for ${gigMoney(it)}" },
                ),
            above = price,
            onSubmit = { total, why, submit ->
                viewModel.askForNewPrice(total, why, onFailure = submit::fail) { ok ->
                    submit.end()
                    if (ok) asking = false
                }
            },
            onDismiss = { asking = false },
        )
    }
}

@Composable
private fun AskedNewPrice(
    ask: GigNewPrice.Asked,
    busy: Boolean,
    viewModel: GigDetailViewModel,
) {
    var agreeing by remember { mutableStateOf(false) }
    val total = gigMoney(ask.total)
    val price = gigMoney(ask.price)
    NewPriceCard("${ask.name} asks for $total") {
        ask.why?.let { Text(text = it, fontSize = 13.sp, color = PantopusColors.appTextSecondary) }
        if (ask.keepsPrice) {
            Text(
                text = "Price changes aren’t available for this task. It keeps its agreed price.",
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.testTag("gigDetail.newPrice.keepsPrice"),
            )
        } else {
            BidActionButton(
                label = if (busy) "One moment…" else "Agree to $total",
                prominent = true,
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("gigDetail.newPrice.agree"),
                // Once they have agreed, asking again only picks up where the release stopped.
                onClick = { if (ask.releasing) viewModel.agreeToNewPrice(ask.orderId) else agreeing = true },
            )
        }
        if (!ask.releasing) {
            BidActionButton(
                label = "Keep $price",
                prominent = false,
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().testTag("gigDetail.newPrice.keep"),
                onClick = { viewModel.keepAgreedPrice(ask.orderId) },
            )
        }
    }
    if (agreeing) {
        AlertDialog(
            onDismissRequest = { agreeing = false },
            title = { Text("Agree to $total?") },
            text = { Text("We'll release the $price and ask you to approve $total.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        agreeing = false
                        viewModel.agreeToNewPrice(ask.orderId)
                    },
                    modifier = Modifier.testTag("gigDetail.newPrice.agreeConfirm"),
                ) { Text("Agree to $total") }
            },
            dismissButton = { TextButton(onClick = { agreeing = false }) { Text("Not now") } },
        )
    }
}

// MARK: - Another price, with a reason

/** Words of the small form that names a higher price and says why. */
internal data class PriceAskCopy(
    val title: String,
    val amountLabel: String,
    val hint: String,
    /** The button before there is an amount. */
    val verb: String,
    val submit: (Double) -> String,
)

private const val PRICE_SHEET = "gigDetail.priceSheet"

/** Suggesting a different price ([GigDetailScreen]) and asking for a new one share this form: a price above [above], and why. */
@Composable
internal fun PriceAskSheet(
    copy: PriceAskCopy,
    above: Double,
    onSubmit: (amount: Double, why: String, submit: SheetSubmit) -> Unit,
    onDismiss: () -> Unit,
) {
    val submit = remember { SheetSubmit() }
    var amountText by rememberSaveable { mutableStateOf("") }
    var why by rememberSaveable { mutableStateOf("") }
    val typed = amountText.trim().replace("$", "").replace(",", "").toDoubleOrNull()
    val amount = typed?.takeIf { it > above }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        modifier = Modifier.sheetKeyboardRules(),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(Spacing.s4).testTag(PRICE_SHEET),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Text(text = copy.title, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
            PantopusTextField(
                label = copy.amountLabel,
                value = amountText,
                onValueChange = { amountText = it },
                keyboardType = KeyboardType.Decimal,
                fieldTestTag = "$PRICE_SHEET.amount",
            )
            if (typed != null && amount == null) {
                Text(text = "Enter more than ${gigMoney(above)}.", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            PantopusTextField(
                label = "Why?",
                value = why,
                onValueChange = { why = it.take(MAX_WHY) },
                minLines = 2,
                fieldTestTag = "$PRICE_SHEET.reason",
            )
            Text(text = copy.hint, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            SheetInlineError(submit.error, testTag = "$PRICE_SHEET.error")
            Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                SheetGhostButton(label = "Cancel", modifier = Modifier.weight(1f).testTag("$PRICE_SHEET.cancel"), onClick = onDismiss)
                SheetPrimaryButton(
                    label = amount?.let(copy.submit) ?: copy.verb,
                    enabled = amount != null && why.isNotBlank() && !submit.inFlight,
                    modifier = Modifier.weight(1f).testTag("$PRICE_SHEET.submit"),
                    onClick = { if (amount != null && submit.begin()) onSubmit(amount, why.trim(), submit) },
                )
            }
        }
    }
}

private const val MAX_WHY = 500

// MARK: - Shared frames

@Composable
private fun NewPriceCard(
    line: String,
    content: @Composable () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s5, vertical = Spacing.s2)) {
        PriceCard(testTag = "gigDetail.newPrice") {
            Text(
                text = line,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
                modifier = Modifier.testTag("gigDetail.newPrice.line"),
            )
            content()
        }
    }
}

@Composable
private fun PriceSection(
    title: String,
    testTag: String,
    content: @Composable () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s5, vertical = Spacing.s4).testTag(testTag),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(text = title, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
        content()
    }
}

@Composable
private fun PriceCard(
    testTag: String,
    content: @Composable () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .testTag(testTag),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) { content() }
}

@Composable
private fun QuietLine(
    text: String,
    testTag: String,
) {
    Text(text = text, fontSize = 13.sp, color = PantopusColors.appTextSecondary, modifier = Modifier.testTag(testTag))
}
