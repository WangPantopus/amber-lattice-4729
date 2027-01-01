package app.pantopus.android.ui.screens.crewday.crew

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayCardDto
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCaution
import app.pantopus.android.ui.screens.crewday.CrewDayChoice
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayPaused
import app.pantopus.android.ui.screens.crewday.CrewDayProblem
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.invite.CrewDayOfferView
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing

private const val LARGE_TEXT = 1.3f
private const val TAX_UNSAID = "Tick that this work isn't taxed, or keep editing to enter the sales tax inside your prices."

/** Before a day opens: the invitation as homes will see it, then "Open for booking" or back to the form. */
@Composable
@Suppress("LongMethod", "CyclomaticComplexMethod")
fun CrewDayPreviewScreen(
    onBack: () -> Unit,
    /** Back to the form, to change something first. */
    onKeepEditing: () -> Unit,
    onOpened: () -> Unit,
    viewModel: CrewDayBoardViewModel = hiltViewModel(),
) {
    CrewCalendarPrompt(viewModel.calendarReview)
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose { }
    }
    LaunchedEffect(Unit) { viewModel.done.collect { if (it.key == CrewDayBoardViewModel.OPEN) onOpened() } }
    CrewDayPage("Preview", onBack, state, viewModel::load, "crewDay.previewPage", toast, crew = true) { day ->
        // The tab bar under this page already clears the phone's own bar; only what is left of it counts.
        val density = LocalDensity.current
        val window = LocalView.current.rootView
        var below by remember { mutableStateOf(0.dp) }
        // A day somebody else prepared can still be without it: the crew says it here.
        var untaxed by remember(day, day.hasTripConditions) { mutableStateOf(false) }
        var pressed by remember(day, day.hasTripConditions) { mutableStateOf(false) }
        val asks = day.mayOpenDay && day.notTaxed == false && day.taxRateBp == 0
        val unsaid = asks && !untaxed
        // At large text these lines would leave no room for the invitation: they scroll with it then, and stand before it.
        val large = density.fontScale >= LARGE_TEXT
        val said: @Composable () -> Unit = {
            CrewDayPaused(day.paidRoutes)
            if (asks) {
                CrewDayChoice(
                    untaxed,
                    { if (busy == null) untaxed = !untaxed },
                    "This work isn't taxed",
                    Modifier.testTag("crewDay.preview.notTaxed"),
                    detail = day.taxText,
                    multiple = true,
                )
            } else {
                day.taxText?.let { CrewDayQuiet(it, Modifier.fillMaxWidth(), TextAlign.Center) }
            }
            day.rainCheck?.text?.let { words ->
                val text = "Rain date${day.rainDate?.let { ", ${it.dateText}" }.orEmpty()}: ${words.replaceFirstChar(Char::lowercase)}"
                if (day.rainCheck?.free == true) CrewDayQuiet(text, Modifier.fillMaxWidth(), TextAlign.Center) else CrewDayCaution(text)
            }
        }
        Column(modifier = Modifier.fillMaxSize()) {
            Box(modifier = Modifier.weight(1f)) {
                CrewDayColumn(padded = false) {
                    Box(modifier = Modifier.padding(horizontal = Spacing.s4).padding(top = Spacing.s4)) {
                        CrewDayCreateSteps(CrewDayEditorViewModel.LOOK)
                    }
                    if (large) {
                        Column(
                            modifier = Modifier.padding(horizontal = Spacing.s4),
                            verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                        ) { said() }
                    }
                    val offer = day.offer()
                    CrewDayOfferView(offer, onOpenBusiness = null) {
                        offer.bookByLine?.let {
                            Text(
                                it,
                                style = PantopusTextStyle.small,
                                color = PantopusColors.appText,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
            }
            HorizontalDivider(color = PantopusColors.appBorder)
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .onGloballyPositioned { at ->
                            below = with(density) { (window.height - at.boundsInWindow().bottom).coerceAtLeast(0f).toDp() }
                        }.background(PantopusColors.appSurface)
                        .consumeWindowInsets(PaddingValues(bottom = below))
                        .navigationBarsPadding()
                        .padding(Spacing.s4),
                verticalArrangement = Arrangement.spacedBy(Spacing.s2),
            ) {
                CrewDayProblem(problem ?: TAX_UNSAID.takeIf { unsaid && pressed })
                if (!large) said()
                if (problem == null) CrewDayQuiet("Nobody sees it until you open it.", Modifier.fillMaxWidth(), TextAlign.Center)
                CrewDayButton(
                    if (day.status == "awaiting_crew") "Approve and open" else "Open for booking",
                    {
                        pressed = true
                        if (!unsaid) viewModel.openDay(day, notTaxed = asks)
                    },
                    Modifier.testTag("crewDay.openForBooking"),
                    busy = busy == CrewDayBoardViewModel.OPEN,
                    enabled = day.mayOpenDay,
                )
                CrewDayButton("Keep editing", onKeepEditing, Modifier.testTag("crewDay.keepEditing"), CrewDayButtonStyle.Secondary)
            }
        }
    }
}

/** The server's status for a trip with a minimum that no home has joined. Homes read a status, never how many have joined. */
private const val NO_HOMES_YET = "Gathering interest"

/**
 * The invitation of a day nobody can open yet, from the crew's own read of it: the server answers the public one only once
 * the day is open. What it says about going ahead is the server's own wording for a day with no homes yet
 * (backend/services/crewDay/reads.js, `commitmentCard` and `bookBy`).
 */
private fun CrewDayDetailDto.offer(): CrewDayOfferDto {
    // No saving here: the server says one to homes, once the crew confirmed that it is the same work.
    val options = priceOptions.orEmpty().map { it.copy(usualPriceCents = null, saveCents = null) }
    val needed = publicMinimum
    val conditional = !confirmed && (commitment == "conditional" || hasTripConditions)
    val card =
        if (!conditional) {
            CrewDayCardDto("good", "The crew is coming", "Your booking is guaranteed, even if no one else joins.")
        } else {
            CrewDayCardDto(
                "info",
                publicStanding?.label ?: NO_HOMES_YET,
                if (needed != null && !decideByText.isNullOrBlank()) {
                    "The day goes ahead with $needed homes by $decideByText. If it falls short, you pay nothing."
                } else {
                    publicCondition
                },
            )
        }
    return CrewDayOfferDto(
        id = id,
        title = title,
        serviceLabel = serviceLabel,
        streetLabel = streetLabel,
        city = city,
        dateText = dateText,
        windowText = windowText,
        bookByLine = if (conditional) "Reserve by ${decideByText.orEmpty()}" else "Book by ${bookingClosesText.orEmpty()}",
        included = included,
        excluded = excluded,
        outsideOnly = outsideOnly,
        prepNote = prepNote,
        taxIncluded = taxIncluded,
        priceFrom = options.filter { !it.needsLook && it.priceCents != null }.minByOrNull { it.priceCents ?: 0 },
        priceOptions = options,
        crew = crew,
        card = card,
        rainDate = rainDate,
    )
}
