package app.pantopus.android.ui.screens.gigs.inquiry

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.gigs.TaskBusinessDto
import app.pantopus.android.ui.components.CareButton
import app.pantopus.android.ui.components.CareButtonKind
import app.pantopus.android.ui.components.CareCard
import app.pantopus.android.ui.components.CareTextAction
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import java.util.Locale

private const val FIRST_SHOWN = 2

/** On a person's own open task: the local businesses they can ask, one at a time, and the quotes that came back. */
@Composable
fun TaskInquiryPanel(
    source: TaskInquirySource?,
    onOpenQuote: (roomId: String, messageId: String?, businessName: String) -> Unit,
    viewModel: TaskInquiryViewModel = hiltViewModel(),
    quotesModel: TaskQuotesViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val quotes by quotesModel.ui.collectAsStateWithLifecycle()
    val readQuotes = { quotesModel.load(ui.choices?.businesses.orEmpty().filter { it.sentAt != null }) }
    LifecycleResumeEffect(source) {
        quotesModel.follow(source)
        viewModel.show(source)
        onPauseOrDispose { }
    }
    LaunchedEffect(ui.reads) { if (ui.reads > 0) readQuotes() }
    if (source == null) return

    if (ui.choices != null || ui.failed) {
        CareCard(Modifier.padding(horizontal = Spacing.s5).padding(top = Spacing.s4).testTag("taskInquiry")) {
            Column(Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                if (ui.choices == null) {
                    Text("Couldn’t check local businesses.", fontSize = 15.sp, color = PantopusColors.appText)
                    CareTextAction("Try again", viewModel::load, Modifier.testTag("taskInquiry.retry"))
                } else {
                    Businesses(ui, viewModel::edit)
                    TaskQuotesButton(quotes, onOpen = { quotesModel.open(true) }, onRetry = readQuotes)
                }
            }
        }
    }
    if (ui.selected != null) TaskQuestionSheet(ui, viewModel)
    if (quotes.isOpen) {
        TaskQuotesSheet(
            ui = quotes,
            onClose = { quotesModel.open(false) },
            onOpenQuote = { room, message, name ->
                quotesModel.open(false)
                onOpenQuote(room, message, name)
            },
        )
    }
}

@Composable
private fun ColumnScope.Businesses(
    ui: TaskInquiryUi,
    onEdit: (TaskBusinessDto) -> Unit,
) {
    val choices = ui.choices ?: return
    val isClosed = choices.asking == false
    var expanded by rememberSaveable { mutableStateOf(false) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            when {
                isClosed -> "Businesses you asked"
                expanded -> "Who to ask"
                else -> "Local businesses you can ask"
            },
            fontSize = 17.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        if (choices.businesses.size > FIRST_SHOWN) {
            CareTextAction(if (expanded) "Show less" else "See all", { expanded = !expanded }, Modifier.testTag("taskInquiry.all"))
        }
    }
    InquiryNotice(ui.notice)
    if (choices.businesses.isEmpty()) {
        Text("No local business matched this task. Your task stays open.", fontSize = 15.sp, color = PantopusColors.appText)
        return
    }
    Text(
        if (isClosed) {
            "Someone has offered to do this task, so you can’t ask more businesses here. Quotes from the ones you asked stay."
        } else {
            "These businesses list ${choices.service.lowercase(Locale.US)}. Ask about availability and the full price."
        },
        fontSize = 14.sp,
        color = PantopusColors.appTextSecondary,
    )
    choices.businesses.take(if (expanded) choices.businesses.size else FIRST_SHOWN).forEach { business ->
        HorizontalDivider(color = PantopusColors.appBorder)
        BusinessRow(ui, business) { onEdit(business) }
    }
}

@Composable
private fun BusinessRow(
    ui: TaskInquiryUi,
    business: TaskBusinessDto,
    onEdit: () -> Unit,
) {
    val saved = ui.drafts[business.businessId]
    val isOut = saved?.attempt != null
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
        modifier = Modifier.testTag("taskInquiry.business"),
    ) {
        InquiryName(business, Modifier.weight(1f))
        if (business.sentAt != null && !isOut) {
            Text("Asked", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
        } else {
            val action =
                when {
                    isOut -> "Check"
                    saved != null -> "Draft"
                    else -> "Ask"
                }
            CareButton(
                action,
                onEdit,
                Modifier.testTag("taskInquiry.ask"),
                kind = CareButtonKind.Outlined,
                enabled = !ui.busy,
                saidAs = "$action ${business.name}",
            )
        }
    }
}

@Composable
internal fun InquiryName(
    business: TaskBusinessDto,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(Radii.md))
                .background(PantopusColors.appBg)
                .clearAndSetSemantics {},
            contentAlignment = Alignment.Center,
        ) {
            Text(
                business.name.take(1).uppercase(Locale.US),
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.primary700,
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
            Text(business.name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Text(standing(business), fontSize = 14.sp, color = PantopusColors.appTextSecondary)
            if (business.licenseVerified) Text("License checked", fontSize = 14.sp, color = PantopusColors.appText)
        }
    }
}

private fun standing(business: TaskBusinessDto): String {
    val rating = business.rating
    if (rating == null || business.reviewCount <= 0) return "New here · ${business.distance}"
    val reviews = if (business.reviewCount == 1) "1 review" else "${business.reviewCount} reviews"
    return "${String.format(Locale.US, "%.1f", rating)} · $reviews · ${business.distance}"
}

/** What just happened, said aloud as it changes. */
@Composable
internal fun InquiryNotice(words: String) {
    if (words.isEmpty()) return
    Text(
        words,
        fontSize = 15.sp,
        fontWeight = FontWeight.Medium,
        color = PantopusColors.appText,
        modifier = Modifier.testTag("taskInquiry.notice").semantics { liveRegion = LiveRegionMode.Polite },
    )
}
