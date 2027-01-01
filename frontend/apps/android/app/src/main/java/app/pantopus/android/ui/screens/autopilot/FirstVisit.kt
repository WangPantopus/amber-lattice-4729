package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareRow
import app.pantopus.android.ui.components.CareRows
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.wordyLabels
import app.pantopus.android.ui.screens.place.today.TODAY_ASK_WORDS
import app.pantopus.android.ui.screens.place.today.TodayAskBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon

/** One of the first visit's four ways to begin. */
data class FirstVisitChoice(
    val key: String,
    val icon: PantopusIcon,
    val tone: CareTone,
    val label: String,
)

/**
 * The first visit (07-ui-design-spec.md, section 4): the Ask bar's own question, large, with four ways to answer it and
 * the person's own words below. No weather and no place until they have said where they are.
 */
@Composable
fun FirstVisitQuestion(
    choices: List<FirstVisitChoice>,
    onChoice: (FirstVisitChoice) -> Unit,
    onAsk: () -> Unit,
    modifier: Modifier = Modifier,
    /** The choice just tapped, until there is something to show for it. */
    opening: String? = null,
    /** Right under the Ask bar. */
    underAsk: @Composable () -> Unit = {},
) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(
            TODAY_ASK_WORDS,
            fontSize = 28.sp,
            lineHeight = 33.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.7).sp,
            color = PantopusColors.appText,
            modifier = Modifier.padding(horizontal = 2.dp).padding(top = 6.dp).semantics { heading() },
        )
        CareRows(choices) { choice ->
            CareRow(
                choice.icon,
                choice.tone,
                choice.label,
                null,
                { onChoice(choice) },
                Modifier.padding(vertical = 3.dp).testTag("firstVisit.${choice.key}"),
                trailing = if (opening == choice.key) ({ ChoiceOpening() }) else null,
            )
        }
        TodayAskBar(onAsk, words = "Or say it in your own words")
        underAsk()
    }
}

/** In the arrow's place while a choice opens. */
@Composable
internal fun ChoiceOpening() =
    CircularProgressIndicator(
        color = PantopusColors.appTextMuted,
        strokeWidth = 2.dp,
        modifier = Modifier.size(16.dp).testTag("firstVisit.opening"),
    )

/** "Where are you?", asked only when the answer needs it, and what happens to what they say. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WhereAreYouSheet(
    onUseLocation: () -> Unit,
    onTypePlace: () -> Unit,
    onClose: () -> Unit,
    locating: Boolean = false,
) {
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.testTag("firstVisit.where"),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    "Where are you?",
                    fontSize = 22.sp,
                    lineHeight = 28.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.4).sp,
                    color = PantopusColors.appText,
                    modifier = Modifier.semantics { heading() },
                )
                Text("So we can find something close.", fontSize = 16.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary)
            }
            CareButton(
                if (locating) "Finding you…" else "Use my location",
                onUseLocation,
                Modifier.fillMaxWidth().testTag("firstVisit.where.useLocation"),
                kind = CareButtonKind.Filled,
                busy = locating,
                icon = PantopusIcon.Navigation,
            )
            CareButton(
                "Type a place",
                onTypePlace,
                Modifier.fillMaxWidth().testTag("firstVisit.where.typePlace"),
                kind = CareButtonKind.Outlined,
            )
            Text(
                "Used for this answer, then forgotten.",
                fontSize = 14.sp,
                lineHeight = 19.sp,
                color = PantopusColors.appTextSecondary,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 8.dp),
            )
        }
    }
}

/** One answer, never a list: what it is, how long and how much, and the next idea one tap away. */
data class OneAnswerUi(
    val title: String,
    val words: String,
    /** Null when there is nothing to open. */
    val go: String? = "Take me there",
    /** Null when there isn't another one. */
    val another: DecisionButton? = DecisionButton("Another idea", "another"),
    /** Quiet, under the two: "See their page", "Order from them". */
    val more: List<DecisionButton> = emptyList(),
    val known: KnownFacts = KnownFacts(),
    /** What a tap on its words opens. */
    val onOpen: (() -> Unit)? = null,
)

@Composable
fun OneAnswerCard(
    ui: OneAnswerUi,
    onGo: () -> Unit,
    onAnother: () -> Unit,
    modifier: Modifier = Modifier,
    /** The way there, drawn over a map, or a picture of its kind; null at the largest text, where words come first. */
    map: (@Composable () -> Unit)? = null,
    onMore: (DecisionButton) -> Unit = {},
    /** Between the words and the buttons: looking for the next one, or why that didn't work. */
    status: (@Composable () -> Unit)? = null,
) {
    CareCard(modifier.testTag("oneAnswer.card")) {
        map?.invoke()
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                ui.title,
                fontSize = 23.sp,
                lineHeight = 29.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.4).sp,
                color = PantopusColors.appText,
                modifier = Modifier.opens(ui.onOpen).testTag("oneAnswer.title"),
            )
            Text(ui.words, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appTextSecondary)
            KnownFactsLines(ui.known)
            status?.invoke()
            CareButtons(
                listOfNotNull(
                    ui.go?.let { label ->
                        { place -> CareButton(label, onGo, place.testTag("oneAnswer.go"), kind = CareButtonKind.Filled) }
                    },
                    ui.another?.let { button ->
                        { place ->
                            CareButton(
                                button.label,
                                onAnother,
                                place.testTag("oneAnswer.another"),
                                enabled = button.enabled,
                                busy = button.busy,
                            )
                        }
                    },
                ),
                Modifier.padding(top = 12.dp),
                wordy = wordyLabels(listOfNotNull(ui.go, ui.another?.label)),
            )
            ui.more.forEach { QuietChoice(it, onMore, Modifier.fillMaxWidth()) }
        }
    }
}
