package app.pantopus.android.ui.screens.businesses.localrequests

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.localrequests.LocalRequestDto
import app.pantopus.android.ui.components.CareRowDivider
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheet
import app.pantopus.android.ui.screens.businesses.quotes.QuoteSheetViewModel
import app.pantopus.android.ui.screens.deals.DealAction
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealFooter
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealNoteAction
import app.pantopus.android.ui.screens.deals.DealProblem
import app.pantopus.android.ui.screens.deals.DealRow
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * One local request: a public task that fits what the business chose. What is asked for, about how far, when and the price; a
 * quote or a pass. Once it is answered or gone the page closes, and the list says what happened. Mirrors iOS
 * `LocalRequestView`.
 */
@Composable
fun LocalRequestScreen(
    onBack: () -> Unit,
    /** The public task, as anybody sees it. */
    onOpenTask: (gigId: String) -> Unit,
    onOpenPayouts: () -> Unit,
    viewModel: LocalRequestViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var passing by rememberSaveable { mutableStateOf(false) }
    var quoting by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(ui.over) { if (ui.over) onBack() }
    val lead = ui.lead
    val failure = ui.failure
    Column(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag("localRequest")) {
        ContentDetailTopBar(title = "Local request", onBack = onBack)
        when {
            ui.loading ->
                LocalRequestPage(bar = {}) {
                    Shimmer(width = 320.dp, height = 200.dp, cornerRadius = Radii.lg, modifier = Modifier.fillMaxWidth())
                }
            lead != null -> Request(lead, onOpenTask, onQuote = { quoting = true }, onPass = { passing = true })
            failure != null ->
                EmptyState(PantopusIcon.AlertCircle, "Couldn’t load this", failure, ctaTitle = "Try again", onCta = viewModel::load)
            else -> EmptyState(PantopusIcon.Info, "Local request", "This request is no longer open.")
        }
    }
    if (lead == null || ui.over) return
    if (passing) {
        PassSheet(ui, onPass = viewModel::pass) {
            passing = false
            viewModel.clearPassProblem()
        }
    }
    if (quoting) AnswerSheet(lead, viewModel, onOpenPayouts) { quoting = false }
}

@Composable
private fun Request(
    lead: LocalRequestDto,
    onOpenTask: (gigId: String) -> Unit,
    onQuote: () -> Unit,
    onPass: () -> Unit,
) = LocalRequestPage(
    bar = {
        DealFooter(
            primary = DealAction("Send a quote", onQuote, tag = "localRequest.quote"),
            second = DealAction("Pass", onPass, tag = "localRequest.pass"),
        )
    },
) {
    LocalRequestCard("localRequest.facts") {
        Text(
            lead.kindLabel,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.business,
            modifier =
                Modifier
                    .clip(CircleShape)
                    .background(PantopusColors.businessBg)
                    .padding(horizontal = 10.dp, vertical = Spacing.s1),
        )
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                lead.title,
                fontSize = 20.sp,
                lineHeight = 26.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            lead.distanceText?.let { Text(it, fontSize = 14.sp, color = PantopusColors.appTextSecondary) }
        }
        CareRowDivider(startsAtWords = false)
        lead.whenText?.let { DealRow("When", it) }
        DealRow("Price", lead.priceText)
    }
    if (lead.description.isNotBlank()) {
        LocalRequestCard("localRequest.words") {
            SelectionContainer {
                Text(lead.description, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appText)
            }
        }
    }
    Column {
        DealNote("Other businesses may have this request, too.")
        DealNoteAction(null, "See the task", { onOpenTask(lead.id) }, Modifier.testTag("localRequest.task"))
    }
}

/** The same quote sheet as in a chat; the request it answers is on it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AnswerSheet(
    lead: LocalRequestDto,
    viewModel: LocalRequestViewModel,
    onOpenPayouts: () -> Unit,
    onClose: () -> Unit,
) {
    val sheet: QuoteSheetViewModel = hiltViewModel(key = "localRequestQuote")
    val form by sheet.ui.collectAsStateWithLifecycle()
    LaunchedEffect(lead.id) { sheet.openForLocal(viewModel.businessId, lead) }
    LaunchedEffect(form.over) { form.over?.let(viewModel::gone) }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        QuoteSheet(
            viewModel = sheet,
            taxOffered = false,
            canOpenPayouts = true,
            onOpenPayouts = {
                onClose()
                onOpenPayouts()
            },
            onSent = viewModel::quoteSent,
        )
    }
}

// ─── Passing ──────────────────────────────────────────────────

private enum class PassReason(
    val wire: String,
    val label: String,
) {
    TooFar("too_far", "Too far"),
    TooBusy("too_busy", "Too busy"),
    NotOurWork("not_our_work", "Not our kind of work"),
    Price("price", "The price is too low"),
}

private const val PASS = "pass"
private const val KEEP = "keep"

/** "Pass on this one?": nobody is told, and the reason can be left out. */
@Composable
private fun PassSheet(
    ui: LocalRequestUi,
    onPass: (reason: String?) -> Unit,
    onClose: () -> Unit,
) {
    var reason by rememberSaveable { mutableStateOf<PassReason?>(null) }
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.X,
                tone = CareTone.Muted,
                title = "Pass on this one?",
                subtitle = "They aren’t told, and we won’t show you this task again.",
                primary = DecisionButton("Pass", PASS, busy = ui.passing),
                quiet = listOf(DecisionButton("Keep it", KEEP, enabled = !ui.passing)),
            ),
        onButton = { if (it.key == PASS) onPass(reason?.wire) else onClose() },
        onClose = onClose,
        picture = {
            DealGroup {
                DealNote("Why? You can skip this.")
                PassReason.entries.forEach { one ->
                    DealChoice(
                        title = one.label,
                        line = null,
                        chosen = reason == one,
                        onChoose = { reason = one.takeUnless { it == reason } },
                        modifier = Modifier.testTag("localRequest.reason.${one.wire}"),
                        enabled = !ui.passing,
                        radio = true,
                    )
                }
                ui.passProblem?.let { DealProblem(it, Modifier.testTag("localRequest.pass.problem")) }
            }
        },
    )
}
