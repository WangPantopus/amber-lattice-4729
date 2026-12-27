@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.deals.handover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.deals.HandoverCodeDto
import app.pantopus.android.data.api.models.deals.HandoverNowDto
import app.pantopus.android.data.api.models.deals.KeptOfferDto
import app.pantopus.android.data.api.models.deals.LabeledValueDto
import app.pantopus.android.ui.components.CareRowsPlaceholder
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.screens.deals.DealBadge
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealCouldntLoad
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealRows
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.deals.hold.HoursEnded
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.settings.payments.StripePaymentSheets
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.screens.settings.rules.rememberCarePull
import app.pantopus.android.ui.theme.PantopusColors
import com.stripe.android.paymentsheet.rememberPaymentSheet
import java.time.Instant

/** Where the page of an item that is kept leads. */
class HandoverRoutes(
    val onBack: () -> Unit,
    /** The item's own page. */
    val onListing: () -> Unit,
    /** A chat with the other one, about this item. */
    val onMessage: (userId: String, name: String, title: String) -> Unit,
    /** Where a buyer looks at what the seller corrected; without it, the item's own page. */
    val onLookAgain: () -> Unit = onListing,
    /** What the buyer allowed, and what happened, where Pantopus held their card by itself. */
    val onReceipt: (offerId: String) -> Unit = {},
    /** In which hours Pantopus may hold a buyer's card for this search. */
    val onHours: (dealId: String) -> Unit = {},
)

/**
 * An item that is kept for its buyer, as one of its two people reads it: before a card is held (83A), while it is (59), at the
 * door (60, 61) and what became of it (62). Everything scrolls as one: the button that charges a card stands after what it is
 * about, and is never pinned over it.
 */
@Composable
fun HandoverScreen(
    routes: HandoverRoutes,
    viewModel: HandoverViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()
    var showsCode by rememberSaveable { mutableStateOf(false) }
    val scroll = rememberScrollState()
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.shown() }
    LifecycleStartEffect(Unit) {
        viewModel.follow()
        onStopOrDispose {
            viewModel.unfollow()
            // It is in no picture of the app switcher, and has to be asked for again.
            showsCode = false
        }
    }
    // Connected again: the page is read at once, not in a minute.
    LaunchedEffect(online) { if (online) viewModel.load() }
    LaunchedEffect(ui.turns) { if (ui.turns > 0) scroll.animateScrollTo(0) }
    LaunchedEffect(ui.said) { if (ui.said != null && ui.said?.what != CODE) scroll.animateScrollTo(0) }
    CardForm(viewModel)
    if (showsCode && ui.hasCodePage) {
        CodePage(ui, ui.now?.code, online, onBack = { showsCode = false })
        return
    }
    CarePage(
        title = ui.heading,
        onBack = routes.onBack,
        modifier = Modifier.testTag("handover.page"),
        pull = rememberCarePull(ui.loading && ui.busy == null, viewModel::load),
        scroll = scroll,
    ) {
        val offer = ui.offer
        when {
            ui.failed -> {
                DealCouldntLoad(viewModel::load, busy = ui.loading)
                if (ui.code != null) KeptCode(ui.code) { showsCode = true }
            }
            !ui.isRead -> CareRowsPlaceholder(rows = 4)
            offer?.reservation == null -> {
                NothingHere(ui, routes.onListing)
                ReceiptLink(offer) { offer?.id?.let(routes.onReceipt) }
            }
            else ->
                Kept(ui, offer, online, viewModel, routes) {
                    viewModel.lookForCode()
                    showsCode = true
                }
        }
    }
}

private val HandoverUi.heading: String
    get() = if (isSeller && offer != null) "Handover to $other" else title?.takeIf { offer != null } ?: "Handover"

/** The buyer's alone; also while the page itself can't be read, when one is on this phone. */
private val HandoverUi.hasCodePage: Boolean
    get() = !isSeller && (now?.code != null || (failed && code != null))

/** Where it stands, what it is about, and what this one of the two can do. */
@Composable
@Suppress("LongParameterList")
private fun Kept(
    ui: HandoverUi,
    offer: KeptOfferDto,
    online: Boolean,
    viewModel: HandoverViewModel,
    routes: HandoverRoutes,
    onCode: () -> Unit,
) {
    val onMessage = ui.otherId?.let { person -> { routes.onMessage(person, offer.otherName(ui.isSeller), ui.title.orEmpty()) } }
    ui.now?.time?.open?.let { SuggestedTime(ui, it, online, viewModel) }
    if (ui.isToPay) {
        Said(ui, online)
        HoldFirst(ui, online, viewModel, routes.onHours)
    } else {
        Top(ui, offer)
        Said(ui, online)
    }
    What(ui, offer)
    if (ui.isSeller) {
        SellerPart(ui, online, viewModel)
    } else {
        val ways = BuyerRoutes(routes.onLookAgain, onCode, onMessage, onReceipt = { routes.onReceipt(offer.id) }, routes.onHours)
        BuyerPart(ui, online, viewModel, ways)
    }
    if (onMessage != null && (ui.isSeller || !ui.isBeforeTheHold)) {
        CareTextAction(
            if (ui.isSeller) "Message ${ui.other}" else "Message the seller",
            onMessage,
            Modifier.fillMaxWidth().testTag("handover.chat"),
        )
    }
}

/** The page can't be read, and the buyer may stand at the door: the last code is on this phone. */
@Composable
private fun KeptCode(
    code: HandoverCodeDto?,
    onOpen: () -> Unit,
) = DealGroup {
    val isTime = gigInstant(code?.showFrom)?.let { it <= Instant.now() } != false
    WaitingButton("No connection at the door? Use a code", onOpen, "handover.code", isTime, why = "It isn’t time yet.".takeIf { !isTime })
}

internal const val CODE = "code"

private fun KeptOfferDto.otherName(isSeller: Boolean): String = (if (isSeller) buyer else seller)?.displayName ?: "Pantopus member"

/** Stripe's own form, shown when the server has begun a hold for it. */
@Composable
private fun CardForm(viewModel: HandoverViewModel) {
    val context = LocalContext.current
    val form by viewModel.cardForm.collectAsStateWithLifecycle()
    val sheet = rememberPaymentSheet { viewModel.cardFormClosed(StripePaymentSheets.checkoutOutcome(it)) }
    LaunchedEffect(form) {
        val params = form ?: return@LaunchedEffect
        viewModel.cardFormShown()
        sheet.presentWithPaymentIntent(
            paymentIntentClientSecret = params.clientSecret.orEmpty(),
            configuration =
                StripePaymentSheets.paymentConfiguration(
                    context = context,
                    customerId = params.customer,
                    ephemeralKey = params.ephemeralKey,
                    publishableKey = params.publishableKey,
                ),
        )
    }
}

/** Green only for "Paid", and only when the server says so. A seller who is asked something has to answer. */
internal fun toneOf(
    state: String?,
    isSeller: Boolean,
): DealTone =
    when (state) {
        HandoverNowDto.PAID -> DealTone.Good
        HandoverNowDto.PROBLEM, HandoverNowDto.HOLD_ENDED -> DealTone.Warn
        HandoverNowDto.ASKED -> if (isSeller) DealTone.Warn else DealTone.Info
        HandoverNowDto.CANCELED -> DealTone.Plain
        else -> DealTone.Info
    }

/** Where it stands: its one word, the server's title and line, and for a seller what they must not do yet. */
@Composable
private fun Top(
    ui: HandoverUi,
    offer: KeptOfferDto,
) = DealGroup {
    val kept = offer.reservation
    val now = kept?.now
    val pay = kept?.pay
    val title = now?.title ?: pay?.title?.takeIf { offer.badge == null } ?: if (pay != null) dollars(offer.cents) else kept?.title
    val line = now?.line ?: pay?.line ?: listOfNotNull(kept?.lead, kept?.line).joinToString(". ")
    val tone = if (now != null) toneOf(now.state, ui.isSeller) else DealTone.Plain
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(SHAPE)
                .background(tone.background)
                .border(1.dp, tone.border, SHAPE)
                .semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }
                .padding(16.dp)
                .testTag("handover.top"),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // "Checking payment" is said once.
        DealBadge(offer.badge?.takeIf { it.label != title })
        Text(
            title.orEmpty(),
            fontSize = 21.sp,
            lineHeight = 27.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.4).sp,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() }.testTag("handover.title"),
        )
        if (line.isNotBlank()) {
            Text(line, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText, modifier = Modifier.testTag("handover.line"))
        }
        now?.note?.let { Text(it, fontSize = 14.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary) }
    }
    now?.warning?.let { DealCard(it, null, Modifier.testTag("handover.warning"), tone = DealTone.Warn) }
}

private val SHAPE = RoundedCornerShape(16.dp)

/** Why a step didn't happen, in the page's own place: being second is no failure. */
@Composable
private fun Said(
    ui: HandoverUi,
    online: Boolean,
) {
    // A wrong code is said at its field, as long as that is there.
    val said = ui.said?.takeIf { it.what != CODE || ui.now?.code?.enabled != true }
    if (said == null && ui.hoursEnd == null && online) return
    DealGroup {
        ui.hoursEnd?.let { HoursEnded(it) }
        said?.let { DealCard(it.words, null, Modifier.testTag("handover.said"), live = true) }
        if (!online) DealCard(OFFLINE, null, Modifier.testTag("handover.offline"), tone = DealTone.Warn, live = true)
    }
}

/** Not "Nothing was sent": a step may have arrived right before the connection went. */
private const val OFFLINE = "You’re offline. This page may have changed since."

/** What it is about: the thing, the price, the day and the hour. */
@Composable
private fun What(
    ui: HandoverUi,
    offer: KeptOfferDto,
) = DealGroup {
    // Nothing is owed and nobody is expected any more.
    if (ui.now?.state == HandoverNowDto.CANCELED) return@DealGroup
    ui.title?.takeIf { ui.isSeller || ui.now != null }?.let { DealLabel(it) }
    val rows = offer.view?.rows.orEmpty().ifEmpty { listOf(LabeledValueDto("Payment total", dollars(offer.cents))) }
    // "With this one" is so only while a card is held for it.
    val month = offer.receipt?.month?.takeUnless { ui.isBeforeTheHold }?.let { LabeledValueDto(it.line, it.text) }
    DealRows(rows + listOfNotNull(month), Modifier.testTag("handover.rows"))
    // Once a card is held, the page says it with the payment's own fee.
    offer.view?.money?.rows?.takeIf { ui.isSeller && ui.isBeforeTheHold }?.let { DealRows(it, Modifier.testTag("handover.money")) }
    ui.clock?.let { DealNote("Times are where it is: $it.", Modifier.testTag("handover.clock")) }
}

/** Nothing is kept here, or not any more. It never reads as if anything was paid. */
@Composable
private fun NothingHere(
    ui: HandoverUi,
    onListing: () -> Unit,
) = DealGroup {
    val offer = ui.offer
    val (title, line) =
        when {
            offer == null -> "There’s nothing to hand over here." to "It may be someone else’s, or it’s gone."
            // The server says nothing about a card here, so this page doesn't either.
            offer.status == KeptOfferDto.ACCEPTED ->
                "I can’t show how this stands right now." to
                    if (ui.isSeller) "Don’t hand it over before its page says Paid." else "The listing says how it stands."
            offer.badge?.key == "canceled" -> "This was canceled." to null
            offer.status == KeptOfferDto.COMPLETED -> "This sale is done." to null
            else -> "This isn’t agreed any more." to if (ui.isSeller) "Don’t hand it over." else "Your card isn’t charged for it."
        }
    val warns = offer?.status == KeptOfferDto.ACCEPTED && ui.isSeller
    ui.said?.let { DealCard(it.words, null, Modifier.testTag("handover.said"), live = true) }
    DealCard(title, line, Modifier.testTag("handover.none"), tone = if (warns) DealTone.Warn else DealTone.Plain, live = true) {
        // What went back to them stands under its one word.
        DealBadge(offer?.badge)
    }
    CareTextAction("See the listing", onListing, Modifier.fillMaxWidth().testTag("handover.listing"))
}
