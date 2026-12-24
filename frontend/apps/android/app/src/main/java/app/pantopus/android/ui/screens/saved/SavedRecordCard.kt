@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.saved

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.saved.SavedCategoryDto
import app.pantopus.android.data.api.models.saved.SavedPageDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.saved.SavedRepository
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class SavedCountsUi(
    val page: SavedPageDto? = null,
    val failed: Boolean = false,
)

/** How many of each kind the signed-in person saved. */
@HiltViewModel
class SavedCountsViewModel
    @Inject
    constructor(
        private val repo: SavedRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(SavedCountsUi())
        val ui: StateFlow<SavedCountsUi> = _ui.asStateFlow()

        fun load() {
            viewModelScope.launch {
                when (val result = repo.list(limit = 1)) {
                    is NetworkResult.Success -> _ui.value = SavedCountsUi(page = result.data)
                    is NetworkResult.Failure -> _ui.update { it.copy(failed = it.page == null) }
                }
            }
        }
    }

/**
 * Saved on the Record tab of your own profile (the founder, December 24, 2026): how many of each kind you saved, and
 * the way to each. The app draws it for its owner alone; it is never sent with the profile, so no one else's view of
 * the page, and no preview of one, can have it.
 */
@Composable
internal fun SavedRecordCard(viewModel: SavedCountsViewModel = hiltViewModel()) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    LifecycleResumeEffect(Unit) {
        viewModel.load()
        onPauseOrDispose {}
    }
    val shape = RoundedCornerShape(20.dp)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .testTag("recordSaved"),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = Spacing.s4, end = Spacing.s4, top = 14.dp, bottom = Spacing.s1),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "Saved",
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                color = PantopusColors.appText,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            PantopusIconImage(icon = PantopusIcon.Lock, contentDescription = null, size = 12.dp, tint = PantopusColors.appTextSecondary)
            Text(
                "Only you see this",
                fontSize = 12.sp,
                color = PantopusColors.appTextSecondary,
                modifier = Modifier.padding(start = Spacing.s1),
            )
        }
        val page = ui.page
        when {
            page != null -> {
                if (page.categories.isEmpty()) Note("Posts, plans, tasks, items and businesses you save show up here.")
                page.categories.forEach { category ->
                    CategoryRow(category)
                    HorizontalDivider(color = PantopusColors.appBorderSubtle)
                }
                val all = if (page.total > 0) "See all ${page.total}, newest first" else "Open Saved"
                LinkRow(all, "recordSaved.all") { SavedDoor.openAll() }
            }
            ui.failed -> {
                Note("Couldn't load what you saved.")
                LinkRow("Try again", "recordSaved.retry", viewModel::load)
            }
            else ->
                Column(
                    modifier =
                        Modifier
                            .padding(horizontal = Spacing.s4, vertical = Spacing.s3)
                            .clearAndSetSemantics { contentDescription = "Loading what you saved" },
                    verticalArrangement = Arrangement.spacedBy(Spacing.s3),
                ) {
                    repeat(3) { Shimmer(width = 280.dp, height = 36.dp, cornerRadius = Radii.md) }
                }
        }
    }
}

@Composable
private fun CategoryRow(category: SavedCategoryDto) {
    val (background, foreground) = SavedLook.tile(category.key)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button) { SavedDoor.open(category.key) }
                .heightIn(min = 52.dp)
                .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                .testTag("recordSaved.${category.key}"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(9.dp)).background(background), contentAlignment = Alignment.Center) {
            PantopusIconImage(icon = SavedLook.icon(category.key), contentDescription = null, size = 18.dp, tint = foreground)
        }
        Text(
            category.label,
            fontSize = 15.sp,
            fontWeight = FontWeight.Medium,
            color = PantopusColors.appText,
            modifier = Modifier.weight(1f),
        )
        Text("${category.count}", fontSize = 15.sp, color = PantopusColors.appTextSecondary)
        PantopusIconImage(icon = PantopusIcon.ChevronRight, contentDescription = null, size = 16.dp, tint = PantopusColors.appTextMuted)
    }
}

@Composable
private fun Note(words: String) {
    Text(
        words,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        color = PantopusColors.appTextSecondary,
        modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s2),
    )
}

@Composable
private fun LinkRow(
    title: String,
    tag: String,
    onClick: () -> Unit,
) {
    Box(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .padding(horizontal = Spacing.s4)
                .testTag(tag),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
    }
}
