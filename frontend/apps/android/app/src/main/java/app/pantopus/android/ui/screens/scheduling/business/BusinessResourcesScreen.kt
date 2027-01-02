package app.pantopus.android.ui.screens.scheduling.business

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.scheduling.BusinessResourceDto
import app.pantopus.android.data.api.models.scheduling.BusinessResourceListDto
import app.pantopus.android.ui.components.EmptyState
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

/** "Rooms & equipment": what the business has only so many of, by place, from its booking settings. */
@Composable
fun BusinessResourcesScreen(
    onBack: () -> Unit,
    onNavigate: (route: String) -> Unit,
    viewModel: BusinessResourcesViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.load() }
    LaunchedEffect(ui.notice) {
        ui.notice?.let {
            delay(toastDurationMillis(it))
            viewModel.noticeShown()
        }
    }
    Box(modifier = Modifier.fillMaxSize().background(PantopusColors.appBg)) {
        Column(modifier = Modifier.fillMaxSize()) {
            BizTopBar(title = "Rooms & equipment", onBack = onBack)
            val list = ui.list
            val error = ui.error
            when {
                list != null -> ResourceList(list, onOpen = viewModel::open, onAdd = viewModel::add)
                error != null -> ErrorState(message = error, modifier = Modifier.fillMaxSize(), onRetry = viewModel::load)
                else ->
                    Shimmer(
                        width = 360.dp,
                        height = 176.dp,
                        cornerRadius = Radii.xl,
                        modifier = Modifier.fillMaxWidth().padding(Spacing.s3),
                    )
            }
        }
        ui.notice?.let {
            Toast(ToastMessage(it, ToastKind.Success), Modifier.align(Alignment.BottomCenter).padding(bottom = Spacing.s8))
        }
    }
    val list = ui.list
    val draft = ui.draft
    if (list != null && draft != null) BusinessResourceSheet(list, draft, viewModel, onNavigate)
}

@Composable
private fun ResourceList(
    list: BusinessResourceListDto,
    onOpen: (BusinessResourceDto) -> Unit,
    onAdd: () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(Spacing.s3)
                .testTag("resources.list"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            text =
                "List what you have only so many of. Then choose it under “What it needs” in a service, and people see only " +
                    "the times it is free. Customers never see this list.",
            color = PantopusColors.appTextSecondary,
            fontSize = 12.5.sp,
            modifier = Modifier.padding(horizontal = Spacing.s1),
        )
        if (list.resources.isEmpty()) {
            EmptyState(
                icon = PantopusIcon.DoorOpen,
                headline = "Nothing listed yet",
                subcopy = "A treatment room, three chairs, one carpet cleaner: whatever two visits can’t use at once.",
                modifier = Modifier.fillMaxWidth(),
            )
        }
        list.byPlace().forEach { (title, things) ->
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
                BizOverline(title)
                BizCard {
                    things.forEachIndexed { index, one ->
                        if (index > 0) BizRowDivider()
                        ResourceRow(one, onClick = { onOpen(one) }.takeIf { list.canChange })
                    }
                }
            }
        }
        if (list.canChange) {
            PrimaryButton(
                title = "Add a room or equipment",
                onClick = onAdd,
                modifier = Modifier.fillMaxWidth().testTag("resources.add"),
            )
        } else {
            BizLockNote("Your role can see this but not change it.")
        }
    }
}

/** By place, in the business's own order; one at a place that is closed now still shows, at the end. */
private fun BusinessResourceListDto.byPlace(): List<Pair<String, List<BusinessResourceDto>>> {
    val open = places.map { place -> place.name to resources.filter { it.locationId == place.id } }
    val closed = "At a place you closed" to resources.filter { one -> places.none { it.id == one.locationId } }
    val shown = (open + closed).filter { it.second.isNotEmpty() }
    return if (shown.size > 1 || places.size > 1) shown else shown.map { "What you have" to it.second }
}

@Composable
private fun ResourceRow(
    one: BusinessResourceDto,
    onClick: (() -> Unit)?,
) {
    val needed = one.neededBy.joinToString(", ") { it.name }
    SettingsLikeRow(
        icon = iconOf(one.kind),
        label = if (one.count > 1) "${one.name} × ${one.count}" else one.name,
        sub = if (needed.isEmpty()) "No service needs it yet" else "For $needed",
        onClick = onClick,
        modifier = Modifier.testTag("resources.${one.id}"),
    )
}

@Composable
private fun SettingsLikeRow(
    icon: PantopusIcon,
    label: String,
    sub: String,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier =
            modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .then(if (onClick == null) Modifier else Modifier.clickable(onClick = onClick))
                .padding(vertical = Spacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(
            modifier = Modifier.size(32.dp).clip(RoundedCornerShape(Radii.md)).background(bizAccentBg),
            contentAlignment = Alignment.Center,
        ) {
            PantopusIconImage(icon = icon, contentDescription = null, size = 16.dp, tint = bizAccent)
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(text = label, color = PantopusColors.appText, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Text(text = sub, color = PantopusColors.appTextSecondary, fontSize = 12.sp)
        }
        if (onClick != null) BizChevron()
    }
}

/** The way to the list from the business's booking settings; it shows once the list was read, for the whole team. */
@Composable
internal fun BusinessResourcesRow(
    onNavigate: (route: String) -> Unit,
    viewModel: BusinessResourcesViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.load() }
    val list = ui.list ?: return
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s2)) {
        BizOverline("What services need")
        BizCard {
            SettingsLikeRow(
                icon = PantopusIcon.DoorOpen,
                label = "Rooms & equipment",
                sub = list.resources.joinToString(", ") { it.name }.ifEmpty { "Rooms, chairs or tools you have only so many of" },
                onClick = { onNavigate(viewModel.listRoute()) },
                modifier = Modifier.testTag("bookingSettings.resources"),
            )
        }
    }
}

private fun iconOf(kind: String): PantopusIcon =
    when (kind) {
        "room" -> PantopusIcon.DoorOpen
        "bay" -> PantopusIcon.Warehouse
        "vehicle" -> PantopusIcon.Car
        else -> PantopusIcon.Wrench
    }
