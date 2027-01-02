package app.pantopus.android.ui.screens.scheduling.bookings.line

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.navigation.NamedNavArgument
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.scheduling.WalkInLineRepository
import app.pantopus.android.ui.screens.scheduling._shared.SchedulingRoutes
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

/** Registers "Walk-in line". Call inside the root `NavHost`. */
fun NavGraphBuilder.walkInLineRoute(
    nav: NavHostController,
    ownerArgs: List<NamedNavArgument>,
) {
    composable(route = SchedulingRoutes.WALK_IN_LINE, arguments = ownerArgs) {
        WalkInLineScreen(onBack = { nav.popBackStack() }, onNavigate = { nav.navigate(it) })
    }
}

/** How many wait at a business's main place; null while this server or this person hasn't got a line. */
@HiltViewModel
internal class WalkInLineLinkViewModel
    @Inject
    constructor(
        private val repo: WalkInLineRepository,
    ) : ViewModel() {
        private val _waiting = MutableStateFlow<Int?>(null)
        val waiting: StateFlow<Int?> = _waiting.asStateFlow()

        fun read(businessId: String) {
            viewModelScope.launch {
                when (val answer = repo.line(businessId)) {
                    is NetworkResult.Success -> _waiting.value = answer.data.waiting
                    // Not read for another reason: what was known stays.
                    is NetworkResult.Failure ->
                        if (answer.error == NetworkError.NotFound || answer.error is NetworkError.Forbidden) _waiting.value = null
                }
            }
        }
    }

/** "Walk-in line · 3" over a business's bookings: only once it was read, so it never leads to a page nobody has. */
@Composable
internal fun WalkInLineLink(
    businessId: String,
    onOpen: (route: String) -> Unit,
    gate: WalkInLineLinkViewModel = hiltViewModel(),
) {
    val known by gate.waiting.collectAsStateWithLifecycle()
    LifecycleResumeEffect(businessId) {
        gate.read(businessId)
        onPauseOrDispose { }
    }
    val waiting = known ?: return
    val said = if (waiting > 0) "Walk-in line, $waiting waiting" else "Walk-in line"
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button) { onOpen(SchedulingRoutes.walkInLine(businessId)) }
                .heightIn(min = 48.dp)
                .padding(horizontal = Spacing.s4)
                .semantics(mergeDescendants = true) { contentDescription = said }
                .testTag("bookingsWalkInLine"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        PantopusIconImage(PantopusIcon.Users, contentDescription = null, size = 16.dp, tint = PantopusColors.primary600)
        Text(
            if (waiting > 0) "Walk-in line · $waiting" else "Walk-in line",
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = PantopusColors.primary600,
        )
    }
}
