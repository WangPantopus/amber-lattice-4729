package app.pantopus.android.ui.screens.businesses.localrequests

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.localrequests.LocalRequestKindDto
import app.pantopus.android.data.api.models.localrequests.LocalRequestSettingsDto
import app.pantopus.android.data.api.models.localrequests.PauseLocalRequests
import app.pantopus.android.data.api.models.localrequests.SaveLocalRequestSettings
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.LocalRequestsRepository
import app.pantopus.android.data.businesses.moneyMessage
import app.pantopus.android.data.businesses.refusalCode
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Until when it rests (`POST …/pause`). */
enum class LocalRequestPause(
    val label: String,
    val wire: String,
) {
    Tomorrow("Tomorrow", "tomorrow"),
    Monday("Next Monday", "monday"),
    Open("Until I start again", "open"),
}

/** What is on the page, until it is saved. */
data class LocalRequestDraft(
    val on: Boolean,
    val kinds: List<String>,
    val miles: Int,
    val perDay: Int,
    /** Typed dollars; empty for any. */
    val smallest: String,
) {
    companion object {
        fun of(saved: LocalRequestSettingsDto) =
            LocalRequestDraft(
                on = saved.on,
                kinds = saved.kinds,
                miles = saved.radiusMiles,
                perDay = saved.perDay,
                smallest = saved.minJobCents?.let(MoneyText::dollarsField).orEmpty(),
            )
    }
}

enum class LocalRequestPhase {
    Loading,
    Loaded,

    /** Off for this person. */
    Unavailable,

    /** On the team, without the right to send quotes. */
    Forbidden,
    Failed,
}

data class LocalRequestSettingsUi(
    val phase: LocalRequestPhase = LocalRequestPhase.Loading,
    val failure: String = "",
    val saved: LocalRequestSettingsDto? = null,
    val draft: LocalRequestDraft? = null,
    val saving: Boolean = false,
    val problem: String? = null,
    /** A kind tapped without its license in force. */
    val needsLicense: LocalRequestKindDto? = null,
    /** "Saved. …", once. */
    val said: String? = null,
) {
    val dirty: Boolean get() = saved != null && draft != null && draft != LocalRequestDraft.of(saved)

    /** Saving as it stands turns it on again, for the person who does. */
    val canSave: Boolean get() = dirty || saved?.needs?.contains(LocalRequestNeed.TurnOnAgain.wire) == true

    /** The kinds it can have first; those that need a license it doesn't have after them. */
    val kinds: List<LocalRequestKindDto> get() = saved?.options?.kinds.orEmpty().sortedBy { !it.available }

    /** The chosen kinds whose license isn't in force any more, in words; null without one. */
    val lapsed: String?
        get() {
            val labels =
                saved?.kindsWithoutLicence.orEmpty().filter { it in draft?.kinds.orEmpty() }.map { key ->
                    saved?.options?.kinds?.firstOrNull { it.key == key }?.label ?: key
                }
            if (labels.isEmpty()) return null
            return "${labels.joinToString(", ")}: we can’t see a license in force, so none of these tasks are shown."
        }
}

/**
 * "Local requests" (`GET`/`PUT /api/businesses/:id/local-requests`): which new public tasks are shown to this business, how
 * many, and a pause. The person edits a copy; what comes back is what is shown. A change made from an older copy is refused
 * by the server, and how it stands now is shown instead.
 */
@HiltViewModel
class LocalRequestSettingsViewModel
    @Inject
    constructor(
        private val repo: LocalRequestsRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle[LocalRequestPages.BUSINESS_KEY] ?: ""
        private val _ui = MutableStateFlow(LocalRequestSettingsUi())
        val ui: StateFlow<LocalRequestSettingsUi> = _ui.asStateFlow()

        fun load() {
            if (_ui.value.saving) return
            viewModelScope.launch {
                val result = repo.settings(businessId)
                // Back from a page it opened: what is being changed stays, and is saved over the copy it was made from.
                if (_ui.value.dirty || _ui.value.saving) return@launch
                when (result) {
                    is NetworkResult.Success -> adopt(result.data)
                    is NetworkResult.Failure -> if (_ui.value.saved == null) failed(result.error)
                }
            }
        }

        private fun failed(error: NetworkError) =
            _ui.update {
                when (error) {
                    is NetworkError.NotFound -> it.copy(phase = LocalRequestPhase.Unavailable)
                    is NetworkError.Forbidden -> it.copy(phase = LocalRequestPhase.Forbidden)
                    else -> it.copy(phase = LocalRequestPhase.Failed, failure = error.moneyMessage("We couldn’t load this."))
                }
            }

        private fun adopt(answer: LocalRequestSettingsDto) =
            _ui.update { it.copy(phase = LocalRequestPhase.Loaded, saved = answer, draft = LocalRequestDraft.of(answer)) }

        fun change(edit: (LocalRequestDraft) -> LocalRequestDraft) {
            if (_ui.value.saving) return
            _ui.update { ui -> ui.copy(draft = ui.draft?.let(edit), problem = null) }
        }

        fun toggle(kind: LocalRequestKindDto) {
            val saved = _ui.value.saved ?: return
            val chosen = _ui.value.draft?.kinds ?: return
            when {
                kind.key in chosen -> change { it.copy(kinds = it.kinds - kind.key) }
                !kind.available -> _ui.update { it.copy(needsLicense = kind) }
                chosen.size >= saved.options.maxKinds -> problem("Choose up to ${saved.options.maxKinds} kinds of work.")
                else -> change { it.copy(kinds = it.kinds + kind.key) }
            }
        }

        fun closeLicense() = _ui.update { it.copy(needsLicense = null) }

        fun wasSaid() = _ui.update { it.copy(said = null) }

        private fun problem(words: String) = _ui.update { it.copy(problem = words) }

        fun save() {
            val saved = _ui.value.saved ?: return
            val draft = _ui.value.draft ?: return
            val typed = draft.smallest.trim()
            val cents = typed.takeIf { it.isNotEmpty() }?.let(MoneyText::centsFromDollars)
            when {
                typed.isNotEmpty() && cents == null -> problem("Enter the smallest job as a dollar amount, or leave it empty.")
                draft.on && draft.kinds.isEmpty() -> problem("Choose at least one kind of work.")
                else ->
                    run(if (draft.on) "Saved. New tasks that fit show in Quotes." else "Saved. Local requests are off.") {
                        repo.save(
                            businessId,
                            SaveLocalRequestSettings(
                                expectedRevision = saved.revision,
                                on = draft.on,
                                kinds = draft.kinds,
                                radiusMiles = draft.miles,
                                perDay = draft.perDay,
                                minJobCents = cents,
                            ),
                        )
                    }
            }
        }

        /** Null starts it again. */
        fun pause(until: LocalRequestPause?) {
            val saved = _ui.value.saved ?: return
            run(if (until == null) "Started again." else "Paused.") {
                repo.pause(businessId, PauseLocalRequests(saved.revision, until?.wire))
            }
        }

        private fun run(
            said: String,
            call: suspend () -> NetworkResult<LocalRequestSettingsDto>,
        ) {
            if (_ui.value.saving) return
            _ui.update { it.copy(saving = true, problem = null) }
            viewModelScope.launch {
                when (val result = call()) {
                    is NetworkResult.Success -> {
                        adopt(result.data)
                        _ui.update { it.copy(said = said) }
                    }
                    is NetworkResult.Failure ->
                        if (result.error.refusalCode() == CHANGED) {
                            takeTheirs()
                        } else {
                            problem(result.error.moneyMessage("We couldn’t save that. Please try again."))
                        }
                }
                _ui.update { it.copy(saving = false) }
            }
        }

        /** Somebody else saved first: theirs is shown, and why what was picked here is gone. */
        private suspend fun takeTheirs() {
            val now = (repo.settings(businessId) as? NetworkResult.Success)?.data
            if (now == null) {
                problem("$THEIRS Open this page again to see how it stands.")
            } else {
                adopt(now)
                problem("$THEIRS This is how it stands now.")
            }
        }

        private companion object {
            const val CHANGED = "LOCAL_REQUESTS_CHANGED"
            const val THEIRS = "Somebody else changed this first, so your change wasn’t saved."
        }
    }

/** What keeps tasks from being shown, and where to see to it. */
enum class LocalRequestNeed(
    val wire: String,
    val words: String,
    val link: String?,
    val door: LocalRequestDoor?,
) {
    Publish(
        "publish",
        "Publish your page first. Tasks are only shown to businesses people can look up.",
        "Open your profile",
        LocalRequestDoor.Page,
    ),
    Location(
        "location",
        "Add a location first, so we know which tasks are near you.",
        "Add a location",
        LocalRequestDoor.Places,
    ),
    Service("service", "Add a service you offer first.", "Add a service", LocalRequestDoor.Catalog),
    TurnOnAgain(
        "turn_on_again",
        "Whoever turned this on can’t send quotes here any more, so no new tasks are shown. Save to turn it on yourself.",
        null,
        null,
    ),
    ;

    companion object {
        /** The first one this app knows: the server names them in the order to do them. */
        fun firstOf(needs: List<String>): LocalRequestNeed? = needs.firstNotNullOfOrNull { need -> entries.firstOrNull { it.wire == need } }
    }
}

/** The business's own pages that these open: its page, its places, its catalog and its record. */
enum class LocalRequestDoor { Page, Places, Catalog, Record }
