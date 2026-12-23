@file:Suppress("MagicNumber", "LongMethod", "TooManyFunctions")

package app.pantopus.android.ui.screens.businesses.file

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.businesses.BusinessFileLine
import app.pantopus.android.data.api.models.businesses.BusinessWebsiteChange
import app.pantopus.android.data.api.models.businesses.BusinessWebsiteCheck
import app.pantopus.android.data.api.models.businesses.displayValue
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.PantopusTextField
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAppearance
import app.pantopus.android.ui.components.closesKeyboardOnTapOrScroll
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.businesses.claim.ClaimCard
import app.pantopus.android.ui.screens.businesses.claim.ClaimDates
import app.pantopus.android.ui.screens.businesses.claim.ClaimDivider
import app.pantopus.android.ui.screens.businesses.claim.ClaimNote
import app.pantopus.android.ui.screens.businesses.claim.ClaimNoteTone
import app.pantopus.android.ui.screens.businesses.claim.ClaimSourceLine
import app.pantopus.android.ui.screens.businesses.file.BusinessFileUiState.Companion.STATUS_CONFIRMED
import app.pantopus.android.ui.screens.businesses.file.BusinessFileUiState.Companion.STATUS_FIXED
import app.pantopus.android.ui.screens.businesses.file.BusinessFileUiState.Companion.STATUS_FOUND
import app.pantopus.android.ui.screens.businesses.file.BusinessFileUiState.Companion.STATUS_HIDDEN
import app.pantopus.android.ui.screens.businesses.file.BusinessFileUiState.Companion.STATUS_MISSING
import app.pantopus.android.ui.screens.shared.content_detail.ContentDetailTopBar
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

/** Test tag on F1's root. */
const val BUSINESS_FILE_TAG: String = "businessFile"

/** F1, "Your business file", opened from the owner dashboard and from F2's notice. */
@Composable
fun BusinessFileScreen(
    onBack: () -> Unit,
    viewModel: BusinessFileViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val busyKey by viewModel.busyKey.collectAsStateWithLifecycle()
    val toast by viewModel.toast.collectAsStateWithLifecycle()
    val website by viewModel.website.collectAsStateWithLifecycle()
    val websiteWork by viewModel.websiteWork.collectAsStateWithLifecycle()
    var fixing by remember { mutableStateOf<BusinessFileLine?>(null) }
    var responding by remember { mutableStateOf<BusinessFileLine?>(null) }
    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(toast) {
        val message = toast ?: return@LaunchedEffect
        delay(toastDurationMillis(message, minimumMillis = 2_000))
        viewModel.dismissToast()
    }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg).testTag(BUSINESS_FILE_TAG)) {
        Column(Modifier.fillMaxSize()) {
            ContentDetailTopBar(title = "Business file", onBack = onBack)
            when (val current = state) {
                BusinessFileUiState.Loading -> FileLoading()
                BusinessFileUiState.Empty ->
                    EmptyState(
                        icon = PantopusIcon.FileText,
                        headline = "Nothing on file yet",
                        subcopy = "Once you prove your business, what public records and listings say about it shows here.",
                        tint = PantopusColors.businessBg,
                        accent = PantopusColors.business,
                        modifier = Modifier.padding(Spacing.s4),
                    )
                is BusinessFileUiState.Error ->
                    ErrorState(
                        message = current.message,
                        onRetry = viewModel::load,
                        modifier = Modifier.padding(Spacing.s4),
                    )
                is BusinessFileUiState.Loaded ->
                    FileLoaded(
                        state = current,
                        busyKey = busyKey,
                        actions =
                            FileActions(
                                onConfirm = viewModel::confirm,
                                onConfirmAll = viewModel::confirmAll,
                                onFix = { fixing = it },
                                onHide = viewModel::hide,
                                onUnhide = viewModel::unhide,
                                onRespond = { responding = it },
                                onUnrespond = viewModel::unrespond,
                            ),
                        websiteCard = { address ->
                            WebsiteCard(address, website, websiteWork, onCheck = viewModel::checkWebsite, onTake = viewModel::take)
                        },
                    )
            }
        }
        toast?.let {
            Toast(
                text = it,
                appearance = ToastAppearance(background = PantopusColors.appText, foreground = PantopusColors.appTextInverse),
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 48.dp, start = Spacing.s4, end = Spacing.s4),
            )
        }
    }
    responding?.let { line ->
        RespondDialog(
            line = line,
            onDismiss = { responding = null },
            onSave = { text ->
                responding = null
                viewModel.respond(line.key, text)
            },
        )
    }
    fixing?.let { line ->
        FixDialog(
            line = line,
            onDismiss = { fixing = null },
            onSave = { value ->
                fixing = null
                viewModel.fix(line.key, value)
            },
        )
    }
}

@Composable
private fun FileLoading() {
    Column(Modifier.padding(Spacing.s4), verticalArrangement = Arrangement.spacedBy(Spacing.s4)) {
        Shimmer(width = 280.dp, height = 24.dp)
        Shimmer(width = 220.dp, height = 14.dp)
        repeat(3) {
            ClaimCard {
                Column(Modifier.padding(vertical = Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                    Shimmer(width = 90.dp, height = 12.dp)
                    Shimmer(width = 200.dp, height = 18.dp)
                    Shimmer(width = 160.dp, height = 12.dp)
                }
            }
        }
    }
}

/** What a file line's buttons do. */
private data class FileActions(
    val onConfirm: (String) -> Unit,
    val onConfirmAll: (List<String>) -> Unit,
    val onFix: (BusinessFileLine) -> Unit,
    val onHide: (String) -> Unit,
    val onUnhide: (String) -> Unit,
    val onRespond: (BusinessFileLine) -> Unit,
    val onUnrespond: (String) -> Unit,
)

@Composable
private fun FileLoaded(
    state: BusinessFileUiState.Loaded,
    busyKey: String?,
    actions: FileActions,
    websiteCard: @Composable (String) -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.s4),
        verticalArrangement = Arrangement.spacedBy(Spacing.s4),
    ) {
        Text(
            "Here is what the public record says about you",
            style = PantopusTextStyle.h2,
            color = PantopusColors.appText,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            "Confirm what's right, fix what's wrong, hide what you don't want on your page." +
                if (state.needLook > 0) " ${state.needLook} of ${state.lines.size} lines still need a look." else "",
            style = PantopusTextStyle.body,
            color = PantopusColors.appTextSecondary,
        )
        if (state.official.isNotEmpty()) {
            OfficialGroup(state.official, busyKey, actions.onConfirmAll, actions.onRespond, actions.onUnrespond)
        }
        state.others.firstOrNull { it.key == "website" && it.status != STATUS_HIDDEN }
            ?.let { displayValue(it.value) }
            ?.let { websiteCard(it) }
        state.others.forEach { line ->
            LineCard(line, busy = busyKey == line.key, actions.onConfirm, actions.onFix, actions.onHide, actions.onUnhide)
        }
        ClaimNote(
            text =
                "Fixing a line changes what your page says, and it's shown as your answer. It doesn't change the state's " +
                    "record. Licence, bond and insurance lines always show what the state says.",
            tone = ClaimNoteTone.Info,
        )
    }
}

/** The business's own website, read when the owner asks: what it says differently, taken a line at a time or all at once. */
@Composable
private fun WebsiteCard(
    address: String,
    check: BusinessWebsiteCheck?,
    work: String?,
    onCheck: () -> Unit,
    onTake: (List<BusinessWebsiteChange>) -> Unit,
) {
    val domain = remember(address) { address.replace(Regex("^https?://(www\\.)?|/$", RegexOption.IGNORE_CASE), "") }
    val changes = check?.changes.orEmpty()
    ClaimCard(modifier = Modifier.testTag("businessFile.website")) {
        Text(
            "FROM YOUR WEBSITE",
            style = PantopusTextStyle.overline,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.padding(vertical = Spacing.s1).semantics { heading() },
        )
        Text(
            "See if $domain has a newer phone, email or hours, and use them here.",
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
        )
        changes.forEach { change ->
            ClaimDivider()
            Column(Modifier.padding(vertical = Spacing.s2), verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Text(change.label, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
                Text(change.found, style = PantopusTextStyle.h3, color = PantopusColors.appText)
                Text(
                    change.now?.let { "Your page says $it" } ?: "Your page has none",
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
                GhostButton(
                    title = "Use this",
                    onClick = { onTake(listOf(change)) },
                    isLoading = work == change.key,
                    isEnabled = work == null || work == change.key,
                    modifier = Modifier.fillMaxWidth().testTag("businessFile.website.${change.key}.use"),
                )
            }
        }
        check?.message?.let {
            ClaimNote(
                text = it,
                tone = if (check.read) ClaimNoteTone.Info else ClaimNoteTone.Warning,
                modifier = Modifier.padding(top = Spacing.s2),
                testTag = "businessFile.website.message",
            )
        }
        if (changes.size > 1) {
            PrimaryButton(
                title = "Use all ${changes.size}",
                onClick = { onTake(changes) },
                isLoading = work == BusinessFileViewModel.WEBSITE_ALL,
                isEnabled = work == null || work == BusinessFileViewModel.WEBSITE_ALL,
                modifier = Modifier.fillMaxWidth().padding(top = Spacing.s2).testTag("businessFile.website.useAll"),
            )
        }
        GhostButton(
            title = if (check == null) "Check your website" else "Check again",
            onClick = onCheck,
            isLoading = work == BusinessFileViewModel.WEBSITE_READ,
            isEnabled = work == null || work == BusinessFileViewModel.WEBSITE_READ,
            modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s2).testTag("businessFile.website.check"),
        )
    }
}

@Composable
private fun OfficialGroup(
    lines: List<BusinessFileLine>,
    busyKey: String?,
    onConfirmAll: (List<String>) -> Unit,
    onRespond: (BusinessFileLine) -> Unit,
    onUnrespond: (String) -> Unit,
) {
    val allConfirmed = lines.all { it.status == STATUS_CONFIRMED }
    ClaimCard(modifier = Modifier.testTag("businessFile.official")) {
        Header(title = "Licence, bond and insurance", status = if (allConfirmed) STATUS_CONFIRMED else STATUS_FOUND)
        lines.forEachIndexed { index, line ->
            if (index > 0) ClaimDivider()
            // The same tone as the public page: current, ending soon, not current.
            val (icon, tint, word) =
                when (line.state) {
                    "warn" -> Triple(PantopusIcon.Clock, PantopusColors.warning, "Ends soon")
                    "bad" -> Triple(PantopusIcon.AlertCircle, PantopusColors.error, "Not current")
                    else -> Triple(PantopusIcon.CheckCircle, PantopusColors.success, "Current")
                }
            Row(
                modifier = Modifier.padding(vertical = Spacing.s2).testTag("businessFile.trustLine.${line.state}"),
                horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
                verticalAlignment = Alignment.Top,
            ) {
                PantopusIconImage(icon = icon, contentDescription = word, size = 20.dp, tint = tint)
                Column(Modifier.weight(1f)) {
                    Text(line.label ?: line.key, style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
                    Text(
                        displayValue(line.value) ?: displayValue(line.sourceValue) ?: "—",
                        style = PantopusTextStyle.body.copy(fontWeight = FontWeight.SemiBold),
                        color = if (line.state == "bad") PantopusColors.error else PantopusColors.appText,
                    )
                    OwnerReply(line, busy = busyKey == line.key, onRespond = onRespond, onUnrespond = onUnrespond)
                }
            }
        }
        if (allConfirmed) {
            lines.mapNotNull { ClaimDates.parse(it.at) }.maxOrNull()?.let {
                Text(
                    "You confirmed these on ${ClaimDates.long(it.toString())}.",
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
        } else {
            PrimaryButton(
                title = "Confirm",
                onClick = { onConfirmAll(lines.filter { it.status != STATUS_CONFIRMED }.map { it.key }) },
                isLoading = busyKey != null && lines.any { it.key == busyKey },
                modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s2).testTag("businessFile.official.confirm"),
            )
        }
        ClaimDivider()
        ClaimSourceLine(sourceText(lines.first()), modifier = Modifier.padding(vertical = Spacing.s2))
    }
}

/** Plan rule 3: the owner may answer an official line; the answer shows under it on the public page. */
@Composable
private fun OwnerReply(
    line: BusinessFileLine,
    busy: Boolean,
    onRespond: (BusinessFileLine) -> Unit,
    onUnrespond: (String) -> Unit,
) {
    val reply = line.response?.takeIf { it.text.isNotBlank() }
    if (reply != null) {
        Text(
            listOfNotNull("Your answer", ClaimDates.short(reply.at)).joinToString(", ") + ": " + reply.text,
            style = PantopusTextStyle.small,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.padding(top = Spacing.s1).testTag("businessFile.reply.${line.key}"),
        )
    }
    if (!line.canRespond) return
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        TextButton(onClick = { onRespond(line) }, enabled = !busy, modifier = Modifier.testTag("businessFile.respond.${line.key}")) {
            Text(
                when {
                    reply != null -> "Change your answer"
                    line.state == "good" -> "Add an answer"
                    else -> "Answer this line"
                },
                color = PantopusColors.primary600,
            )
        }
        if (reply != null) {
            TextButton(
                onClick = { onUnrespond(line.key) },
                enabled = !busy,
                modifier = Modifier.testTag("businessFile.unrespond.${line.key}"),
            ) {
                Text("Remove answer", color = PantopusColors.appTextSecondary)
            }
        }
    }
}

@Composable
private fun RespondDialog(
    line: BusinessFileLine,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit,
) {
    var text by remember(line.key) { mutableStateOf(line.response?.text.orEmpty()) }
    AlertDialog(
        modifier = Modifier.closesKeyboardOnTapOrScroll(),
        onDismissRequest = onDismiss,
        title = { Text("Your answer to ${(line.label ?: line.key).lowercase()}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                PantopusTextField(
                    label = "Your answer",
                    value = text,
                    onValueChange = { text = it.take(BusinessFileViewModel.MAX_RESPONSE) },
                    fieldTestTag = "businessFile.respondField",
                )
                Text(
                    "${text.length} of ${BusinessFileViewModel.MAX_RESPONSE}. It shows under this line on your page, " +
                        "as your words with today's date. The record itself doesn't change.",
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(text) }, enabled = text.isNotBlank(), modifier = Modifier.testTag("businessFile.respondSave")) {
                Text("Save answer")
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun LineCard(
    line: BusinessFileLine,
    busy: Boolean,
    onConfirm: (String) -> Unit,
    onFix: (BusinessFileLine) -> Unit,
    onHide: (String) -> Unit,
    onUnhide: (String) -> Unit,
) {
    val value = displayValue(line.ownerValue).takeIf { line.status == STATUS_FIXED } ?: displayValue(line.value)
    ClaimCard(modifier = Modifier.testTag("businessFile.line.${line.key}")) {
        Header(title = line.label ?: line.key, status = line.status)
        when (line.status) {
            STATUS_MISSING -> {
                Text(
                    "No public record has your ${(line.label ?: line.key).lowercase()}",
                    style = PantopusTextStyle.h3,
                    color = PantopusColors.appText,
                )
                Text("Add it and your page shows it.", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
            }
            else ->
                Text(
                    value ?: "—",
                    style = PantopusTextStyle.h3,
                    // A hidden line stays readable here, greyed: it's off the page.
                    color = if (line.status == STATUS_HIDDEN) PantopusColors.appTextMuted else PantopusColors.appText,
                    modifier = Modifier.padding(vertical = Spacing.s1),
                )
        }
        if (line.status == STATUS_FIXED) {
            val was = displayValue(line.sourceValue)
            Text(
                listOfNotNull(
                    ClaimDates.long(line.at)?.let { "You changed this on $it." },
                    was?.let { "${line.sourceLabel ?: "The source"} said $it." },
                ).joinToString(" "),
                style = PantopusTextStyle.small,
                color = PantopusColors.appTextSecondary,
            )
        }
        if (line.status == STATUS_HIDDEN) {
            Text("Not on your page. Only your team sees it here.", style = PantopusTextStyle.small, color = PantopusColors.appTextSecondary)
        }
        if (line.status != STATUS_MISSING) {
            ClaimDivider()
            ClaimSourceLine(
                sourceText(line, yourAnswer = line.status == STATUS_FIXED),
                icon = if (line.official) PantopusIcon.Shield else PantopusIcon.List,
                modifier = Modifier.padding(vertical = Spacing.s2),
            )
        }
        LineActions(line, busy, onConfirm, onFix, onHide, onUnhide)
    }
}

@Composable
private fun LineActions(
    line: BusinessFileLine,
    busy: Boolean,
    onConfirm: (String) -> Unit,
    onFix: (BusinessFileLine) -> Unit,
    onHide: (String) -> Unit,
    onUnhide: (String) -> Unit,
) {
    val label = (line.label ?: line.key).lowercase()
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2), modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s2)) {
        when (line.status) {
            STATUS_HIDDEN ->
                GhostButton(title = "Show it again", onClick = {
                    onUnhide(line.key)
                }, isLoading = busy, modifier = Modifier.weight(1f).testTag("businessFile.unhide"))
            STATUS_MISSING ->
                if (line.canFix) {
                    PrimaryButton(title = "Add your $label", onClick = {
                        onFix(line)
                    }, isLoading = busy, modifier = Modifier.weight(1f).testTag("businessFile.add"))
                }
            else -> {
                if (line.status != STATUS_CONFIRMED && line.status != STATUS_FIXED) {
                    PrimaryButton(title = "Confirm", onClick = {
                        onConfirm(line.key)
                    }, isLoading = busy, modifier = Modifier.weight(1f).testTag("businessFile.confirm"))
                }
                if (line.canFix) {
                    GhostButton(
                        title = if (line.status == STATUS_FIXED) "Fix again" else "Fix",
                        onClick = { onFix(line) },
                        isEnabled = !busy,
                        modifier = Modifier.weight(1f).testTag("businessFile.fix"),
                    )
                }
                if (line.canHide) {
                    GhostButton(
                        title = "Hide",
                        onClick = { onHide(line.key) },
                        isEnabled = !busy,
                        modifier = Modifier.weight(1f).testTag("businessFile.hide"),
                    )
                }
            }
        }
    }
}

@Composable
private fun Header(
    title: String,
    status: String?,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            title.uppercase(),
            style = PantopusTextStyle.overline,
            color = PantopusColors.appTextSecondary,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        StatusChip(status)
    }
}

@Composable
private fun StatusChip(status: String?) {
    val chip =
        when (status) {
            STATUS_CONFIRMED -> Quad("Confirmed", PantopusColors.successBg, PantopusColors.success, PantopusIcon.Check)
            STATUS_FIXED -> Quad("Fixed by you", PantopusColors.businessBg, PantopusColors.business, null)
            STATUS_MISSING -> Quad("None found", PantopusColors.warningBg, PantopusColors.warning, null)
            STATUS_HIDDEN -> Quad("Hidden", PantopusColors.appSurfaceSunken, PantopusColors.appTextSecondary, PantopusIcon.EyeOff)
            else -> Quad("Found", PantopusColors.appSurfaceSunken, PantopusColors.appTextSecondary, null)
        }
    Row(
        modifier = Modifier.clip(RoundedCornerShape(Radii.pill)).background(chip.bg).padding(horizontal = Spacing.s2, vertical = 3.dp),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        chip.icon?.let { PantopusIconImage(icon = it, contentDescription = null, size = 12.dp, tint = chip.fg) }
        Text(chip.text, style = PantopusTextStyle.caption.copy(fontWeight = FontWeight.SemiBold), color = chip.fg)
    }
}

private data class Quad(
    val text: String,
    val bg: androidx.compose.ui.graphics.Color,
    val fg: androidx.compose.ui.graphics.Color,
    val icon: PantopusIcon?,
)

/** "Washington L&I · checked Nov 11, 2026"; "Business listing · read Oct 2026 · your page shows your answer". */
private fun sourceText(
    line: BusinessFileLine,
    yourAnswer: Boolean = false,
): String? {
    val date = ClaimDates.long(line.checkedOn)?.let { if (line.official) "checked $it" else "read ${ClaimDates.monthYear(line.checkedOn)}" }
    return listOfNotNull(line.sourceLabel, date, "your page shows your answer".takeIf { yourAnswer })
        .joinToString(" · ")
        .takeIf { it.isNotBlank() }
}

@Composable
private fun FixDialog(
    line: BusinessFileLine,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit,
) {
    var value by remember(line.key) {
        mutableStateOf(displayValue(line.ownerValue) ?: displayValue(line.value).orEmpty())
    }
    AlertDialog(
        modifier = Modifier.closesKeyboardOnTapOrScroll(),
        onDismissRequest = onDismiss,
        title = {
            val label = (line.label ?: line.key).lowercase()
            Text(if (line.status == STATUS_MISSING) "Add your $label" else "Fix $label")
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                PantopusTextField(
                    label = line.label ?: line.key,
                    value = value,
                    onValueChange = { value = it },
                    fieldTestTag = "businessFile.fixField",
                )
                Text(
                    "Your page shows your answer. The ${line.sourceLabel ?: "source"}'s record doesn't change.",
                    style = PantopusTextStyle.small,
                    color = PantopusColors.appTextSecondary,
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(value) },
                enabled = value.isNotBlank(),
                modifier = Modifier.testTag("businessFile.fixSave"),
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
