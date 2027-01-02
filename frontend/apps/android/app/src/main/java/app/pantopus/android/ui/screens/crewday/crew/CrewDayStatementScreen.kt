package app.pantopus.android.ui.screens.crewday.crew

import android.content.Context
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.core.content.FileProvider
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.crewday.CrewDayStatementDto
import app.pantopus.android.data.api.models.crewday.CrewDayStatementHomeDto
import app.pantopus.android.ui.components.ToastController
import app.pantopus.android.ui.components.shareFile
import app.pantopus.android.ui.screens.crewday.CrewDayButton
import app.pantopus.android.ui.screens.crewday.CrewDayButtonStyle
import app.pantopus.android.ui.screens.crewday.CrewDayCard
import app.pantopus.android.ui.screens.crewday.CrewDayColumn
import app.pantopus.android.ui.screens.crewday.CrewDayHeading
import app.pantopus.android.ui.screens.crewday.CrewDayIconLine
import app.pantopus.android.ui.screens.crewday.CrewDayPage
import app.pantopus.android.ui.screens.crewday.CrewDayQuiet
import app.pantopus.android.ui.screens.crewday.CrewDayRefreshing
import app.pantopus.android.ui.screens.crewday.CrewDayRowText
import app.pantopus.android.ui.screens.crewday.CrewDayRows
import app.pantopus.android.ui.screens.crewday.CrewDayStateCard
import app.pantopus.android.ui.screens.crewday.SLOW_REFRESH_MS
import app.pantopus.android.ui.screens.crewday.loaded
import app.pantopus.android.ui.screens.crewday.smallBold
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

@Composable
fun CrewDayStatementScreen(
    onBack: () -> Unit,
    onOpenHome: (homeId: String) -> Unit,
    /** What is left after the crew's own costs. */
    onResults: () -> Unit,
    viewModel: CrewDayStatementViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busy by viewModel.busy.collectAsStateWithLifecycle()
    val problem by viewModel.problem.collectAsStateWithLifecycle()
    val toast = remember { ToastController() }
    val context = LocalContext.current
    CrewDayRefreshing(SLOW_REFRESH_MS) { viewModel.refresh(quiet = viewModel.state.value.loaded != null) }
    LaunchedEffect(problem) { problem?.let(toast::error) }
    LaunchedEffect(Unit) {
        viewModel.csv.collect { text ->
            val file = context.statementFile(text)
            if (file == null) toast.error("Couldn't save the spreadsheet.") else context.shareFile(file, "text/csv", "Share statement")
        }
    }
    CrewDayPage("Statement", onBack, state, viewModel::load, "crewDay.statement", toast, crew = true) { page ->
        CrewDayColumn {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                CrewDayHeading(page.title, style = PantopusTextStyle.h2)
                CrewDayIconLine(PantopusIcon.CalendarDays, page.visitText)
            }
            if (page.homes.isEmpty()) {
                CrewDayStateCard("neutral", "No homes to show for this day", "Once a home reserves, its amounts are here.")
                return@CrewDayColumn
            }
            Payout(page)
            page.delayed?.let { late ->
                CrewDayStateCard("warn", late.text, null) {
                    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                        page.homes.filter { it.id in late.homes }.forEach { home ->
                            CrewDayButton("Open ${home.label}", { onOpenHome(home.id) }, style = CrewDayButtonStyle.Secondary)
                        }
                    }
                }
            }
            CrewDayCard(title = "Every dollar", modifier = Modifier.testTag("crewDay.statement.lines")) {
                if (page.known) {
                    CrewDayRows(page.lines.map { CrewDayRowText(it.label, exactDollars(it.amountCents), strong = it.key == "net") })
                }
                listOfNotNull(page.tax?.text, page.open?.text).forEach { CrewDayQuiet(it) }
            }
            CrewDayCard(title = "By home") {
                page.homes.forEachIndexed { at, home ->
                    if (at > 0) HorizontalDivider(color = PantopusColors.appBorder)
                    HomeAmounts(home) { onOpenHome(home.id) }
                }
            }
            CrewDayButton(
                "Share as a spreadsheet",
                viewModel::share,
                Modifier.testTag("crewDay.statement.csv"),
                if (page.state.key == "estimate") CrewDayButtonStyle.Secondary else CrewDayButtonStyle.Primary,
                PantopusIcon.Download,
                busy = busy == CrewDayStatementViewModel.CSV,
            )
            CrewDayButton(
                "What's left after your costs",
                onResults,
                Modifier.testTag("crewDay.statement.results"),
                CrewDayButtonStyle.Secondary,
            )
        }
    }
}

@Composable
private fun Payout(page: CrewDayStatementDto) {
    val ink = PantopusColors.appTextInverse
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.businessDark)
                .padding(Spacing.s4)
                .semantics(mergeDescendants = true) {}
                .testTag("crewDay.statement.payout"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s1),
    ) {
        Text(page.state.title, style = smallBold, color = ink)
        page.state.amountCents?.takeIf { page.known }?.let { Text(exactDollars(it), style = PantopusTextStyle.h1, color = ink) }
        Text(page.state.text, style = PantopusTextStyle.small, color = ink)
        page.payoutNote?.let { Text(it, style = smallBold, color = ink) }
    }
}

private val HELD = setOf("paused", "disputed")

/** False while nobody can say yet what the crew gets of any home: no "$0.00" is shown for it. */
private val CrewDayStatementDto.known: Boolean
    get() = state.amountCents != null && working?.all != true && (state.key == "estimate" || homes.any { it.counted })

/** One home's amounts as they come. What waits for a case or a bank isn't "You get": it can still go back. */
@Composable
private fun HomeAmounts(
    home: CrewDayStatementHomeDto,
    onOpen: () -> Unit,
) {
    val paid = home.paidCents
    val net = home.netCents
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.testTag("crewDay.statement.home.${home.id}")) {
        CrewDayRows(listOf(CrewDayRowText(home.label, home.state.orEmpty(), strong = true)))
        home.movedText?.takeUnless { it == home.state }?.let { CrewDayQuiet(it) }
        if (paid != null && net != null) {
            val gets =
                when {
                    home.payout.key in HELD -> "Waits"
                    home.isFinal -> "You get"
                    else -> "You'd get"
                }
            CrewDayRows(
                listOfNotNull(
                    CrewDayRowText(if (home.counted) "They paid" else "They pay", exactDollars(paid)),
                    home.refundedCents.takeIf { it != 0 }?.let { CrewDayRowText("Went back", exactDollars(-it)) },
                    home.feeCents?.takeIf { it != 0 }?.let { CrewDayRowText("Pantopus fee", exactDollars(-it)) },
                    home.cardFeeCents?.takeIf { it != 0 }?.let { CrewDayRowText("Card fee", exactDollars(-it)) },
                    home.taxWithheldCents?.takeIf { it > 0 }?.let { CrewDayRowText(TAX_WITHHELD, exactDollars(-it)) },
                    CrewDayRowText(gets, exactDollars(net), strong = true),
                ),
            )
            home.basisText?.let { CrewDayQuiet(it) }
        }
        if (!home.working) CrewDayQuiet("Payout: ${home.payout.text}")
        CrewDayButton("Open ${home.label}", onOpen, style = CrewDayButtonStyle.Quiet)
    }
}

private const val SHARE_FOLDER = "share"
private const val DAY_FILE = "crew-day-statement.csv"
private const val MONTH_FILE = "crew-month-"

/** At sign-out: the day's and the months' files shared from here. What else was shared from that folder stays. */
internal fun removeStatementFiles(cacheDir: File) {
    File(cacheDir, SHARE_FOLDER)
        .listFiles { file -> file.name == DAY_FILE || (file.name.startsWith(MONTH_FILE) && file.extension == "csv") }
        ?.forEach { it.delete() }
}

/** Written where the app shares files from; null when the phone can't keep it. */
internal suspend fun Context.statementFile(
    text: String,
    monthly: Boolean = false,
): Uri? =
    withContext(Dispatchers.IO) {
        runCatching {
            val folder = File(cacheDir, SHARE_FOLDER).apply { mkdirs() }
            val file = if (monthly) File.createTempFile(MONTH_FILE, ".csv", folder) else File(folder, DAY_FILE)
            file.writeText(text)
            FileProvider.getUriForFile(this@statementFile, "$packageName.fileprovider", file)
        }.getOrNull()
    }
