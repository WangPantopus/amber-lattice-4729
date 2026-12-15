@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.business_profile

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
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
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessEndorsementsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.ui.screens.businesses.create_business.BusinessCategory
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.Locale
import javax.inject.Inject

data class BusinessEndorsementsUi(
    /** What homes nearby endorse it for; null until read. */
    val summary: BusinessEndorsementsDto? = null,
    /** What the viewer's own home does, in lowercase as the server keeps them. */
    val mine: Set<String> = emptySet(),
    /** The category being changed. */
    val changing: String? = null,
    val problem: String? = null,
) {
    fun endorses(category: String): Boolean = endorsementKey(category) in mine
}

/**
 * Endorsing a business for what it does, from its page: what homes nearby endorse it for, what the viewer's own home
 * already does, and the checklist behind "Endorse". The server decides who may (a home verified for two weeks, never the
 * business's own team) and its sentence is shown.
 */
@HiltViewModel
class BusinessEndorsementsViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(BusinessEndorsementsUi())
        val ui: StateFlow<BusinessEndorsementsUi> = _ui.asStateFlow()

        private var businessId = ""
        private var changeJob: Job? = null

        fun read(businessId: String) {
            this.businessId = businessId
            viewModelScope.launch { readSummary() }
            viewModelScope.launch {
                val own = (businesses.myEndorsements(businessId) as? NetworkResult.Success)?.data ?: return@launch
                // A tap meanwhile has the last word.
                if (changeJob == null) _ui.update { it.copy(mine = own.endorsedCategories.map(::endorsementKey).toSet()) }
            }
        }

        private suspend fun readSummary() {
            val answer = (businesses.endorsements(businessId) as? NetworkResult.Success)?.data ?: return
            _ui.update { it.copy(summary = answer) }
        }

        /** Endorses it for [category], or takes that back. Only the server's yes changes the mark. */
        fun toggle(category: String) {
            if (changeJob?.isActive == true) return
            val key = endorsementKey(category)
            val was = key in _ui.value.mine
            _ui.update { it.copy(changing = category, problem = null) }
            changeJob =
                viewModelScope.launch {
                    when (val result = businesses.setEndorsed(businessId, key, endorsed = !was)) {
                        is NetworkResult.Success -> {
                            _ui.update { it.copy(changing = null, mine = if (was) it.mine - key else it.mine + key) }
                            readSummary()
                        }
                        is NetworkResult.Failure ->
                            _ui.update {
                                it.copy(
                                    changing = null,
                                    problem = result.error.moneyMessage("Couldn't save your endorsement. Try again."),
                                )
                            }
                    }
                }
        }

        fun clearProblem() = _ui.update { it.copy(problem = null) }
    }

private fun endorsementKey(category: String): String = category.trim().lowercase(Locale.US)

/** The server keeps categories in lowercase; businesses made before names were saved carry old slugs. */
private fun endorsementLabel(raw: String): String =
    BusinessCategory.labelForLegacySlug(raw) ?: raw.replaceFirstChar { it.titlecase(Locale.US) }

/** What homes nearby endorse the business for, most first. */
@Composable
internal fun LocalEndorsementsCard(summary: BusinessEndorsementsDto) {
    val most = summary.byCategory.maxOfOrNull { it.count }?.coerceAtLeast(1) ?: 1
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(Radii.lg))
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, RoundedCornerShape(Radii.lg))
                .padding(Spacing.s3)
                .testTag("businessProfile.endorsements"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(
            text = "${summary.count} endorsement${if (summary.count == 1) "" else "s"} from nearby residents",
            color = PantopusColors.appText,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
        )
        summary.byCategory.sortedByDescending { it.count }.forEach { row ->
            Column(
                modifier = Modifier.semantics(mergeDescendants = true) { },
                verticalArrangement = Arrangement.spacedBy(Spacing.s1),
            ) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
                    Text(
                        endorsementLabel(row.category),
                        color = PantopusColors.appTextSecondary,
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f),
                    )
                    Text("${row.count}", color = PantopusColors.business, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
                Box(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .height(6.dp)
                            .clip(RoundedCornerShape(Radii.pill))
                            .background(PantopusColors.appSurfaceSunken),
                ) {
                    Box(
                        modifier =
                            Modifier
                                .fillMaxWidth(row.count.coerceAtLeast(0) / most.toFloat())
                                .height(6.dp)
                                .clip(RoundedCornerShape(Radii.pill))
                                .background(PantopusColors.business),
                    )
                }
            }
        }
    }
}

/** "Endorse": the business's own categories, each on or off. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun EndorseSheet(
    businessName: String,
    categories: List<String>,
    viewModel: BusinessEndorsementsViewModel,
    onDismiss: () -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    ModalBottomSheet(
        onDismissRequest = {
            viewModel.clearProblem()
            onDismiss()
        },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s8)
                    .testTag("endorse"),
            verticalArrangement = Arrangement.spacedBy(Spacing.s3),
        ) {
            Text("Endorse", style = PantopusTextStyle.h3, color = PantopusColors.appText, modifier = Modifier.semantics { heading() })
            Text(
                "What would you tell people nearby $businessName is good at? It counts once for your home.",
                color = PantopusColors.appTextSecondary,
                fontSize = 13.sp,
            )
            Column(modifier = Modifier.clip(RoundedCornerShape(Radii.lg)).background(PantopusColors.appSurface)) {
                categories.forEach { category -> EndorseRow(category, ui, onToggle = { viewModel.toggle(category) }) }
            }
            ui.problem?.let {
                Text(
                    it,
                    color = PantopusColors.error,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.testTag("endorse.problem"),
                )
            }
        }
    }
}

@Composable
private fun EndorseRow(
    category: String,
    ui: BusinessEndorsementsUi,
    onToggle: () -> Unit,
) {
    val on = ui.endorses(category)
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .toggleable(value = on, enabled = ui.changing == null, role = Role.Checkbox, onValueChange = { onToggle() })
                .heightIn(min = 50.dp)
                .padding(horizontal = Spacing.s4)
                .testTag("endorse.category.$category"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        Text(endorsementLabel(category), color = PantopusColors.appText, fontSize = 15.sp, modifier = Modifier.weight(1f))
        when {
            ui.changing == category ->
                CircularProgressIndicator(color = PantopusColors.business, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
            on -> PantopusIconImage(icon = PantopusIcon.Check, contentDescription = null, size = 18.dp, tint = PantopusColors.business)
        }
    }
}
