package app.pantopus.android.ui.screens.feed.reinvented

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.moments.MomentsUnsent
import app.pantopus.android.data.moments.UnsentMoment
import app.pantopus.android.data.plans.PlanLocationResolver
import app.pantopus.android.ui.components.CompactButton
import app.pantopus.android.ui.components.CompactButtonSize
import app.pantopus.android.ui.screens.shared.list_of_rows.CompactButtonVariant
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.Radii
import app.pantopus.android.ui.theme.Spacing
import coil.compose.AsyncImage
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.Date
import javax.inject.Inject

/** What the card over the list knows beside the Moment itself. */
data class UnsentMomentUi(
    val sending: Boolean = false,
    /** Why the last try didn't go. */
    val problem: String? = null,
)

@HiltViewModel
class UnsentMomentViewModel
    @Inject
    constructor(
        private val unsent: MomentsUnsent,
        private val auth: AuthRepository,
        private val locations: PlanLocationResolver,
    ) : ViewModel() {
        val waiting: StateFlow<List<UnsentMoment>> = unsent.waiting

        private val _ui = MutableStateFlow(UnsentMomentUi())
        val ui: StateFlow<UnsentMomentUi> = _ui.asStateFlow()

        fun read() {
            val account = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id ?: return
            viewModelScope.launch { unsent.load(account) }
        }

        fun send(moment: UnsentMoment) {
            if (_ui.value.sending) return
            _ui.value = UnsentMomentUi(sending = true)
            viewModelScope.launch {
                val problem = unsent.send(moment) { locations.newFix()?.let { Triple(it.latitude, it.longitude, it.at) } }
                _ui.value = UnsentMomentUi(problem = problem)
            }
        }

        fun discard(moment: UnsentMoment) {
            unsent.discard(moment)
            _ui.update { it.copy(problem = null) }
        }
    }

/**
 * "One Moment wasn't posted." over Pulse's list, after the app was closed before the server had it ([MomentsUnsent]): its
 * picture and words, "Continue sharing" and "Discard". With more than one waiting they are offered one by one.
 */
@Composable
internal fun UnsentMomentCard(viewModel: UnsentMomentViewModel = hiltViewModel()) {
    val waiting by viewModel.waiting.collectAsStateWithLifecycle()
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    var asksDiscard by remember { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        viewModel.read()
        onPauseOrDispose { }
    }
    val first = waiting.firstOrNull() ?: return
    val shape = RoundedCornerShape(Radii.lg)
    Column(
        modifier =
            Modifier
                .padding(horizontal = Spacing.s3)
                .fillMaxWidth()
                .clip(shape)
                .background(PantopusColors.appSurface)
                .border(1.dp, PantopusColors.appBorder, shape)
                .padding(Spacing.s3)
                .testTag("momentsUnsent"),
        verticalArrangement = Arrangement.spacedBy(Spacing.s3),
    ) {
        UnsentMomentHead(first, waiting.size, ui.problem)
        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s2)) {
            CompactButton(
                title = if (ui.sending) "Sharing…" else "Continue sharing",
                variant = CompactButtonVariant.Primary,
                size = CompactButtonSize.Footer,
                onClick = { viewModel.send(first) },
                modifier = Modifier.weight(1f).testTag("momentsUnsent.continue"),
            )
            CompactButton(
                title = "Discard",
                variant = CompactButtonVariant.Ghost,
                size = CompactButtonSize.Footer,
                onClick = { if (!ui.sending) asksDiscard = true },
                modifier = Modifier.weight(1f).testTag("momentsUnsent.discard"),
            )
        }
    }
    if (asksDiscard) {
        AlertDialog(
            onDismissRequest = { asksDiscard = false },
            title = { Text("Discard this Moment?") },
            text = { Text("Its picture and words are only on this phone. They will be gone.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        asksDiscard = false
                        viewModel.discard(first)
                    },
                ) { Text("Discard", color = PantopusColors.error) }
            },
            dismissButton = { TextButton(onClick = { asksDiscard = false }) { Text("Keep") } },
        )
    }
}

/** Its picture, that it wasn't posted, its words, and why the last try didn't go. */
@Composable
private fun UnsentMomentHead(
    moment: UnsentMoment,
    count: Int,
    problem: String?,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(Spacing.s3)) {
        moment.picture?.let {
            AsyncImage(
                model = it,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.width(48.dp).height(60.dp).clip(RoundedCornerShape(Radii.sm)),
            )
        }
        Column(verticalArrangement = Arrangement.spacedBy(Spacing.s1), modifier = Modifier.weight(1f)) {
            Text(
                if (count == 1) "One Moment wasn't posted." else "$count Moments weren't posted. This is the first.",
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = PantopusColors.appText,
            )
            Text(
                detail(moment),
                fontSize = 13.sp,
                color = PantopusColors.appTextSecondary,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )
            problem?.let {
                Text(it, fontSize = 13.sp, color = PantopusColors.error, modifier = Modifier.testTag("momentsUnsent.problem"))
            }
        }
    }
}

/** Its words, or when it was made; and what of it isn't kept. */
@Composable
private fun detail(moment: UnsentMoment): String {
    val at = DateFormat.getTimeFormat(LocalContext.current).format(Date(moment.created))
    val words = moment.words?.let { "“$it”" } ?: "Made $at, and only on this phone."
    return if (moment.losesSound) "$words Its recorded sound wasn't kept." else words
}
