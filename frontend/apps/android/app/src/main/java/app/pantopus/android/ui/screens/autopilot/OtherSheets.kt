package app.pantopus.android.ui.screens.autopilot

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareTile
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** What a sheet of the simpler Today stands in. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PlainSheet(
    tag: String,
    onClose: () -> Unit,
    centered: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.testTag(tag),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            horizontalAlignment = if (centered) Alignment.CenterHorizontally else Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content,
        )
    }
}

/**
 * After a few yeses, right after one (07-ui-design-spec.md, section 6): "Every weekday?", with all its terms in the
 * question: when, until when it can be skipped, the card, the most it can cost and the day it ends.
 */
@Composable
@Suppress("LongParameterList")
fun EveryWeekdaySheet(
    done: String,
    doneWords: String,
    question: String,
    terms: String,
    yes: DecisionButton,
    no: DecisionButton,
    onButton: (DecisionButton) -> Unit,
    onClose: () -> Unit,
) = PlainSheet("everyWeekday.sheet", onClose, centered = true) {
    if (!largestText) {
        Box(
            modifier = Modifier.size(58.dp).clip(CircleShape).background(PantopusColors.success),
            contentAlignment = Alignment.Center,
        ) { PantopusIconImage(PantopusIcon.Check, null, size = 28.dp, strokeWidth = 3f, tint = PantopusColors.appTextInverse) }
    }
    Text(
        done,
        fontSize = 22.sp,
        lineHeight = 28.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.4).sp,
        color = PantopusColors.appText,
        textAlign = TextAlign.Center,
        modifier = Modifier.semantics { heading() },
    )
    Text(doneWords, fontSize = 16.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary, textAlign = TextAlign.Center)
    val shape = RoundedCornerShape(18.dp)
    Column(
        modifier =
            Modifier
                .padding(top = 8.dp)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.magicBgSoft)
                .border(1.dp, PantopusColors.magicBorder, shape)
                .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (!largestText) {
                PantopusIconImage(
                    PantopusIcon.Sparkles,
                    null,
                    modifier = Modifier.padding(top = 2.dp),
                    size = 20.dp,
                    strokeWidth = 2f,
                    tint = PantopusColors.magic,
                )
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(question, fontSize = 18.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
                Text(terms, fontSize = 15.sp, lineHeight = 21.sp, color = PantopusColors.appTextSecondary)
            }
        }
        CareButton(
            yes.label,
            { onButton(yes) },
            Modifier.padding(top = 8.dp).fillMaxWidth().testTag("everyWeekday.${yes.key}"),
            kind = CareButtonKind.Filled,
        )
        QuietChoice(no, onButton, Modifier.fillMaxWidth())
    }
}

/** A permission, asked when it helps: what Pantopus would see, what it wouldn't, and that things work without it. */
@Composable
@Suppress("LongParameterList")
fun CalendarPermissionSheet(
    question: String,
    words: String,
    yes: DecisionButton,
    no: DecisionButton,
    without: String,
    onButton: (DecisionButton) -> Unit,
    onClose: () -> Unit,
) = PlainSheet("calendarPermission.sheet", onClose) {
    if (!largestText) CareTile(PantopusIcon.CalendarDays, CareTone.Sky, size = 58.dp)
    Text(
        question,
        fontSize = 23.sp,
        lineHeight = 29.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = (-0.4).sp,
        color = PantopusColors.appText,
        modifier = Modifier.padding(top = 6.dp).semantics { heading() },
    )
    Text(words, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appTextSecondary)
    CareButton(
        yes.label,
        { onButton(yes) },
        Modifier.padding(top = 8.dp).fillMaxWidth().testTag("calendarPermission.${yes.key}"),
        kind = CareButtonKind.Filled,
    )
    QuietChoice(no, onButton, Modifier.fillMaxWidth())
    Text(
        without,
        fontSize = 14.sp,
        lineHeight = 19.sp,
        color = PantopusColors.appTextSecondary,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )
}

/** The card as it will arrive: its picture and its exact words. */
@Composable
fun CardToSend(
    words: String,
    art: @Composable () -> Unit,
) {
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.warmAmberSoft)
                .border(1.dp, PantopusColors.warmAmberBorder, shape)
                .padding(14.dp)
                .testTag("decision.card"),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (!largestText) art()
        Text(words, fontSize = 16.sp, lineHeight = 23.sp, color = PantopusColors.appText, modifier = Modifier.weight(1f))
    }
}
