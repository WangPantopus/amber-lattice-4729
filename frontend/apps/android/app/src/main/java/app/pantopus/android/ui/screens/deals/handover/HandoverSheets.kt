@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.handover

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.core.security.SecureScreenEffect
import app.pantopus.android.data.api.models.deals.HandoverCancelDto
import app.pantopus.android.data.api.models.deals.HandoverCodeWayDto
import app.pantopus.android.data.api.models.deals.HandoverProblemDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.screens.autopilot.DecisionButton
import app.pantopus.android.ui.screens.autopilot.DecisionSheet
import app.pantopus.android.ui.screens.autopilot.DecisionUi
import app.pantopus.android.ui.screens.deals.DealCard
import app.pantopus.android.ui.screens.deals.DealChoice
import app.pantopus.android.ui.screens.deals.DealGroup
import app.pantopus.android.ui.screens.deals.DealLabel
import app.pantopus.android.ui.screens.deals.DealNote
import app.pantopus.android.ui.screens.deals.DealTone
import app.pantopus.android.ui.screens.gigs.gigInstant
import app.pantopus.android.ui.screens.settings.rules.CarePage
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import kotlinx.coroutines.delay
import java.time.Instant

private const val GO = "go"
private const val BACK = "back"

/** These answer "Do you have it?" by themselves. */
private val WITHOUT_IT = setOf("no_show", "not_received")

@Composable
private fun ReasonChoice(
    label: String,
    chosen: Boolean,
    tag: String,
    enabled: Boolean,
    onChoose: () -> Unit,
) = DealChoice(label, null, chosen, onChoose, Modifier.testTag(tag), enabled = enabled, radio = true)

/** What is wrong, and whether they took it (82A). What follows is read before it is sent. */
@Composable
internal fun ProblemSheet(
    problem: HandoverProblemDto,
    busy: Boolean,
    free: Boolean,
    onClose: () -> Unit,
    onSend: (what: String, hasIt: Boolean) -> Unit,
) {
    var what by rememberSaveable { mutableStateOf<String?>(null) }
    var has by rememberSaveable { mutableStateOf<Boolean?>(null) }
    val question = problem.hasIt
    val asks = what != null && what !in WITHOUT_IT && question != null
    val hasIt = asks && has == true
    val ready = what != null && (!asks || has != null)
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.AlertCircle,
                tone = CareTone.Amber,
                title = problem.title,
                primary = DecisionButton("Send", GO, busy = busy, enabled = ready && free),
                quiet = listOf(DecisionButton("Not now", BACK, enabled = !busy)),
            ),
        onButton = { if (it.key == GO) onSend(what.orEmpty(), hasIt) else onClose() },
        onClose = onClose,
        picture = {
            DealGroup(Modifier.testTag("handover.problemSheet")) {
                problem.warning?.let { DealCard(it, null, Modifier.testTag("handover.doorWarning"), tone = DealTone.Warn) }
                problem.choices.forEach {
                    ReasonChoice(it.label, what == it.key, "handover.wrong.${it.key}", !busy) { what = it.key }
                }
                if (asks && question != null) {
                    DealLabel(question.question, Modifier.padding(top = 6.dp))
                    ReasonChoice(question.yes, has == true, "handover.has.yes", !busy) { has = true }
                    ReasonChoice(question.no, has == false, "handover.has.no", !busy) { has = false }
                }
                if (ready) {
                    val follows = (if (hasIt) question?.yesLine else question?.noLine) ?: problem.line
                    DealCard(follows, null, Modifier.testTag("handover.follows"), tone = DealTone.Info, live = true)
                }
            }
        },
    )
}

/** Why it is canceled (82B): what the other one reads, and what only Pantopus does. Nothing is chosen at first. */
@Composable
@Suppress("LongParameterList")
internal fun CancelSheet(
    cancel: HandoverCancelDto,
    ui: HandoverUi,
    /** What the button does: "Cancel and release $230". */
    yes: String,
    busy: Boolean,
    free: Boolean,
    onClose: () -> Unit,
    onSend: (reason: String) -> Unit,
) {
    var reason by rememberSaveable { mutableStateOf<String?>(null) }
    val told = cancel.reasons.orEmpty().firstOrNull { it.key == reason }
    val own = cancel.privateReasons
    val hidden = own?.choices.orEmpty().firstOrNull { it.key != null && it.key == reason }
    val them = if (ui.isSeller) "buyer" else "seller"
    DecisionSheet(
        ui =
            DecisionUi(
                icon = PantopusIcon.HelpCircle,
                tone = CareTone.Sky,
                title = "Why are you canceling?",
                primary = DecisionButton(yes, GO, busy = busy, enabled = reason != null && free),
                quiet = listOf(DecisionButton("Keep it", BACK, enabled = !busy)),
            ),
        onButton = { if (it.key == GO) reason?.let(onSend) else onClose() },
        onClose = onClose,
        picture = {
            DealGroup(Modifier.testTag("handover.cancelSheet")) {
                DealLabel("The $them reads this")
                cancel.reasons.orEmpty().forEach {
                    ReasonChoice(it.label, reason == it.key, "handover.why.${it.key}", !busy) { reason = it.key }
                }
                if (own != null) {
                    DealLabel(own.line.removeSuffix("."), Modifier.padding(top = 6.dp))
                    own.choices.filter { it.key != null }.forEach {
                        ReasonChoice(it.label, reason == it.key, "handover.why.${it.key}", !busy) { reason = it.key }
                    }
                }
                if (told != null || hidden != null) {
                    val reads = told?.let { "${it.label}." } ?: "This was canceled."
                    DealNote("The $them reads: “$reads”", Modifier.testTag("handover.reads"))
                }
                hidden?.safety?.let { SafetyWays(it, ui.otherId, ui.other, releases = !ui.isSeller && !cancel.asksSeller) }
                DealCard(cancel.line, null, Modifier.testTag("handover.cancelLine"), tone = DealTone.Info)
                cancel.lateLine?.let { DealCard(it, null, tone = DealTone.Warn) }
            }
        },
    )
}

private const val HALF = 3
private const val LOOK_EVERY = 2_000L

/**
 * The buyer's code, for a door without a connection. The warning stands over the digits, always. They are shown from their time
 * on without asking the server, never in a screenshot or the app switcher, and the page closes when the app is put away.
 */
@Composable
internal fun CodePage(
    ui: HandoverUi,
    /** Null while the page itself can't be read. */
    way: HandoverCodeWayDto?,
    online: Boolean,
    onBack: () -> Unit,
) {
    SecureScreenEffect()
    BackHandler(onBack = onBack)
    var at by remember { mutableStateOf(Instant.now()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(LOOK_EVERY)
            at = Instant.now()
        }
    }
    val code = ui.code
    val isTime = gigInstant(code?.showFrom ?: way?.showFrom)?.let { it <= at } != false
    CarePage(title = "Your code", onBack = onBack, modifier = Modifier.testTag("handover.codePage")) {
        DealGroup {
            val warning = code?.warning?.ifBlank { null } ?: way?.warning.orEmpty()
            DealCard(warning, null, Modifier.testTag("handover.codeWarning"), tone = DealTone.Warn)
            when {
                ui.looksForCode -> DealNote("One moment…", Modifier.fillMaxWidth().padding(vertical = 28.dp), align = TextAlign.Center)
                code != null && isTime -> Digits(code.code)
                else -> {
                    val why =
                        when {
                            code != null -> way?.why ?: "It isn’t time yet."
                            ui.offer?.view?.outdated != null -> "The seller corrected something. Look at your offer again first."
                            online -> "We couldn’t load the code. Try again in a moment, or confirm on this phone."
                            else -> "The code isn’t on this phone yet. It comes as soon as you’re connected."
                        }
                    DealCard(why, null, Modifier.testTag("handover.noCode"), live = true)
                }
            }
            DealNote(
                "It works once. Nobody from Pantopus ever asks for it. If someone asks before you have it in front of you, " +
                    "don’t give it.",
            )
        }
        CareButton(
            if (way == null) "Back" else "Confirm on this phone instead",
            onBack,
            Modifier.fillMaxWidth().testTag("handover.codeBack"),
            kind = CareButtonKind.Outlined,
        )
    }
}

@Composable
private fun Digits(code: String) =
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(CARD)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, CARD)
                .padding(vertical = 26.dp, horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "${code.take(HALF)} ${code.drop(HALF)}",
            fontSize = 38.sp,
            lineHeight = 46.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 3.sp,
            maxLines = 1,
            color = PantopusColors.appText,
            // Read digit by digit.
            modifier = Modifier.semantics { contentDescription = code.toList().joinToString(" ") }.testTag("handover.digits"),
        )
    }

private val CARD = RoundedCornerShape(16.dp)
