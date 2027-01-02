package app.pantopus.android.ui.screens.scheduling.bookings.moveday

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.scheduling.BookingDayRepository
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Whether customers can answer about another time. */
@HiltViewModel
internal class MoveDayLinkViewModel
    @Inject
    constructor(
        private val repo: BookingDayRepository,
    ) : ViewModel() {
        private val _on = MutableStateFlow(false)
        val on: StateFlow<Boolean> = _on.asStateFlow()

        /** A failed read keeps what was known. */
        fun read() {
            viewModelScope.launch { repo.isOn()?.let { _on.value = it } }
        }
    }

/** "Move a day's visits" over a business's bookings, for whoever runs them, once customers can answer. */
@Composable
internal fun MoveDayLink(
    onClick: () -> Unit,
    gate: MoveDayLinkViewModel = hiltViewModel(),
) {
    val on by gate.on.collectAsStateWithLifecycle()
    LaunchedEffect(gate) { gate.read() }
    if (!on) return
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClick = onClick)
                .heightIn(min = 48.dp)
                .padding(horizontal = Spacing.s4)
                .testTag("bookingsMoveDay"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(PantopusIcon.CalendarClock, contentDescription = null, size = 16.dp, tint = PantopusColors.primary600)
        Text("Move a day’s visits", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = PantopusColors.primary600)
    }
}
