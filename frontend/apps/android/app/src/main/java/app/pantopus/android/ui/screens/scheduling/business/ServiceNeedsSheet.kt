@file:OptIn(ExperimentalMaterial3Api::class)

package app.pantopus.android.ui.screens.scheduling.business

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.pantopus.android.data.api.models.scheduling.ServiceNeedsDto
import app.pantopus.android.ui.components.PrimaryButton
import app.pantopus.android.ui.components.sheetKeyboardRules
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Spacing

/** What one service needs, over its editor. Whoever can't change the business's services reads it. */
@Composable
internal fun ServiceNeedsSheet(
    viewModel: ServiceNeedsViewModel,
    onSaved: (ServiceNeedsDto) -> Unit,
    onNavigate: (route: String) -> Unit,
) {
    val open by viewModel.ui.collectAsStateWithLifecycle()
    val ui = open ?: return
    ResourceSheetFrame(title = "What it needs", saving = ui.saving, onDismiss = viewModel::close) {
        if (ui.locked) Text("Your role can see this but not change it.", color = PantopusColors.appTextSecondary, fontSize = 13.sp)
        ServiceNeedsPicker(
            choice = ui.choice,
            enabled = !ui.locked && !ui.saving,
            onChange = viewModel::choose,
            onOpenResources = { onNavigate(SchedulingRoutes.businessResources(ui.businessId)) },
        )
        if (!ui.locked && ui.choice.needs.available) {
            ui.refusal?.let { refusal -> RefusalNote(refusal) { onNavigate(businessBooking(it, ui.businessId)) } }
            PrimaryButton(
                title = "Save",
                onClick = { viewModel.save(onSaved) },
                isLoading = ui.saving,
                isEnabled = ui.choice.isNew,
                modifier = Modifier.fillMaxWidth().testTag("serviceNeeds.save"),
            )
        }
    }
}

/** One of the business's bookings, opened as the business's. */
internal fun businessBooking(
    bookingId: String,
    businessId: String,
): String = SchedulingRoutes.bookingDetail(bookingId, SchedulingRoutes.OWNER_KIND_BUSINESS, businessId)

/** A sheet with a title that stays while it saves. */
@Composable
internal fun ResourceSheetFrame(
    title: String,
    saving: Boolean,
    onDismiss: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    // Swiped out of sight while it saves, it would still be over the page.
    val busy by rememberUpdatedState(saving)
    val stays = remember { { value: SheetValue -> value != SheetValue.Hidden || !busy } }
    ModalBottomSheet(
        modifier = Modifier.sheetKeyboardRules(),
        onDismissRequest = { if (!saving) onDismiss() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = stays),
        containerColor = PantopusColors.appBg,
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s5),
            verticalArrangement = Arrangement.spacedBy(Spacing.s4),
        ) {
            Text(
                text = title,
                color = PantopusColors.appText,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.semantics { heading() },
            )
            content()
        }
    }
}
