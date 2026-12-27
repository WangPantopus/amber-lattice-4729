@file:Suppress("MagicNumber", "PackageNaming", "LongMethod")
@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package app.pantopus.android.ui.screens.marketplace

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.listings.SavedItemSearchDto
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastAction
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.saved.SavedDoor
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing

/**
 * "Save this search" under the chips, once there is something to look for. A search saved before says so; both open the
 * same sheet. Mirrors iOS `SaveSearchRow`.
 */
@Composable
internal fun SaveSearchRow(viewModel: MarketplaceViewModel) {
    val search by viewModel.search.collectAsStateWithLifecycle()
    val area by viewModel.area.collectAsStateWithLifecycle()
    val all by viewModel.savedSearches.all.collectAsStateWithLifecycle()
    var open by rememberSaveable { mutableStateOf(false) }
    val shown = search ?: return
    val around = area ?: return
    val saved = all.firstOrNull(shown::isSame)
    val shape = RoundedCornerShape(Radii.pill)

    Row(
        modifier = Modifier.fillMaxWidth().padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            modifier =
                Modifier
                    .clip(shape)
                    .background(if (saved != null) PantopusColors.primary50 else PantopusColors.appSurface)
                    .border(1.dp, if (saved != null) PantopusColors.primary600 else PantopusColors.appBorder, shape)
                    .clickable(role = Role.Button) {
                        viewModel.savedSearches.forgetProblem()
                        open = true
                    }.padding(horizontal = 14.dp)
                    .heightIn(min = 36.dp)
                    .testTag("marketplaceSaveSearch"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            PantopusIconImage(
                icon = if (saved != null) PantopusIcon.Bookmark else PantopusIcon.BookmarkOutline,
                contentDescription = null,
                size = 15.dp,
                tint = PantopusColors.primary600,
            )
            Text(
                text = if (saved != null) "Search saved" else "Save this search",
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.primary600,
            )
        }
    }
    if (open) {
        SaveSearchSheet(
            search = shown,
            saved = saved,
            area = around,
            radiusMiles = viewModel.radiusMiles,
            searches = viewModel.savedSearches,
            onDismiss = { open = false },
        )
    }
}

/** Beside "Save this search": the same words, looked for until one fits. */
@Composable
internal fun FindItemRow(
    viewModel: MarketplaceViewModel,
    onFindItem: (query: String, category: String?) -> Unit,
) {
    val search by viewModel.search.collectAsStateWithLifecycle()
    MarketplaceWay("Find it for me", PantopusIcon.Sparkles, "marketplace.findItem") {
        onFindItem(search?.words.orEmpty(), search?.filters?.category)
    }
}

/** Under the search box: a way on in one line. */
@Composable
internal fun MarketplaceWay(
    label: String,
    icon: PantopusIcon,
    tag: String,
    onOpen: () -> Unit,
) = Row(
    modifier =
        Modifier
            .padding(horizontal = Spacing.s4)
            .clip(RoundedCornerShape(Radii.pill))
            .clickable(role = Role.Button, onClick = onOpen)
            .heightIn(min = 44.dp)
            .padding(vertical = Spacing.s2)
            .testTag(tag),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(6.dp),
) {
    PantopusIconImage(icon = icon, contentDescription = null, size = 15.dp, tint = PantopusColors.primary600)
    Text(text = label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
}

/** How far to look, and whether to tell of new items; for a saved search also Delete. */
@Composable
private fun SaveSearchSheet(
    search: ItemSearch,
    saved: SavedItemSearchDto?,
    area: SearchArea,
    radiusMiles: Double,
    searches: SavedItemSearches,
    onDismiss: () -> Unit,
) {
    val busy by searches.busy.collectAsStateWithLifecycle()
    val problem by searches.problem.collectAsStateWithLifecycle()
    var miles by rememberSaveable { mutableDoubleStateOf(saved?.radiusMiles ?: SearchDistance.nearest(radiusMiles)) }
    var tells by rememberSaveable { mutableStateOf(saved?.notify ?: true) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appSurface,
        modifier = Modifier.testTag("saveSearchSheet"),
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(start = Spacing.s5, end = Spacing.s5, bottom = Spacing.s5),
        ) {
            Text(
                text = if (saved != null) "Saved search" else "Save this search",
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            Text(
                text = search.inWords(),
                fontSize = 14.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(top = Spacing.s1).testTag("saveSearchWords"),
            )
            Distances(miles = miles, onPick = { miles = it })
            Text(
                text =
                    "Within ${SearchDistance.words(miles)} miles of ${area.name ?: "where you are now"}." +
                        if (saved != null && area.isElsewhere(saved)) " It looks around another area now; saving moves it here." else "",
                fontSize = 14.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(top = Spacing.s2).testTag("saveSearchArea"),
            )
            HorizontalDivider(color = PantopusColors.appBorderSubtle, modifier = Modifier.padding(vertical = Spacing.s4))
            Alerts(on = tells, onChange = { tells = it })
            problem?.let {
                Text(
                    text = it,
                    fontSize = 14.sp,
                    color = PantopusColors.error,
                    modifier = Modifier.padding(top = Spacing.s4).testTag("saveSearchProblem"),
                )
            }
            PrimaryButton(
                title = if (saved != null) "Save changes" else "Save search",
                onClick = { searches.save(search, area, miles, tells, onDismiss) },
                isLoading = busy,
                modifier = Modifier.padding(top = Spacing.s5).testTag("saveSearchSubmit"),
            )
            if (saved != null) {
                Box(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .padding(top = Spacing.s2)
                            .clip(RoundedCornerShape(Radii.lg))
                            .clickable(enabled = !busy, role = Role.Button) { searches.delete(saved.id, onDismiss) }
                            .heightIn(min = 48.dp)
                            .testTag("saveSearchDelete"),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "Delete this search",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = PantopusColors.error,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}

@Composable
private fun Distances(
    miles: Double,
    onPick: (Double) -> Unit,
) {
    Text(
        text = "How far to look",
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold,
        color = PantopusColors.appText,
        modifier = Modifier.padding(top = Spacing.s4, bottom = Spacing.s2),
    )
    FlowRow(
        modifier = Modifier.fillMaxWidth().selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        (SearchDistance.offered + miles).distinct().sorted().forEach { distance ->
            val picked = distance == miles
            Box(
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(Radii.pill))
                        .background(if (picked) PantopusColors.primary600 else PantopusColors.appSurface)
                        .border(1.dp, if (picked) Color.Transparent else PantopusColors.appBorder, RoundedCornerShape(Radii.pill))
                        .selectable(selected = picked, role = Role.RadioButton) { onPick(distance) }
                        .padding(horizontal = Spacing.s4)
                        .heightIn(min = 44.dp)
                        .testTag("saveSearchDistance_${SearchDistance.words(distance)}"),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "${SearchDistance.words(distance)} mi",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (picked) PantopusColors.appTextInverse else PantopusColors.appTextStrong,
                    modifier = Modifier.semantics { contentDescription = "${SearchDistance.words(distance)} miles" },
                )
            }
        }
    }
}

@Composable
private fun Alerts(
    on: Boolean,
    onChange: (Boolean) -> Unit,
) {
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .toggleable(value = on, role = Role.Switch, onValueChange = onChange)
                .testTag("saveSearchAlerts"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(text = "Tell me about new items", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appText)
            Text(
                text = "A notification when somebody posts a match in this distance.",
                fontSize = 14.sp,
                color = PantopusColors.appTextSecondary,
            )
        }
        Switch(
            checked = on,
            onCheckedChange = null,
            colors = SwitchDefaults.colors(checkedTrackColor = PantopusColors.primary600, checkedThumbColor = Color.White),
        )
    }
}

/** What only a saved search is narrowed by, before the category chips; a tap takes it off. */
@Composable
internal fun ExtrasChip(
    text: String,
    onClear: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .clip(RoundedCornerShape(Radii.pill))
                .background(PantopusColors.primary600)
                .clickable(onClickLabel = "Remove this filter", role = Role.Button, onClick = onClear)
                .padding(horizontal = 14.dp)
                .heightIn(min = 28.dp)
                .testTag("marketplaceExtras"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(text = text, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.appTextInverse)
        PantopusIconImage(icon = PantopusIcon.X, contentDescription = null, size = 12.dp, tint = PantopusColors.appTextInverse)
    }
}

/** What was just saved or deleted; after a save, "View" opens Saved. */
@Composable
internal fun SavedSearchToast(
    searches: SavedItemSearches,
    modifier: Modifier = Modifier,
) {
    val toast by searches.toast.collectAsStateWithLifecycle()
    val shown = toast ?: return
    val saves = shown.text != SavedItemSearches.DELETED
    LaunchedEffect(shown) {
        kotlinx.coroutines.delay(toastDurationMillis(shown.text, minimumMillis = if (saves) SavedDoor.TOAST_MILLIS else 2_500L))
        searches.dismissToast()
    }
    Toast(
        message = shown,
        modifier = modifier.padding(bottom = Spacing.s4).testTag("marketplaceToast"),
        action =
            if (saves) {
                ToastAction(
                    label = "View",
                    onClick = {
                        searches.dismissToast()
                        SavedDoor.open("searches")
                    },
                    testTag = "saved.view",
                )
            } else {
                null
            },
    )
}
