@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.gigs

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.ui.components.ErrorState
import app.pantopus.android.ui.screens.shared.search_list.EmptyStateContent
import app.pantopus.android.ui.screens.shared.search_list.SearchListMore
import app.pantopus.android.ui.screens.shared.search_list.SearchListShell
import app.pantopus.android.ui.theme.PantopusIcon

/**
 * Gig Search surface (P4.4). Built on the shared `SearchListShell`: the
 * field lives in the shell header, the category-filter chip strip sits in
 * the shell's `filters` slot (above the results), and results reuse the
 * feed's `GigRow`. Reached from the Gigs feed search bar.
 */
@Composable
fun GigSearchScreen(
    onOpenGig: (String) -> Unit = {},
    onBack: () -> Unit = {},
    /** A saved search's words, searched for as the page opens. */
    startsWith: String? = null,
    viewModel: GigSearchViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // A saved search opens on its results.
    LaunchedEffect(startsWith) { if (!startsWith.isNullOrBlank() && viewModel.query.value.isBlank()) viewModel.onQueryChange(startsWith) }
    val query by viewModel.query.collectAsStateWithLifecycle()
    val activeCategory by viewModel.activeCategory.collectAsStateWithLifecycle()

    GigSearchContent(
        state = state,
        query = query,
        activeCategory = activeCategory,
        onQueryChange = viewModel::onQueryChange,
        onSelectCategory = viewModel::selectCategory,
        onOpenGig = onOpenGig,
        onBack = onBack,
        onRetry = viewModel::retry,
        onMore = viewModel::loadMore,
    )
}

/** State-driven body — split out so Paparazzi can render each phase. */
@Suppress("LongParameterList")
@Composable
internal fun GigSearchContent(
    state: GigSearchUiState,
    query: String,
    activeCategory: GigsCategory,
    onQueryChange: (String) -> Unit,
    onSelectCategory: (GigsCategory) -> Unit,
    onOpenGig: (String) -> Unit,
    onBack: () -> Unit,
    onRetry: () -> Unit = {},
    onMore: () -> Unit = {},
) {
    val loaded = state as? GigSearchUiState.Loaded
    val results = loaded?.rows.orEmpty()
    val emptyState =
        EmptyStateContent(
            icon = PantopusIcon.Search,
            headline = "No matches",
            subcopy = "Try a different keyword or category.",
        )

    Box(modifier = Modifier.fillMaxSize().testTag("gigSearch")) {
        SearchListShell(
            placeholder = "Search tasks, skills, areas…",
            query = query,
            onQueryChange = onQueryChange,
            results = results,
            isLoading = state is GigSearchUiState.Loading || loaded?.searching == true,
            emptyState = emptyState,
            errorContent =
                (state as? GigSearchUiState.Error)?.let { error ->
                    { ErrorState(headline = "Couldn't search", message = error.message, onRetry = onRetry) }
                },
            filters = {
                GigsCategoryChipRow(active = activeCategory, onSelect = onSelectCategory)
            },
            row = { content ->
                GigRow(content = content, onTap = { onOpenGig(content.id) })
                if (loaded?.hasMore == true && content.id == results.last().id) {
                    SearchListMore(key = results.size, isLoading = loaded.loadingMore, failed = loaded.moreFailed, onMore = onMore)
                }
            },
            onCancel = onBack,
        )
    }
}
