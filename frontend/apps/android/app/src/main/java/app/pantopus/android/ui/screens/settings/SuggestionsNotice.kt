@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.security.AppLockManager
import app.pantopus.android.data.ai.AiNotice
import app.pantopus.android.data.ai.AiNoticeCopy
import app.pantopus.android.data.api.models.hub.NotificationPreferences
import app.pantopus.android.data.api.models.hub.NotificationPreferencesPatch
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import app.pantopus.android.data.hub.NotificationPreferencesRepository
import app.pantopus.android.ui.screens.homes.HomeCopyLifecycle
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimSessionScope
import app.pantopus.android.ui.screens.homes.claim_review.HomeClaimSessionScopeFactory
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListGroup
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListRow
import app.pantopus.android.ui.screens.shared.grouped_list.RowControl
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The switch's name (AI assistant phase 2 contract §3.4): the notice's title and the Settings row's label. */
const val SUGGESTIONS_TITLE = "Suggestions from Pantopus"

/** What Suggestions are (contract §3.4): the notice's words under its title, and the Settings switch's caption. */
const val SUGGESTIONS_CAPTION = "A morning brief with buttons, and at most two suggestions a day, never during quiet hours."

/**
 * The one-time Suggestions notice (AI assistant phase 2 contract §3.4), built like [BriefingNotice]: it asks while the
 * server holds no answer, on a server that has Suggestions. Turn on and Not now each save their answer, so it never
 * comes back; it can't be closed without one. While the briefing notice shows, or something else is asking
 * ([waiting]), it waits; and after the briefing notice it waits for the next launch, never right behind it.
 */
@Composable
fun SuggestionsNotice(
    waiting: Boolean,
    viewModel: SuggestionsNoticeViewModel = hiltViewModel(),
) {
    val locked by viewModel.locked.collectAsStateWithLifecycle()
    if (locked) return
    val preferences by viewModel.preferences.collectAsStateWithLifecycle()
    val saving by viewModel.saving.collectAsStateWithLifecycle()
    val error by viewModel.error.collectAsStateWithLifecycle()
    HomeCopyLifecycle(viewModel::enter, viewModel::leave)
    LaunchedEffect(waiting) { if (!waiting) viewModel.recheck() }
    val links = LocalUriHandler.current
    if (waiting || preferences == null || BriefingNoticeLaunch.shown) return
    AlertDialog(
        onDismissRequest = {},
        title = { Text(SUGGESTIONS_TITLE) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text("$SUGGESTIONS_CAPTION\n\n${AiNoticeCopy.SUGGESTIONS}")
                TextButton(
                    onClick = { links.openUri(AiNoticeCopy.PRIVACY_URL) },
                    contentPadding = PaddingValues(0.dp),
                    modifier = Modifier.testTag("suggestionsNoticePrivacy"),
                ) { Text("Privacy policy", textDecoration = TextDecoration.Underline) }
                Text("You can change this in Settings → Notifications." + (error?.let { "\n\n$it" } ?: ""))
            }
        },
        confirmButton = {
            TextButton(
                onClick = { viewModel.choose(true) },
                enabled = !saving,
                modifier = Modifier.testTag("suggestionsNoticeTurnOn"),
            ) { Text("Turn on") }
        },
        dismissButton = {
            TextButton(
                onClick = { viewModel.choose(false) },
                enabled = !saving,
                modifier = Modifier.testTag("suggestionsNoticeNotNow"),
            ) { Text("Not now") }
        },
        // One tap answers it; closing it without one would only bring it back.
        properties = DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false),
        modifier = Modifier.testTag("suggestionsNotice"),
    )
}

/**
 * Settings → Notifications: Suggestions from Pantopus (AI assistant phase 2 contract §3.4), on a server that has them. The
 * switch, and while it is on, "Reset 'Fewer like this'" with how many kinds are muted, or what they wait for (mirrors iOS).
 */
internal fun suggestionsGroup(
    prefs: NotificationPreferences,
    standing: AiNotice.Standing?,
): GroupedListGroup? {
    if (!prefs.supportsSuggestions) return null
    val on = prefs.suggestionsEnabled == true
    return GroupedListGroup(
        id = NotificationSettingsViewModel.GroupId.SUGGESTIONS,
        overline = "Suggestions",
        rows =
            listOfNotNull(
                GroupedListRow(
                    id = NotificationSettingsViewModel.RowId.SUGGESTIONS,
                    label = SUGGESTIONS_TITLE,
                    subtext = SUGGESTIONS_CAPTION,
                    control = RowControl.Toggle(on),
                ),
                if (on) suggestionsWaitRow(standing) ?: suggestionsResetRow(prefs.activeSuggestionMutes()) else null,
            ),
    )
}

private fun suggestionsResetRow(muted: Int): GroupedListRow =
    GroupedListRow(
        id = NotificationSettingsViewModel.RowId.SUGGESTIONS_RESET,
        label = "Reset “Fewer like this”",
        subtext = if (muted == 0) "Nothing is muted right now" else "Bring back the suggestions you asked to see less of",
        control =
            RowControl.ChipStatus(
                label = if (muted == 0) "None" else "$muted muted",
                tone = if (muted == 0) RowControl.ChipTone.Neutral else RowControl.ChipTone.Info,
                includesChevron = false,
            ),
    )

/** In place of the reset row while the switch is on and nothing is written: why, and the way on. */
private fun suggestionsWaitRow(standing: AiNotice.Standing?): GroupedListRow? {
    val (label, subtext) =
        when (standing) {
            AiNotice.Standing.WaitsForOk ->
                "Waiting for your OK" to
                    "Pantopus AI writes suggestions. Until you say yes, your morning briefing comes without them."
            AiNotice.Standing.Off ->
                "Turn on Pantopus AI" to
                    "It writes suggestions, and it’s off. Until it’s on, your morning briefing comes without them."
            AiNotice.Standing.Ready, null -> return null
        }
    return GroupedListRow(
        id = NotificationSettingsViewModel.RowId.SUGGESTIONS_WAIT,
        label = label,
        subtext = subtext,
        control = RowControl.Chevron,
    )
}

/**
 * The Pantopus AI notice ([AiNotice]), once by itself, for somebody whose Suggestions were on before the app asked who may
 * run them: their morning brief is the plain one until they answer, and nothing else tells them why. On Today, while
 * nothing else is up ([quiet]). "Not now" is an answer too, and Settings → Notifications keeps the way back.
 */
@Composable
internal fun SuggestionsWaitForOk(
    quiet: Boolean,
    settle: suspend () -> Unit,
    viewModel: SuggestionsNoticeViewModel = hiltViewModel(),
) {
    val owed by viewModel.owesAiNotice.collectAsStateWithLifecycle()
    // The notice itself ends the quiet: it is asked for in the view model's own scope.
    LaunchedEffect(quiet, owed) {
        if (!quiet || !owed || BriefingNoticeLaunch.shown) return@LaunchedEffect
        settle()
        viewModel.askAboutAi()
    }
}

@HiltViewModel
class SuggestionsNoticeViewModel
    @Inject
    constructor(
        private val repository: NotificationPreferencesRepository,
        private val scopes: HomeClaimSessionScopeFactory,
        appLock: AppLockManager,
        private val aiNotice: AiNotice? = null,
    ) : ViewModel() {
        val locked = appLock.isLocked
        private var entryScope: CoroutineScope? = null
        private var session: HomeClaimSessionScope? = null
        private var active = false
        private val _preferences = MutableStateFlow<NotificationPreferences?>(null)

        /** The preferences that call for the notice; null hides it. */
        val preferences = _preferences.asStateFlow()
        private val _saving = MutableStateFlow(false)
        val saving = _saving.asStateFlow()
        private val _error = MutableStateFlow<String?>(null)
        val error = _error.asStateFlow()
        private val _owesAiNotice = MutableStateFlow(false)

        /** Suggestions are on, and this person hasn't been asked about Pantopus AI. */
        val owesAiNotice = _owesAiNotice.asStateFlow()

        fun askAboutAi() {
            if (!_owesAiNotice.value) return
            _owesAiNotice.value = false
            // Asked meanwhile, by a use of Pantopus AI: then not again.
            viewModelScope.launch { if (aiNotice?.mayComeByItself() == true) aiNotice.allows(AiNoticeCopy.SUGGESTIONS_WAIT) }
        }

        fun enter() {
            active = true
            val entry = CoroutineScope(viewModelScope.coroutineContext + Job(viewModelScope.coroutineContext[Job]))
            entryScope?.cancel()
            entryScope = entry
            val scope = scopes.create(entry)
            session = scope
            entry.launch {
                scope.invalidated.collect { if (it) _preferences.value = null }
            }
            entry.launch {
                if (!scope.confirmCurrent()) return@launch
                val response = repository.preferences()
                if (!active || !scope.confirmCurrent()) return@launch
                if (response !is NetworkResult.Success) return@launch
                _preferences.value = response.data.takeIf(::asks)
                _owesAiNotice.value = response.data.suggestionsEnabled == true && aiNotice?.mayComeByItself() == true
            }
        }

        fun leave() {
            active = false
            entryScope?.cancel()
            _preferences.value = null
            _owesAiNotice.value = false
            _saving.value = false
        }

        /** The briefing notice closed: Settings may have answered meanwhile (the stored copy holds what it saved). */
        fun recheck() {
            val entry = entryScope ?: return
            if (_preferences.value == null) return
            entry.launch {
                val stored = repository.preferencesStored(force = false).data ?: return@launch
                if (!asks(stored)) _preferences.value = null
            }
        }

        /**
         * Turn on (true) or Not now (false), saved as the person's answer. A failed Turn on stays up to try again;
         * a failed Not now closes, and the notice asks again on the next launch.
         */
        fun choose(enabled: Boolean) {
            val scope = session ?: return
            val entry = entryScope ?: return
            if (_saving.value || !active || _preferences.value == null) return
            _saving.value = true
            _error.value = null
            entry.launch {
                try {
                    scope.requireCurrent()
                    val result =
                        repository.updatePreferences(
                            NotificationPreferencesPatch(suggestionsEnabled = enabled),
                            dispatchGuard =
                                AuthenticatedDispatchGuard { credentials ->
                                    check(active)
                                    scope.requireDispatchCredentials(credentials)
                                },
                        )
                    if (!active || !scope.confirmCurrent()) return@launch
                    if ((result is NetworkResult.Success && result.data.suggestionsEnabled != null) || !enabled) {
                        _preferences.value = null
                        // This notice says who runs Pantopus AI too: the assistant doesn't ask again.
                        if (enabled) aiNotice?.agreed()
                    } else {
                        _error.value = TURN_ON_FAILED
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: IllegalStateException) {
                    if (scope.isCurrent && enabled) _error.value = TURN_ON_FAILED else _preferences.value = null
                } finally {
                    if (entryScope === entry) _saving.value = false
                }
            }
        }

        /** Asked while the server knows the switch and holds no answer. */
        private fun asks(preferences: NotificationPreferences): Boolean =
            preferences.supportsSuggestions && preferences.suggestionsEnabled == null

        private companion object {
            const val TURN_ON_FAILED = "Couldn’t turn on Suggestions. You can turn them on in Settings → Notifications."
        }
    }
