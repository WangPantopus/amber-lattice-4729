@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.mailbox.mailbox_root

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.mailbox.ShreddedMailDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.mailbox.MailboxRepository
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusTextStyle
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.inject.Inject

data class RecentlyShreddedState(
    val loading: Boolean = true,
    val failed: Boolean = false,
    val mail: List<ShreddedMailDto> = emptyList(),
    /** The one being brought back now. */
    val bringing: String? = null,
    val error: String? = null,
    /** One came back: the Mailbox behind reads its lists again. */
    val broughtBack: Boolean = false,
)

/** The mail shredded in the last 30 days that this person could see. Mirrors iOS `RecentlyShreddedModel`. */
@HiltViewModel
class RecentlyShreddedViewModel
    @Inject
    constructor(
        private val repository: MailboxRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow(RecentlyShreddedState())
        val state: StateFlow<RecentlyShreddedState> = _state.asStateFlow()

        fun load() {
            _state.update { RecentlyShreddedState(mail = it.mail, loading = it.mail.isEmpty()) }
            viewModelScope.launch {
                when (val result = repository.shredded()) {
                    is NetworkResult.Success -> _state.update { it.copy(loading = false, failed = false, mail = result.data.mail) }
                    is NetworkResult.Failure -> _state.update { it.copy(loading = false, failed = true) }
                }
            }
        }

        fun bringBack(item: ShreddedMailDto) {
            if (_state.value.bringing != null) return
            _state.update { it.copy(bringing = item.id, error = null) }
            viewModelScope.launch {
                when (repository.restore(item.id)) {
                    is NetworkResult.Success ->
                        _state.update { now ->
                            now.copy(bringing = null, broughtBack = true, mail = now.mail.filterNot { it.id == item.id })
                        }
                    is NetworkResult.Failure ->
                        _state.update { it.copy(bringing = null, error = "Couldn't bring it back. Check your connection and try again.") }
                }
            }
        }
    }

/**
 * "Recently shredded", from the Mailbox's menu, as on the web: who shredded each and until when it can be brought back,
 * which puts it back for everyone who could see it. [onClose] says whether one came back.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun RecentlyShreddedSheet(
    onClose: (broughtBack: Boolean) -> Unit,
    viewModel: RecentlyShreddedViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { viewModel.load() }
    ModalBottomSheet(onDismissRequest = { onClose(state.broughtBack) }, containerColor = PantopusColors.appSurface) {
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = Spacing.s4)
                    .padding(bottom = Spacing.s4)
                    .testTag("recentlyShredded"),
        ) {
            Text(
                "Recently shredded",
                style = PantopusTextStyle.h3,
                color = PantopusColors.appText,
                modifier = Modifier.semantics { heading() },
            )
            Text(
                state.error ?: "Shredded mail stays here for 30 days. Anyone who could see it can bring it back.",
                style = PantopusTextStyle.small,
                color = if (state.error == null) PantopusColors.appTextSecondary else PantopusColors.error,
                modifier = Modifier.padding(top = Spacing.s1, bottom = Spacing.s3),
            )
            when {
                state.loading ->
                    Box(Modifier.fillMaxWidth().padding(Spacing.s5), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = PantopusColors.primary600)
                    }
                state.failed ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "Couldn't load it. Check your connection.",
                            style = PantopusTextStyle.body,
                            color = PantopusColors.appText,
                            modifier = Modifier.weight(1f),
                        )
                        TextButton(onClick = viewModel::load) { Text("Try again", color = PantopusColors.primary600) }
                    }
                state.mail.isEmpty() -> Text("Nothing shredded.", style = PantopusTextStyle.body, color = PantopusColors.appText)
                else ->
                    LazyColumn {
                        items(state.mail, key = { it.id }) { item ->
                            ShreddedRow(item, bringing = state.bringing == item.id, enabled = state.bringing == null) {
                                viewModel.bringBack(item)
                            }
                            HorizontalDivider(color = PantopusColors.appBorder)
                        }
                    }
            }
        }
    }
}

@Composable
private fun ShreddedRow(
    item: ShreddedMailDto,
    bringing: Boolean,
    enabled: Boolean,
    onBringBack: () -> Unit,
) {
    val title = item.displayTitle?.takeIf(String::isNotBlank) ?: item.subject?.takeIf(String::isNotBlank) ?: "Untitled"
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(vertical = Spacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = PantopusTextStyle.body, color = PantopusColors.appText, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(shreddedLine(item), style = PantopusTextStyle.caption, color = PantopusColors.appTextSecondary)
        }
        TextButton(
            onClick = onBringBack,
            enabled = enabled,
            modifier = Modifier.testTag("recentlyShredded.bringBack").semantics { contentDescription = "Bring back $title" },
        ) {
            Text(if (bringing) "Bringing it back…" else "Bring it back", color = PantopusColors.primary600)
        }
    }
}

/** "Shredded by Sam · Dec 24. You can bring it back until Jan 23." */
internal fun shreddedLine(item: ShreddedMailDto): String {
    val by = if (item.deletedByMe == true) " by you" else item.deletedByName?.let { " by $it" }.orEmpty()
    return "Shredded$by · ${dayOf(item.deletedAt)}. You can bring it back until ${dayOf(item.restorableUntil)}."
}

private fun dayOf(at: String): String =
    runCatching {
        OffsetDateTime.parse(at).atZoneSameInstant(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("MMM d", Locale.getDefault()))
    }.getOrDefault("")
