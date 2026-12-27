@file:Suppress("PackageNaming", "MagicNumber", "LongMethod")

package app.pantopus.android.ui.screens.mailbox.local_offers

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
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
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailoffers.HomeMailPreferencesDto
import app.pantopus.android.data.api.models.mailoffers.HomeMailPreferencesPatch
import app.pantopus.android.data.api.models.mailoffers.OfferCategoryOptionDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.mailoffers.MailOffersRepository
import app.pantopus.android.ui.components.GhostButton
import app.pantopus.android.ui.components.Shimmer
import app.pantopus.android.ui.components.switchName
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject
import kotlin.math.roundToInt

/** The household's offer settings as the sheet shows them. */
sealed interface HouseholdOfferSettingsUiState {
    data object Loading : HouseholdOfferSettingsUiState

    data class Loaded(
        val preferences: HomeMailPreferencesDto,
        /** The Home's owner or an admin changes them; everyone else at the home reads. */
        val canEdit: Boolean,
        /** The kinds of business the server lets a household choose from, in its order. */
        val categories: List<OfferCategoryOptionDto> = emptyList(),
        val saving: Boolean = false,
        val error: String? = null,
    ) : HouseholdOfferSettingsUiState

    data class Error(
        val message: String,
    ) : HouseholdOfferSettingsUiState
}

/** Reads and changes one Home's `HomeMailPreferences` (`/api/homes/:homeId/mail-preferences`). */
@HiltViewModel
class HouseholdOfferSettingsViewModel
    @Inject
    constructor(
        private val repository: MailOffersRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<HouseholdOfferSettingsUiState>(HouseholdOfferSettingsUiState.Loading)
        val state: StateFlow<HouseholdOfferSettingsUiState> = _state.asStateFlow()
        private var homeId: String = ""

        fun load(home: String) {
            homeId = home
            _state.value = HouseholdOfferSettingsUiState.Loading
            viewModelScope.launch {
                _state.value =
                    when (val result = repository.homePreferences(home)) {
                        is NetworkResult.Success ->
                            HouseholdOfferSettingsUiState.Loaded(result.data.preferences, result.data.canEdit, result.data.categoryOptions)
                        is NetworkResult.Failure ->
                            HouseholdOfferSettingsUiState.Error(result.error.moneyMessage("Couldn't load your household's offer settings."))
                    }
            }
        }

        fun retry() = load(homeId)

        fun setAllowed(allowed: Boolean) = save(HomeMailPreferencesPatch(allowLocalOffers = allowed))

        fun setMaxPerWeek(max: Int) = save(HomeMailPreferencesPatch(maxOffersPerWeek = max.coerceIn(0, MAX_PER_WEEK)))

        fun toggleCategory(category: String) {
            val current = (_state.value as? HouseholdOfferSettingsUiState.Loaded)?.preferences?.preferredCategories ?: return
            save(HomeMailPreferencesPatch(preferredCategories = if (category in current) current - category else current + category))
        }

        fun unblock(businessId: String) {
            val current = (_state.value as? HouseholdOfferSettingsUiState.Loaded)?.preferences?.blockedBusinessIds ?: return
            save(HomeMailPreferencesPatch(blockedBusinessIds = current - businessId))
        }

        private fun save(patch: HomeMailPreferencesPatch) {
            val loaded = _state.value as? HouseholdOfferSettingsUiState.Loaded ?: return
            if (!loaded.canEdit || loaded.saving) return
            _state.value = loaded.copy(saving = true, error = null)
            viewModelScope.launch {
                val result = repository.updateHomePreferences(homeId, patch)
                _state.update { now ->
                    val shown = now as? HouseholdOfferSettingsUiState.Loaded ?: return@update now
                    when (result) {
                        is NetworkResult.Success ->
                            shown.copy(
                                preferences = result.data.preferences,
                                categories = result.data.categoryOptions.ifEmpty { shown.categories },
                                saving = false,
                            )
                        is NetworkResult.Failure ->
                            shown.copy(saving = false, error = result.error.moneyMessage("Couldn't save that. Please try again."))
                    }
                }
            }
        }

        companion object {
            const val MAX_PER_WEEK = 10
        }
    }

/**
 * Wave E: "Household offer settings", the sheet behind the shelf's Manage and the coupon's footer. Allow local
 * offers, how many a week (0 to 10), which kinds, and the businesses the household stopped. For everyone at the home.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HouseholdOfferSettingsSheet(
    homeId: String,
    onDismiss: () -> Unit,
    viewModel: HouseholdOfferSettingsViewModel = hiltViewModel(key = "offerSettings-$homeId"),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(homeId) { viewModel.load(homeId) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s5)
                    .padding(bottom = Spacing.s5)
                    .testTag("offerSettings"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1)) {
                Text(
                    "Household offer settings",
                    color = PantopusColors.appText,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )
                Text(
                    "For everyone at this home. Offers are never mixed with bills or personal mail, and come only with the morning round.",
                    color = PantopusColors.appTextSecondary,
                    fontSize = 13.sp,
                )
            }
            when (val shown = state) {
                HouseholdOfferSettingsUiState.Loading ->
                    Column(verticalArrangement = Arrangement.spacedBy(Spacing.s3), modifier = Modifier.testTag("offerSettings.loading")) {
                        repeat(3) { Shimmer(width = 280.dp, height = 44.dp, cornerRadius = Radii.lg) }
                    }
                is HouseholdOfferSettingsUiState.Error -> {
                    Text(shown.message, color = PantopusColors.appTextSecondary, fontSize = 14.sp)
                    GhostButton(title = "Try again", onClick = viewModel::retry)
                }
                is HouseholdOfferSettingsUiState.Loaded -> SettingsBody(shown, viewModel)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SettingsBody(
    state: HouseholdOfferSettingsUiState.Loaded,
    viewModel: HouseholdOfferSettingsViewModel,
) {
    val prefs = state.preferences
    val editable = state.canEdit && !state.saving
    if (!state.canEdit) {
        Text(
            "Only this home's owner or an admin can change these.",
            color = PantopusColors.appTextSecondary,
            fontSize = 13.sp,
            modifier = Modifier.testTag("offerSettings.readOnly"),
        )
    }
    SettingsCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Allow local offers", color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    if (prefs.allowLocalOffers) "Verified businesses nearby may send this home offers." else "No offers come to this home.",
                    color = PantopusColors.appTextSecondary,
                    fontSize = 12.sp,
                )
            }
            Switch(
                checked = prefs.allowLocalOffers,
                onCheckedChange = viewModel::setAllowed,
                enabled = editable,
                colors =
                    SwitchDefaults.colors(
                        checkedThumbColor = PantopusColors.appTextInverse,
                        checkedTrackColor = PantopusColors.primary600,
                    ),
                modifier = Modifier.switchName("Allow local offers").testTag("offerSettings.allow"),
            )
        }
    }
    if (prefs.allowLocalOffers) {
        SettingsCard {
            var dragged by remember(prefs.maxOffersPerWeek) { mutableFloatStateOf(prefs.maxOffersPerWeek.toFloat()) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "Most offers a week",
                    color = PantopusColors.appText,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    "${dragged.roundToInt()} a week",
                    color = PantopusColors.primary600,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.testTag("offerSettings.maxValue"),
                )
            }
            Slider(
                value = dragged,
                onValueChange = { dragged = it },
                onValueChangeFinished = { viewModel.setMaxPerWeek(dragged.roundToInt()) },
                valueRange = 0f..HouseholdOfferSettingsViewModel.MAX_PER_WEEK.toFloat(),
                steps = HouseholdOfferSettingsViewModel.MAX_PER_WEEK - 1,
                enabled = editable,
                colors =
                    SliderDefaults.colors(
                        thumbColor = PantopusColors.primary600,
                        activeTrackColor = PantopusColors.primary600,
                        inactiveTrackColor = PantopusColors.appSurfaceSunken,
                    ),
                modifier = Modifier.testTag("offerSettings.max"),
            )
        }
        if (state.categories.isNotEmpty()) {
            SettingsCard {
                Text("Kinds of offers", color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Text(
                    if (prefs.preferredCategories.isEmpty()) {
                        "Any kind. Choose some to hear only from those."
                    } else {
                        "Only from the kinds you chose."
                    },
                    color = PantopusColors.appTextSecondary,
                    fontSize = 12.sp,
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
                    verticalArrangement = Arrangement.spacedBy(Spacing.s2),
                    modifier = Modifier.padding(top = Spacing.s2),
                ) {
                    state.categories.forEach { option ->
                        val category = option.key
                        val on = category in prefs.preferredCategories
                        Text(
                            text = option.label.ifBlank { category },
                            color = if (on) PantopusColors.primary700 else PantopusColors.appTextSecondary,
                            fontSize = 13.sp,
                            fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium,
                            modifier =
                                Modifier
                                    .clip(RoundedCornerShape(Radii.pill))
                                    .background(if (on) PantopusColors.primary50 else PantopusColors.appSurface)
                                    .border(
                                        1.dp,
                                        if (on) PantopusColors.primary300 else PantopusColors.appBorder,
                                        RoundedCornerShape(Radii.pill),
                                    )
                                    .clickable(enabled = editable, role = Role.Checkbox) { viewModel.toggleCategory(category) }
                                    .padding(horizontal = Spacing.s3, vertical = 6.dp)
                                    .testTag("offerSettings.category.$category"),
                        )
                    }
                }
            }
        }
    }
    if (prefs.blockedBusinesses.isNotEmpty()) {
        SettingsCard {
            Text("Businesses you stopped", color = PantopusColors.appText, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            prefs.blockedBusinesses.forEach { business ->
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = Spacing.s2)) {
                    Text(business.name, color = PantopusColors.appText, fontSize = 14.sp, modifier = Modifier.weight(1f))
                    if (state.canEdit) {
                        Text(
                            "Allow again",
                            color = PantopusColors.primary600,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier =
                                Modifier
                                    .clip(RoundedCornerShape(Radii.pill))
                                    .clickable(enabled = editable, role = Role.Button) { viewModel.unblock(business.id) }
                                    .padding(horizontal = Spacing.s2, vertical = Spacing.s1)
                                    .testTag("offerSettings.unblock.${business.id}"),
                        )
                    }
                }
            }
        }
    }
    state.error?.let { Text(it, color = PantopusColors.error, fontSize = 13.sp, modifier = Modifier.testTag("offerSettings.error")) }
}

@Composable
private fun SettingsCard(content: @Composable () -> Unit) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.xl))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.xl))
                .padding(Spacing.s4),
    ) { content() }
}
