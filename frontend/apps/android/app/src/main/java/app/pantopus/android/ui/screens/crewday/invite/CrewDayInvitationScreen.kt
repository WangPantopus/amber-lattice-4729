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
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.aspectRatio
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.R
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDto
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayChecks
import app.pantopus.android.ui.screens.crewday.CrewDayChip
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayCrewLine
import app.pantopus.android.ui.screens.crewday.CrewDayField
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayHomeDetailsForm
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayNamed
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayProgress
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.crewDollars
import app.pantopus.android.ui.screens.crewday.sentences
import app.pantopus.android.ui.screens.crewday.shareCrewDay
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
                    CrewDayOfferView(day, onOpenBusiness = actions.onOpenBusiness) { OfferActions(day, actions, viewModel) }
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
    buttons: @Composable ColumnScope.() -> Unit,
) {
    Box(modifier = Modifier.fillMaxWidth()) {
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
    Column(
        modifier = Modifier.padding(horizontal = Spacing.s4).padding(bottom = Spacing.s10),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading(day.serviceLabel, style = PantopusTextStyle.h1)
            CrewDayIconLine(PantopusIcon.CalendarDays, "${day.dateText}, ${day.windowText}")
        }
        day.crew?.let { crew -> CrewDayCrewLine(crew, onOpen = onOpenBusiness?.let { open -> { open(crew.businessUserId) } }) }
        day.priceFrom?.let { price -> price.priceCents?.let { Price(day, price, it) } }
        day.card?.let { card ->
            CrewDayStateCard(card.tone, card.title, card.body, content = card.progress?.let { { CrewDayProgress(it) } })
        }
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), content = buttons)
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CrewDayHeading("What's included", style = PantopusTextStyle.h3)
            CrewDayChecks(day.included)
            if (day.excluded.isNotEmpty()) CrewDayNamed("Extra", day.excluded.sentences())
            if (day.outsideOnly) CrewDayQuiet("Outside only. You don't need to be home.")
        }
        HowItWorks()
        CrewDayQuiet(
            "${day.crew?.name ?: "The crew"} does the work. Pantopus takes the payment for the crew and helps if something goes wrong.",
        )
    }
}

private const val PICTURE = 2.9f

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Price(
    day: CrewDayOfferDto,
    price: CrewDayOptionDto,
    cents: Int,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.s3), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(
                crewDollars(cents),
                style = PantopusTextStyle.h1,
                color = PantopusColors.appText,
                modifier = Modifier.align(Alignment.CenterVertically),
            )
            val usual = price.usualPriceCents
            val saves = price.saveCents
            // A saving only against the crew's own published price for the same work.
            if (usual != null && saves != null && saves > 0) {
                Text(
                    crewDollars(usual),
                    style = PantopusTextStyle.h3.copy(textDecoration = TextDecoration.LineThrough),
                    color = PantopusColors.appTextSecondary,
                    modifier =
                        Modifier.align(
                            Alignment.CenterVertically,
                        ).semantics { contentDescription = "Usually ${crewDollars(usual)}" },
                )
                CrewDayChip("Save ${crewDollars(saves)}", "good", Modifier.align(Alignment.CenterVertically))
            }
        }
        val others = if (day.priceOptions.size > 1) ". Other homes get their own price." else "."
        CrewDayQuiet(price.label + (if (day.taxIncluded) ", including tax" else "") + others)
    }
}

@Composable
private fun HowItWorks() {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        CrewDayHeading("How it works", style = PantopusTextStyle.h3)
        listOf(
            "Get your own price. Your address stays between you, the crew and Pantopus.",
            "Reserve with a card. It's held 24 to 48 hours before the visit, not charged.",
            "Look at the photos after the work. You're charged when you say it looks good, or a day later if nothing's wrong.",
        ).forEachIndexed { at, line ->
            Text("${at + 1}. $line", style = PantopusTextStyle.small, color = PantopusColors.appTextStrong)
        }
        CrewDayQuiet("Cancel free any time before the crew starts. If a neighbor cancels, your price stays the same.")
    }
}

private val GONE = setOf("cancelled", "fell_through")

@Composable
private fun OfferActions(
    day: CrewDayOfferDto,
    actions: CrewDayInvitationActions,
    viewModel: CrewDayInvitationViewModel,
) {
    val context = LocalContext.current
    val isOpen = day.availability == "open"
    val canPrice = isOpen || day.availability == "full"
    val visit = day.viewer?.bookingId?.takeIf { day.viewer.role == "household" }
    val crew = day.crew?.takeIf { day.viewer?.role == "crew" }
    when {
        crew != null -> CrewDayButton("Open your Crew Day", { actions.onOpenDay(crew.businessUserId, day.id) })
        visit != null -> CrewDayButton("Open my visit", { actions.onOpenVisit(visit, false) }, Modifier.testTag("crewDay.openVisit"))
        canPrice -> {
            CrewDayButton(
                if (isOpen) "Check my price" else "Join the waitlist",
                { viewModel.go(CrewDayInviteStep.Price) },
                Modifier.testTag("crewDay.checkPrice"),
            )
            day.bookByLine?.let {
                Text(
                    it,
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appText,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            CrewDayQuiet("No card to ask. Pay after the work.", Modifier.fillMaxWidth(), TextAlign.Center)
        }
    }
    // A day that is off takes no questions any more.
    if (crew == null && visit == null && day.availability !in GONE) {
        CrewDayButton(
            "Ask ${day.crew?.name ?: "the crew"}",
            { viewModel.go(CrewDayInviteStep.Ask) },
            Modifier.testTag("crewDay.ask"),
            CrewDayButtonStyle.Secondary,
            PantopusIcon.MessageCircle,
        )
    }
    if (canPrice) {
        CrewDayButton("Share with a neighbor", { context.shareCrewDay(day) }, style = CrewDayButtonStyle.Quiet, icon = PantopusIcon.Share)
    }
}

@Composable
private fun PriceStep(
    day: CrewDayOfferDto,
    ui: CrewDayInviteUi,
    viewModel: CrewDayInvitationViewModel,
) {
    val details by viewModel.details.ui.collectAsStateWithLifecycle()
    val isOpen = day.availability == "open"
    CrewDayColumn {
        StepHead(if (isOpen) "Check my price" else "Join the waitlist", day)
        CrewDayHomeDetailsForm(viewModel.details, details, day.priceOptions, day.addOns, ui.homes, enabled = !ui.sending)
        CrewDayProblem(ui.problem)
        CrewDayButton(
            when {
                !isOpen -> "Join the waitlist"
                // Known only once the crew has to look: until then it is the listed price.
                details.missing == null && details.answer?.let { it.priceCents == null } == true -> "Request my quote"
                else -> "Continue with this price"
            },
            viewModel::sendDetails,
            Modifier.testTag("crewDay.details.send"),
            busy = ui.sending,
        )
        CrewDayQuiet("This doesn't reserve a spot or use a card.", Modifier.fillMaxWidth(), TextAlign.Center)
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
