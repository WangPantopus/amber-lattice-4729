@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.saved

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.saved.SavedItemDto
import app.pantopus.android.ui.components.StatusChipVariant
import app.pantopus.android.ui.components.Toast
import app.pantopus.android.ui.components.ToastKind
import app.pantopus.android.ui.components.ToastMessage
import app.pantopus.android.ui.components.toastDurationMillis
import app.pantopus.android.ui.screens.moments.fieldcard.MomentsFieldGuideSheet
import app.pantopus.android.ui.screens.shared.list_of_rows.ChipStripConfig
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsScreen
import app.pantopus.android.ui.screens.shared.list_of_rows.ListOfRowsUiState
import app.pantopus.android.ui.screens.shared.list_of_rows.RowChip
import app.pantopus.android.ui.screens.shared.list_of_rows.RowHighlight
import app.pantopus.android.ui.screens.shared.list_of_rows.RowLeading
import app.pantopus.android.ui.screens.shared.list_of_rows.RowModel
import app.pantopus.android.ui.screens.shared.list_of_rows.RowPillTone
import app.pantopus.android.ui.screens.shared.list_of_rows.RowSection
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTemplate
import app.pantopus.android.ui.screens.shared.list_of_rows.RowTrailing
import app.pantopus.android.ui.screens.shared.list_of_rows.SearchBarConfig
import app.pantopus.android.ui.screens.shared.list_of_rows.SectionStyle
import app.pantopus.android.ui.screens.shared.list_of_rows.ThumbnailImage
import app.pantopus.android.ui.screens.shared.list_of_rows.ThumbnailSize
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.Spacing
import kotlinx.coroutines.delay

private const val ALL = "all"

/**
 * Saved, on the shared list: a chip for each kind of thing, the saves under Today, Last 7 days and their months, and a
 * bookmark on each row that takes it off; the row stays in its place, with Undo. [onOpen] opens a row's thing; the
 * field guide opens here, as a sheet.
 */
@Composable
fun SavedScreen(
    onBack: () -> Unit,
    onOpen: (SavedItemDto) -> Unit,
    viewModel: SavedViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var showsGuide by rememberSaveable { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose {}
    }
    LaunchedEffect(ui.problem) {
        ui.problem?.let {
            delay(toastDurationMillis(it))
            viewModel.problemShown()
        }
    }
    val open: (SavedItemDto) -> Unit = { item ->
        when {
            !item.available -> Unit
            item.kind == "steps" || item.kind == "card" -> showsGuide = true
            else -> onOpen(item)
        }
    }
    val hasSaved = ui.categories.isNotEmpty()
    Box(Modifier.fillMaxSize().testTag("saved")) {
        ListOfRowsScreen(
            title = "Saved",
            state = remember(ui, open) { listState(ui, viewModel, open) },
            onRefresh = viewModel::refresh,
            onEndReached = viewModel::loadMore,
            onBack = onBack,
            refreshing = ui.refreshing,
            searchBar = if (hasSaved) SearchBarConfig("Find in Saved", ui.words, viewModel::find) else null,
            chipStrip =
                if (hasSaved) {
                    ChipStripConfig(
                        chips =
                            listOf(ChipStripConfig.Chip(ALL, "All ${ui.total}")) +
                                ui.categories.map { ChipStripConfig.Chip(it.key, "${it.label} ${it.count}") },
                        selectedId = ui.category ?: ALL,
                        onSelect = { viewModel.pick(it.takeIf { id -> id != ALL }) },
                    )
                } else {
                    null
                },
        )
        ui.problem?.let {
            Toast(
                message = ToastMessage(text = it, kind = ToastKind.Error),
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = Spacing.s10),
            )
        }
    }
    if (showsGuide) MomentsFieldGuideSheet(onDismiss = { showsGuide = false })
}

private fun listState(
    ui: SavedUi,
    viewModel: SavedViewModel,
    open: (SavedItemDto) -> Unit,
): ListOfRowsUiState =
    when {
        ui.failed && ui.items.isEmpty() ->
            ListOfRowsUiState.Error("Couldn't load what you saved. Check your connection and try again.")
        ui.loading -> ListOfRowsUiState.Loading
        ui.items.isEmpty() -> emptyState(ui) { viewModel.pick(null) }
        else ->
            ListOfRowsUiState.Loaded(
                sections = sections(ui, viewModel, open),
                hasMore = ui.next != null,
                loadMoreError = if (ui.moreFailed) "Couldn't load more of what you saved." else null,
                onRetryLoadMore = viewModel::retryMore,
            )
    }

private fun emptyState(
    ui: SavedUi,
    onShowAll: () -> Unit,
): ListOfRowsUiState.Empty {
    val elsewhere = ui.total > 0 && ui.category != null
    val words = ui.words.trim()
    return if (words.isNotEmpty()) {
        ListOfRowsUiState.Empty(
            icon = PantopusIcon.Search,
            headline = "Nothing saved with “$words”",
            subcopy = if (elsewhere) "Try another word, or look in everything you saved." else "Try another word.",
            ctaTitle = if (elsewhere) "Look in everything" else null,
            onCta = if (elsewhere) onShowAll else null,
        )
    } else {
        ListOfRowsUiState.Empty(
            icon = PantopusIcon.Bookmark,
            headline = if (ui.category == null) "Nothing saved yet" else "Nothing saved here",
            subcopy = "Tap Save on a post, a plan, a task or an item, or follow a business, and it waits for you here.",
            ctaTitle = if (elsewhere) "See everything you saved" else null,
            onCta = if (elsewhere) onShowAll else null,
        )
    }
}

private fun sections(
    ui: SavedUi,
    viewModel: SavedViewModel,
    open: (SavedItemDto) -> Unit,
): List<RowSection> =
    ui.items
        .map { it to SavedWhen.date(it.savedAt) }
        // Newest first already, so each heading comes once.
        .groupBy { (_, date) -> SavedWhen.heading(date) }
        .map { (heading, items) ->
            RowSection(
                id = heading,
                header = heading,
                rows =
                    items.map { (item, date) ->
                        val taken = ui.taken[item.key]
                        if (taken == null) {
                            row(item, SavedWhen.day(date), open, viewModel::remove)
                        } else {
                            takenRow(item, taken, viewModel::putBack)
                        }
                    },
                style = SectionStyle.Card,
            )
        }

private fun row(
    item: SavedItemDto,
    day: String?,
    open: (SavedItemDto) -> Unit,
    remove: (SavedItemDto) -> Unit,
): RowModel {
    val live = item.available && !item.over
    val icon = SavedLook.icon(item.category)
    val gradient = SavedLook.gradient(item.category.takeIf { live })
    return RowModel(
        id = item.key,
        title = item.title,
        subtitle = item.subtitle,
        template = RowTemplate.StatusChip,
        leading =
            RowLeading.Thumbnail(
                image = item.imageUrl?.let { ThumbnailImage.Remote(it, icon, gradient) } ?: ThumbnailImage.IconOnGradient(icon, gradient),
                size = ThumbnailSize.Medium,
            ),
        trailing =
            if (item.removable) {
                RowTrailing.CircularAction(
                    icon = PantopusIcon.Bookmark,
                    accessibilityLabel = SavedWords.remove(item),
                    background = PantopusColors.primary50,
                    foreground = PantopusColors.primary600,
                    onClick = { remove(item) },
                )
            } else {
                RowTrailing.None
            },
        onTap = { open(item) },
        body = listOfNotNull(item.label.ifBlank { null }, day?.let { "Saved $it" }).joinToString(" · "),
        chips = item.status?.let { listOf(RowChip(text = it, tint = RowChip.Tint.Status(StatusChipVariant.Neutral))) },
        highlight = if (live) null else RowHighlight.Muted,
    )
}

private fun takenRow(
    item: SavedItemDto,
    taken: SavedTaken,
    putBack: (SavedItemDto) -> Unit,
): RowModel =
    RowModel(
        id = item.key,
        title = SavedWords.removed(item),
        subtitle = item.title.takeUnless { item.following || !item.available },
        template = RowTemplate.StatusChip,
        leading =
            RowLeading.Thumbnail(
                image = ThumbnailImage.IconOnGradient(SavedLook.icon(item.category), SavedLook.gradient(null)),
                size = ThumbnailSize.Medium,
            ),
        trailing =
            if (taken.undo == null) {
                RowTrailing.None
            } else {
                RowTrailing.PillButton(label = "Undo", tone = RowPillTone.Primary, onClick = { putBack(item) })
            },
    )
