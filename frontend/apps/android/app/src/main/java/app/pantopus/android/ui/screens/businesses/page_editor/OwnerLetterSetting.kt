@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.page_editor

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** How often Pantopus's letter about the business comes to its owner's Mail. */
enum class OwnerLetterChoice(
    val key: String,
    val label: String,
    val line: String,
) {
    Weekly("weekly", "Weekly", "On Mondays, about the week before"),
    Monthly("monthly", "Monthly", "On the first, about the month before"),
    Off("off", "Off", "No letter. Insights is always there"),
    ;

    companion object {
        fun of(key: String): OwnerLetterChoice = entries.firstOrNull { it.key == key } ?: Weekly
    }
}

/** [choice] null: not read yet, or not this person's letter; nothing is drawn. [failed]: the last tap wasn't saved. */
data class OwnerLetterUiState(
    val choice: OwnerLetterChoice? = null,
    val failed: Boolean = false,
)

@HiltViewModel
class OwnerLetterViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(EDIT_BUSINESS_PAGE_BUSINESS_ID_KEY).orEmpty()
        private val _state = MutableStateFlow(OwnerLetterUiState())
        val state: StateFlow<OwnerLetterUiState> = _state.asStateFlow()
        private var saving = false

        fun load() {
            if (businessId.isEmpty() || _state.value.choice != null) return
            viewModelScope.launch {
                val setting = (businesses.ownerLetter(businessId) as? NetworkResult.Success)?.data ?: return@launch
                if (setting.yours) _state.value = OwnerLetterUiState(OwnerLetterChoice.of(setting.ownerLetter))
            }
        }

        /** Shown at once, and put back if it couldn't be saved. */
        fun choose(next: OwnerLetterChoice) {
            val before = _state.value.choice ?: return
            if (next == before || saving) return
            saving = true
            _state.value = OwnerLetterUiState(next)
            viewModelScope.launch {
                val saved = businesses.setOwnerLetter(businessId, next.key)
                if (saved !is NetworkResult.Success) _state.value = OwnerLetterUiState(before, failed = true)
                saving = false
            }
        }
    }

/** The owner's letter, in business settings: on Mondays, once a month, or not at all. Only the owner it comes to sees it. */
@Composable
internal fun OwnerLetterSetting(viewModel: OwnerLetterViewModel = hiltViewModel()) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.load() }
    val chosen = state.choice ?: return
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Spacing.s4).testTag("editBusinessPage.ownerLetter"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Text(
            text = "YOUR LETTER ABOUT THE BUSINESS",
            color = PantopusColors.appTextSecondary,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 0.6.sp,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            text = "Sales, your best seller, new customers and one thing to try, in your Mail. Only you get it.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
        )
        Column(modifier = Modifier.clip(shape).background(PantopusColors.appSurface).border(1.dp, PantopusColors.appBorder, shape)) {
            OwnerLetterChoice.entries.forEachIndexed { index, option ->
                if (index > 0) HorizontalDivider(color = PantopusColors.appBorderSubtle)
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 56.dp)
                            .selectable(selected = option == chosen, role = Role.RadioButton) { viewModel.choose(option) }
                            .padding(horizontal = Spacing.s4, vertical = Spacing.s2)
                            .testTag("ownerLetter.${option.key}"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(text = option.label, color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                        Text(text = option.line, color = PantopusColors.appTextSecondary, fontSize = 13.sp)
                    }
                    if (option == chosen) {
                        PantopusIconImage(
                            icon = PantopusIcon.Check,
                            contentDescription = null,
                            size = 18.dp,
                            tint = PantopusColors.business,
                        )
                    }
                }
            }
        }
        if (state.failed) Text(text = "Couldn’t save that. Please try again.", color = PantopusColors.error, fontSize = 13.sp)
    }
}
