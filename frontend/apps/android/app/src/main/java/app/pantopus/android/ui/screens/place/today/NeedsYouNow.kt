package app.pantopus.android.ui.screens.place.today

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareButtons
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareSectionTitle
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.components.CareTile
import app.pantopus.android.ui.components.CareTone
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.largestText
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage

/** A button on the item that leads. */
data class NeedsYouButtonUi(
    val key: String,
    val label: String,
    /** "Yes, do it"; anything else is quiet. */
    val filled: Boolean = false,
    val busy: Boolean = false,
    val enabled: Boolean = true,
    val onClick: () -> Unit,
)

/** The one thing that needs the person now. */
data class NeedsYouLeadUi(
    val id: String,
    val type: String,
    val icon: PantopusIcon,
    val tone: CareTone,
    val title: String,
    val subtitle: String?,
    /** What a deadline or doing nothing means: "By 7:40". */
    val line: String?,
    val buttons: List<NeedsYouButtonUi>,
    /** A tap on its words opens the thing itself, whichever buttons it has: "Still coming?" opens its plan. */
    val onOpen: (() -> Unit)? = null,
)

/** "2 more, next by 7:40", and the page it opens. */
data class NeedsYouMoreUi(
    val words: String,
    val onOpen: () -> Unit,
)

/** What stands under the Ask bar (`taken_care_of`): one thing, nothing, or an honest "we couldn't check". */
sealed interface NeedsYouNowUi {
    /** Nothing has answered yet: the card's shape. */
    data object Loading : NeedsYouNowUi

    data class Lead(
        val item: NeedsYouLeadUi,
        val more: NeedsYouMoreUi?,
        /** One source didn't answer: said under the card, never hidden behind the item that did. */
        val unchecked: NeedsYouUncheckedUi? = null,
    ) : NeedsYouNowUi

    /** Everything answered and nothing waits: the only case that may say so. */
    data class Quiet(
        val title: String,
        val words: String?,
    ) : NeedsYouNowUi

    /** All that waits is something only another device opens. */
    data class Elsewhere(
        val words: String,
    ) : NeedsYouNowUi

    data class Unchecked(
        val notice: NeedsYouUncheckedUi,
    ) : NeedsYouNowUi
}

data class NeedsYouUncheckedUi(
    val title: String,
    val words: String?,
    val retry: String,
    val retrying: Boolean,
    val onRetry: () -> Unit,
)

/** Needs you, one thing at a time (founder, 2026-12-24). */
@Composable
fun NeedsYouNow(
    ui: NeedsYouNowUi,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxWidth().testTag("needsYou.now"), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        when (ui) {
            NeedsYouNowUi.Loading -> NeedsYouPlaceholder()
            is NeedsYouNowUi.Lead -> {
                // At the largest text the item itself comes first; its title says what the heading would.
                if (!largestText) CareSectionTitle("Needs you")
                NeedsYouLeadCard(ui.item, ui.more, ui.unchecked)
            }
            is NeedsYouNowUi.Quiet -> NeedsYouAllSet(ui)
            is NeedsYouNowUi.Elsewhere -> {
                CareSectionTitle("Needs you")
                CareCard(modifier = Modifier.testTag("needsYou.elsewhere")) {
                    Text(ui.words, fontSize = 16.sp, lineHeight = 22.sp, color = PantopusColors.appText, modifier = Modifier.padding(16.dp))
                }
            }
            is NeedsYouNowUi.Unchecked -> {
                CareSectionTitle("Needs you")
                NeedsYouUncheckedCard(ui.notice)
            }
        }
    }
}

@Composable
private fun NeedsYouLeadCard(
    item: NeedsYouLeadUi,
    more: NeedsYouMoreUi?,
    unchecked: NeedsYouUncheckedUi?,
) {
    CareCard(modifier = Modifier.testTag("needsYou.lead")) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .then(item.onOpen?.let { Modifier.clickable(role = Role.Button, onClickLabel = "Open it", onClick = it) } ?: Modifier)
                        .semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(13.dp),
            ) {
                if (!largestText) CareTile(item.icon, item.tone, size = 46.dp)
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(
                        item.title,
                        fontSize = 20.sp,
                        lineHeight = 25.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.3).sp,
                        color = PantopusColors.appText,
                        modifier = Modifier.testTag("needsYou.lead.title"),
                    )
                    item.subtitle?.takeIf { it.isNotBlank() }?.let {
                        Text(it, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary)
                    }
                    item.line?.takeIf { it.isNotBlank() }?.let {
                        Text(
                            it,
                            fontSize = 15.sp,
                            lineHeight = 20.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = PantopusColors.warning,
                            modifier = Modifier.padding(top = 2.dp),
                        )
                    }
                }
            }
            if (item.buttons.isNotEmpty()) {
                CareButtons(
                    item.buttons.map { button ->
                        { place ->
                            CareButton(
                                button.label,
                                button.onClick,
                                place.testTag("needsYou.action.${button.key}"),
                                kind = if (button.filled) CareButtonKind.Filled else CareButtonKind.Quiet,
                                enabled = button.enabled,
                                busy = button.busy,
                            )
                        }
                    },
                )
            }
        }
        more?.let { NeedsYouMoreRow(it) }
        unchecked?.let { NeedsYouUncheckedRow(it) }
    }
}

/** "We couldn't check everything.", small, under what did answer. */
@Composable
private fun NeedsYouUncheckedRow(notice: NeedsYouUncheckedUi) {
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
    NeedsYouUncheckedLine(notice, Modifier.padding(start = 16.dp, end = 12.dp))
}

@Composable
fun NeedsYouUncheckedLine(
    notice: NeedsYouUncheckedUi,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth().testTag("needsYou.uncheckedRow"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            notice.title,
            fontSize = 14.sp,
            lineHeight = 19.sp,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.weight(1f).padding(vertical = 10.dp),
        )
        CareTextAction(notice.retry, notice.onRetry, Modifier.testTag("needsYou.retry"), enabled = !notice.retrying)
    }
}

@Composable
private fun NeedsYouMoreRow(more: NeedsYouMoreUi) {
    Box(modifier = Modifier.fillMaxWidth().height(1.dp).background(PantopusColors.appBorder))
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClickLabel = "Show everything that needs you", onClick = more.onOpen)
                .heightIn(min = 48.dp)
                .padding(horizontal = 16.dp, vertical = 10.dp)
                .testTag("needsYou.more"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            more.words,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

@Composable
private fun NeedsYouAllSet(ui: NeedsYouNowUi.Quiet) {
    CareCard(modifier = Modifier.testTag("needsYou.quiet")) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(16.dp).semantics(mergeDescendants = true) {},
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(13.dp),
        ) {
            if (!largestText) {
                Box(
                    modifier =
                        Modifier
                            .size(46.dp)
                            .clip(CircleShape)
                            .background(PantopusColors.successBg)
                            .border(1.dp, PantopusColors.successLight, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    PantopusIconImage(PantopusIcon.Check, null, size = 22.dp, strokeWidth = 2.5f, tint = PantopusColors.success)
                }
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    ui.title,
                    fontSize = 20.sp,
                    lineHeight = 25.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = (-0.3).sp,
                    color = PantopusColors.appText,
                )
                ui.words?.let { Text(it, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary) }
            }
        }
    }
}

/** Something didn't answer: it says so and offers to look again, and never "You're all set". */
@Composable
fun NeedsYouUncheckedCard(
    notice: NeedsYouUncheckedUi,
    modifier: Modifier = Modifier,
) {
    val words: @Composable (Modifier) -> Unit = { place ->
        Column(modifier = place.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(notice.title, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, color = PantopusColors.appText)
            notice.words?.let { Text(it, fontSize = 15.sp, lineHeight = 20.sp, color = PantopusColors.appTextSecondary) }
        }
    }
    val retry: @Composable (Modifier) -> Unit = { place ->
        CareButton(notice.retry, notice.onRetry, place.testTag("needsYou.retry"), busy = notice.retrying)
    }
    CareCard(modifier = modifier.testTag("needsYou.unchecked")) {
        if (largestText) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                words(Modifier.fillMaxWidth())
                retry(Modifier.fillMaxWidth())
            }
        } else {
            Row(
                modifier = Modifier.padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                words(Modifier.weight(1f))
                retry(Modifier)
            }
        }
    }
}

/** The card's shape while the first answer is on its way. */
@Composable
private fun NeedsYouPlaceholder() {
    Column(
        modifier = Modifier.fillMaxWidth().testTag("needsYou.loading"),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Shimmer(width = 92.dp, height = 18.dp, cornerRadius = 8.dp, modifier = Modifier.padding(start = 2.dp))
        CareCard {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(13.dp), verticalAlignment = Alignment.CenterVertically) {
                    Shimmer(width = 46.dp, height = 46.dp, cornerRadius = 13.dp)
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Shimmer(width = 200.dp, height = 18.dp, cornerRadius = 8.dp)
                        Shimmer(width = 140.dp, height = 14.dp, cornerRadius = 7.dp)
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    repeat(2) {
                        Box(
                            Modifier
                                .weight(1f)
                                .height(50.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(PantopusColors.appSurfaceSunken),
                        )
                    }
                }
            }
        }
    }
}

/** "Pantopus is taking care of 3 things": the way to the page that lists them. */
@Composable
fun TakingCareLine(
    words: String,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .clickable(role = Role.Button, onClick = onOpen)
                .heightIn(min = 48.dp)
                .padding(horizontal = 4.dp, vertical = 8.dp)
                .testTag("today.takingCare"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        PantopusIconImage(PantopusIcon.Sparkles, null, size = 18.dp, strokeWidth = 2f, tint = PantopusColors.magic)
        Text(
            words,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.weight(1f),
        )
        PantopusIconImage(PantopusIcon.ChevronRight, null, size = 18.dp, tint = PantopusColors.appTextMuted)
    }
}

/** "Updating. This is from 6:58 AM.": a refresh that takes more than a moment says how old the page is. */
@Composable
fun UpdatingLine(
    words: String,
    modifier: Modifier = Modifier,
    /** A read is running; offline nothing is, so nothing turns. */
    turning: Boolean = true,
) {
    Row(
        modifier = modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }.testTag("care.updating"),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (turning) {
            CircularProgressIndicator(color = PantopusColors.appTextMuted, strokeWidth = 2.dp, modifier = Modifier.size(14.dp))
        } else {
            PantopusIconImage(PantopusIcon.WifiOff, null, size = 15.dp, strokeWidth = 2f, tint = PantopusColors.appTextSecondary)
        }
        Text(words, fontSize = 14.sp, lineHeight = 19.sp, fontWeight = FontWeight.Medium, color = PantopusColors.appTextSecondary)
    }
}

/** Made-up content, for the previews only. */
private val PREVIEW_LEAD =
    NeedsYouNowUi.Lead(
        NeedsYouLeadUi(
            id = "1",
            type = "task_assigned",
            icon = PantopusIcon.ListChecks,
            tone = CareTone.Sky,
            title = "Put out Sam's sports bag",
            subtitle = "By the door",
            line = "By 7:40",
            buttons = listOf(NeedsYouButtonUi("done", "Done") {}, NeedsYouButtonUi("open", "Open") {}),
        ),
        NeedsYouMoreUi("2 more, next by 7:40") {},
    )

@Preview(showBackground = true, widthDp = 412, backgroundColor = 0xFFF6F7F9)
@Preview(showBackground = true, widthDp = 412, backgroundColor = 0xFFF6F7F9, fontScale = 2f)
@Composable
private fun NeedsYouNowPreview() {
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        TodayAskBar(onAsk = {})
        NeedsYouNow(PREVIEW_LEAD)
        TakingCareLine("Pantopus is taking care of 3 things", {})
        NeedsYouNow(NeedsYouNowUi.Quiet("You're all set.", "Enjoy your afternoon."))
        NeedsYouNow(
            NeedsYouNowUi.Unchecked(NeedsYouUncheckedUi("We couldn't check what needs you", "Something may be waiting.", "Try again", false) {}),
        )
    }
}
