@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.crewday.invite

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.R
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.api.models.crewday.CrewDayTodayDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.ABOUT_THIS_DAY
import app.pantopus.android.ui.screens.crewday.AskPantopus
import app.pantopus.android.ui.screens.crewday.CrewDayAskLine
import app.pantopus.android.ui.screens.crewday.CrewDayAskSurface
import app.pantopus.android.ui.screens.crewday.CrewDayBottomBar
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayCredit
import app.pantopus.android.ui.screens.crewday.CrewDayCrewLine
import app.pantopus.android.ui.screens.crewday.CrewDayDetailsFoot
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayHomeDetailsForm
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayNamed
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPair
import app.pantopus.android.ui.screens.crewday.CrewDayPaused
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayProgress
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.ESTIMATE_NOTE
import app.pantopus.android.ui.screens.crewday.SLOW_REFRESH_MS
import app.pantopus.android.ui.screens.crewday.aboutFrom
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.estimates
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.priceWords
import app.pantopus.android.ui.screens.crewday.sentences
import app.pantopus.android.ui.screens.crewday.shareCrewDay
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/** Where an invitation leads. */
data class CrewDayInvitationActions(
    val onBack: () -> Unit,
    val onOpenVisit: (bookingId: String, review: Boolean) -> Unit,
    /** The person's own crew runs this day. */
    val onOpenDay: (businessId: String, dayId: String) -> Unit,
    val onOpenBusiness: (businessId: String) -> Unit,
    /** Null: no way to the crew's chat from here. */
    val onAskCrew: AskCrew? = null,
    /** Ask Pantopus; null: no way there from here. */
    val onAskPantopus: AskPantopus? = null,
)

@Composable
fun CrewDayInvitationScreen(
    actions: CrewDayInvitationActions,
    viewModel: CrewDayInvitationViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.started.collect { actions.onOpenVisit(it.bookingId, it.review) } }
    BackHandler(enabled = ui.step != CrewDayInviteStep.Offer) { viewModel.go(CrewDayInviteStep.Offer) }
    // Whether a visit still fits today changes by the minute, and a saving goes at a time only the server knows.
    val moves = state.loaded?.let { it.today != null || it.priceFrom?.compare != null } == true
    if (moves && ui.step == CrewDayInviteStep.Offer) CrewDayRefreshing(SLOW_REFRESH_MS) { viewModel.lookAgain() }
    CrewDayPage(
        title = "Crew Day",
        onBack = { if (ui.step == CrewDayInviteStep.Offer) actions.onBack() else viewModel.go(CrewDayInviteStep.Offer) },
        state = state,
        onRetry = viewModel::load,
        tag = "crewDay.invitation",
        toast = toast,
    ) { day ->
        when (ui.step) {
            CrewDayInviteStep.Offer ->
                CrewDayColumn(padded = false) {
                    val nothing = day.availability in GONE && day.viewer?.role.let { it == null || it == "none" }
                    val buttons: @Composable ColumnScope.() -> Unit = { OfferActions(day, actions, viewModel) }
                    CrewDayOfferView(day, onOpenBusiness = actions.onOpenBusiness, buttons.takeUnless { nothing })
                }
            CrewDayInviteStep.Price -> PriceStep(day, ui, viewModel)
            CrewDayInviteStep.Ask -> AskStep(day, ui, viewModel)
        }
    }
}

/**
 * The offer as every home sees it, also the crew's own preview before it opens a day: the service, the crew with its real
 * checks and reviews, when, the price and what it is for, what is included and extra, and whether the day goes ahead.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CrewDayOfferView(
    day: CrewDayOfferDto,
    onOpenBusiness: ((String) -> Unit)?,
    /** Null: a day that is off leaves nothing to do. */
    buttons: (@Composable ColumnScope.() -> Unit)?,
) {
    Column(
        modifier = Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s4, bottom = Spacing.s10),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Street(day)
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            CrewDayHeading(day.serviceLabel, style = PantopusTextStyle.h1)
            CrewDayIconLine(PantopusIcon.CalendarDays, "${day.dateText}, ${day.windowText}")
            day.joining?.untilText?.let { Text(it, style = smallBold, color = PantopusColors.appText) }
        }
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            // A home with its visit reads its own price there, which needn't be the one a new home sees.
            day.priceFrom?.takeUnless { day.viewer?.reserved == true }?.let { price -> price.priceCents?.let { Price(day, price, it) } }
            CrewDayCredit(day.credit.takeUnless { day.viewer?.reserved == true })
            // The crew is coming anyway: said beside the price. A day that needs homes, or is full or off, says so in a box.
            day.card?.takeIf { it.tone == "good" && day.joining == null }?.let {
                Text(listOfNotNull("${it.title}.", it.body).joinToString(" "), style = smallBold, color = PantopusColors.appText)
            }
        }
        day.crew?.let { crew -> CrewDayCrewLine(crew, onOpen = onOpenBusiness?.let { open -> { open(crew.businessUserId) } }) }
        Standing(day)
        CrewDayPaused(day.paidRoutes)
        buttons?.let { CrewDayCard(content = it) }
        Prices(day)
        CrewDayCard(title = "What's included") {
            CrewDayChecks(day.included)
            if (day.excluded.isNotEmpty()) CrewDayNamed("Not included", day.excluded.sentences())
            day.prepNote?.takeIf(String::isNotBlank)?.let { CrewDayNamed("Before the visit", it) }
            if (day.outsideOnly) CrewDayQuiet("Outside only. You don't need to be home.")
        }
        PayingAndPrivacy(day)
        CrewDayQuiet(
            "${day.crew?.name ?: "The crew"} does the work. Pantopus takes the payment for the crew and helps if something goes wrong.",
        )
    }
}

/** Whether the day goes ahead, is full or off; on the day itself, whether one more visit fits. */
@Composable
private fun Standing(day: CrewDayOfferDto) {
    // Whether one more fits is nothing to somebody who has a visit already: its own page says how it stands.
    day.joining?.takeIf { day.viewer?.bookingId == null }?.let {
        CrewDayStateCard(if (it.open) "good" else "warn", it.title, it.text, Modifier.testTag("crewDay.joining"))
    }
    day.card?.takeIf { it.tone != "good" && day.joining == null }?.let { card ->
        CrewDayStateCard(card.tone, card.title, card.body, content = card.progress?.let { { CrewDayProgress(it) } })
    }
}

/** When the card is held and charged, and what stays private; on the day itself without rain and without waiting. */
@Composable
private fun PayingAndPrivacy(day: CrewDayOfferDto) =
    CrewDayCard(title = "Paying, canceling and privacy") {
        day.rainDate?.takeUnless { day.joins }?.let {
            CrewDayNamed("Rain date", it.text ?: "${it.dateText}, ${it.windowText}. It moves only if you agree.")
        }
        CrewDayNamed(
            "Paying",
            (if (day.joins) JOINING_PAY else day.holdText?.let { "$it " } ?: USUAL_PAY) + "It's charged after the work, " +
                "once you say it looks good, or a day later if nothing's wrong.",
        )
        CrewDayNamed("Canceling", "Free any time before the crew starts. If a neighbor cancels, your price stays the same.")
        CrewDayNamed("Your address", "It stays between you, the crew and Pantopus.")
    }

@Composable
private fun Street(day: CrewDayOfferDto) {
    Box(modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(Radii.xl))) {
        Image(
            painterResource(R.drawable.crew_day_street),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            alignment = Alignment.BottomCenter,
            modifier = Modifier.fillMaxWidth().aspectRatio(PICTURE),
        )
        CrewDayIconLine(
            PantopusIcon.MapPin,
            listOf(day.streetLabel, day.city).filter(String::isNotBlank).joinToString(", "),
            style = PantopusTextStyle.small,
            color = PantopusColors.appText,
            size = 16,
            modifier =
                Modifier
                    .padding(Spacing.s3)
                    .clip(RoundedCornerShape(Radii.xl))
                    .background(PantopusColors.appSurface)
                    .padding(horizontal = Spacing.s3, vertical = Spacing.s2),
        )
    }
}

/** Every kind of home and its price, once there is more than one. */
@Composable
private fun Prices(day: CrewDayOfferDto) {
    if (day.priceOptions.size + day.addOns.size < 2) return
    val title = if (day.taxIncluded && !day.estimates) "Prices, tax included" else "Prices"
    CrewDayCard(title = title, modifier = Modifier.testTag("crewDay.prices")) {
        CrewDayRows(
            day.priceOptions.map { CrewDayRowText(it.label, it.priceWords ?: "Private quote") } +
                day.addOns.map { CrewDayRowText(it.label, it.priceCents?.let { cents -> "+${crewDollars(cents)}" } ?: "Private quote") },
            lined = true,
        )
    }
}

private const val PICTURE = 2.9f

@Composable
private fun Price(
    day: CrewDayOfferDto,
    price: CrewDayOptionDto,
    cents: Int,
) {
    val several = day.priceOptions.size > 1
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        val words = if (day.estimates) day.aboutFrom(cents) else (if (several) "From " else "") + crewDollars(cents)
        Text(words, style = PantopusTextStyle.h1, color = PantopusColors.appText)
        CrewDayQuiet(price.label + if (day.taxIncluded && !day.estimates) ", including tax" else "")
        if (day.estimates) CrewDayQuiet(ESTIMATE_NOTE)
        // Only while the day takes homes. A saving is the server's to say: this app works out none.
        if (day.isOpen) BothWays(price.compare, price.label.takeIf { several })
    }
}

private val GONE = setOf("cancelled", "fell_through")
private const val USUAL_PAY = "Your card is held 24 to 48 hours before the visit, or right away if you book later. "
private const val JOINING_PAY = "Your card is held as you book. "

/** The crew is on the street today and takes homes as they come. While nothing paid is taken nobody can join, whatever fits. */
private val CrewDayOfferDto.joining: CrewDayTodayDto? get() = today?.takeIf { paidRoutes?.open != false }
private val CrewDayOfferDto.joins: Boolean get() = joining?.open == true
private val CrewDayOfferDto.isOpen: Boolean get() = joins || availability == "open"

@Composable
private fun OfferActions(
    day: CrewDayOfferDto,
    actions: CrewDayInvitationActions,
    viewModel: CrewDayInvitationViewModel,
) {
    val isOpen = day.isOpen
    val canPrice = isOpen || (day.availability == "full" && day.joining == null)
    val visit = day.viewer?.bookingId?.takeIf { day.viewer.role == "household" }
    val crew = day.crew?.takeIf { day.viewer?.role == "crew" }
    when {
        crew != null -> CrewDayButton("Open your Crew Day", { actions.onOpenDay(crew.businessUserId, day.id) })
        visit != null -> {
            CrewDayButton("Open my visit", { actions.onOpenVisit(visit, false) }, Modifier.testTag("crewDay.openVisit"))
            // Someone with two homes on the street books each; a server that knows this lists every visit.
            if (canPrice && day.viewer.bookingIds != null) {
                CrewDayButton(
                    "Check another home",
                    { viewModel.go(CrewDayInviteStep.Price) },
                    Modifier.testTag("crewDay.checkAnother"),
                    CrewDayButtonStyle.Secondary,
                )
            }
        }
        canPrice -> {
            CrewDayButton(
                if (isOpen) "Check my price" else "Join the waitlist",
                { viewModel.go(CrewDayInviteStep.Price) },
                Modifier.testTag("crewDay.checkPrice"),
            )
            CrewDayQuiet("No card needed to check.", Modifier.fillMaxWidth(), TextAlign.Center)
            day.bookByLine?.let {
                Text(
                    it,
                    style = smallBold,
                    color = PantopusColors.appText,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
    AskAndShare(day, asks = crew == null && visit == null, shares = canPrice, viewModel)
    if (crew != null || visit != null) return
    ByItself(day.byItself, day.crew?.name.orEmpty(), actions.onAskCrew, main = !canPrice)
    // A home with a visit asks there. Of a day only for people with the link Ask can't say anything: the server knows.
    if (day.viewer?.mayAsk == true) {
        CrewDayAskLine(CrewDayAskSurface.Day, day.id, ABOUT_THIS_DAY, "What do I get, and until when?", actions.onAskPantopus)
    }
}

@Composable
private fun AskAndShare(
    day: CrewDayOfferDto,
    asks: Boolean,
    shares: Boolean,
    viewModel: CrewDayInvitationViewModel,
) {
    val context = LocalContext.current
    // A day that is off takes no questions any more.
    val ask: (@Composable (Modifier) -> Unit)? =
        if (!asks || day.availability in GONE) {
            null
        } else {
            { modifier ->
                CrewDayButton(
                    "Ask the crew",
                    { viewModel.go(CrewDayInviteStep.Ask) },
                    modifier.testTag("crewDay.ask"),
                    CrewDayButtonStyle.Secondary,
                    PantopusIcon.MessageCircle,
                )
            }
        }
    val share: (@Composable (Modifier) -> Unit)? =
        if (!shares) {
            null
        } else {
            { modifier ->
                CrewDayButton(
                    "Share",
                    { context.shareCrewDay(day) },
                    modifier.testTag("crewDay.share"),
                    CrewDayButtonStyle.Secondary,
                    PantopusIcon.Share,
                )
            }
        }
    if (ask != null && share != null) CrewDayPair(ask, share) else (ask ?: share)?.invoke(Modifier)
}

@Composable
private fun PriceStep(
    day: CrewDayOfferDto,
    ui: CrewDayInviteUi,
    viewModel: CrewDayInvitationViewModel,
) {
    val details by viewModel.details.ui.collectAsStateWithLifecycle()
    val isOpen = day.isOpen
    Column(modifier = Modifier.fillMaxSize()) {
        CrewDayColumn(modifier = Modifier.weight(1f)) {
            StepHead(if (isOpen) "Check my price" else "Join the waitlist", day)
            CrewDayCredit(day.credit.takeUnless { day.viewer?.reserved == true })
            // Nobody can come and look first today: only listed prices.
            val options = if (day.joins) day.priceOptions.filter { it.id in day.today?.optionIds.orEmpty() } else day.priceOptions
            val addOns = if (day.joins) day.addOns.filterNot { it.needsLook } else day.addOns
            CrewDayHomeDetailsForm(viewModel.details, details, options, addOns, ui.homes, enabled = !ui.sending)
        }
        CrewDayBottomBar {
            CrewDayProblem(ui.problem)
            CrewDayDetailsFoot(details, day.priceOptions) {
                CrewDayButton(
                    when {
                        !isOpen -> "Join the waitlist"
                        // Known only once the crew has to look: until then it is the listed price.
                        details.missing == null && details.answer?.let { a -> a.priceCents == null } == true -> "Request my quote"
                        else -> "Continue"
                    },
                    viewModel::sendDetails,
                    it.testTag("crewDay.details.send"),
                    busy = ui.sending,
                )
            }
            CrewDayQuiet("This doesn't reserve a spot or use a card.", Modifier.fillMaxWidth(), TextAlign.Center)
        }
    }
}

@Composable
private fun AskStep(
    day: CrewDayOfferDto,
    ui: CrewDayInviteUi,
    viewModel: CrewDayInvitationViewModel,
) {
    val crew = day.crew?.name ?: "the crew"
    var question by rememberSaveable { mutableStateOf("") }
    CrewDayColumn {
        StepHead("Ask $crew", day)
        CrewDayField(
            label = "Your question",
            value = question,
            onValue = { question = it },
            placeholder = "Do I need to be home for the visit?",
            lines = 4,
            max = 1000,
            enabled = !ui.sending,
            testTag = "crewDay.question",
        )
        CrewDayProblem(ui.problem)
        CrewDayButton(
            "Send my question",
            { viewModel.ask(question) },
            Modifier.testTag("crewDay.question.send"),
            busy = ui.sending,
            enabled = question.isNotBlank(),
        )
        CrewDayQuiet("Private between you and $crew. Only an approved quote can set a price.", Modifier.fillMaxWidth(), TextAlign.Center)
    }
}

@Composable
private fun StepHead(
    title: String,
    day: CrewDayOfferDto,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        CrewDayHeading(title, style = PantopusTextStyle.h2)
        CrewDayQuiet("${day.title}, ${day.dateText}")
    }
}
