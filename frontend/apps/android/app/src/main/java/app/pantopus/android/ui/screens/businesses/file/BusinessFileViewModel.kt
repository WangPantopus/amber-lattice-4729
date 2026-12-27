package app.pantopus.android.ui.screens.businesses.file

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessFileLine
import app.pantopus.android.data.api.models.businesses.BusinessFilePatchRequest
import app.pantopus.android.data.api.models.businesses.BusinessWebsiteChange
import app.pantopus.android.data.api.models.businesses.BusinessWebsiteCheck
import app.pantopus.android.data.api.models.businesses.SetBusinessHoursRequest
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessClaimRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.businesses.ClaimRefusal
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** F1's four states. */
sealed interface BusinessFileUiState {
    data object Loading : BusinessFileUiState

    /** No line any source carries yet (nothing linked). */
    data object Empty : BusinessFileUiState

    data class Loaded(
        val lines: List<BusinessFileLine>,
    ) : BusinessFileUiState {
        /** Licence, bond and insurance: confirm only, shown together. */
        /**
         * The licence, bond and insurance lines: official, confirm-only and carrying a state. Their keys are
         * `<kind>:<record_id>` (or `licence_2`), so they're told apart by these flags, never by the key (as on the web).
         */
        val official: List<BusinessFileLine> get() = lines.filter { it.official && !it.canFix && !it.canHide && it.state != null }
        val others: List<BusinessFileLine> get() = lines - official.toSet()

        /** "3 of 6 lines still need a look": found or missing lines. */
        val needLook: Int get() = lines.count { it.status == STATUS_FOUND || it.status == STATUS_MISSING }
    }

    data class Error(
        val message: String,
    ) : BusinessFileUiState

    companion object {
        const val STATUS_CONFIRMED = "confirmed"
        const val STATUS_FOUND = "found"
        const val STATUS_FIXED = "fixed"
        const val STATUS_MISSING = "missing"
        const val STATUS_HIDDEN = "hidden"
    }
}

/**
 * F1, "Your business file" (`business_file`): every line public records and listings carry about the business, with
 * its source and date; the owner confirms, fixes or hides each. A fix changes what the page shows, never the record;
 * licence, bond and insurance lines can only be confirmed. Each action saves at once (`PATCH …/file`), so it survives
 * a relaunch.
 */
@HiltViewModel
class BusinessFileViewModel
    @Inject
    constructor(
        private val claims: BusinessClaimRepository,
        private val businesses: BusinessesRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_ID_KEY).orEmpty()

        private val _state = MutableStateFlow<BusinessFileUiState>(BusinessFileUiState.Loading)
        val state: StateFlow<BusinessFileUiState> = _state.asStateFlow()

        /** The line a save is running for. */
        private val _busyKey = MutableStateFlow<String?>(null)
        val busyKey: StateFlow<String?> = _busyKey.asStateFlow()

        /** What the business's own website says differently, once the owner asked. */
        private val _website = MutableStateFlow<BusinessWebsiteCheck?>(null)
        val website: StateFlow<BusinessWebsiteCheck?> = _website.asStateFlow()

        /** What the website card is doing: [WEBSITE_READ], [WEBSITE_ALL] or the key of the line being saved. */
        private val _websiteWork = MutableStateFlow<String?>(null)
        val websiteWork: StateFlow<String?> = _websiteWork.asStateFlow()

        private val _toast = MutableStateFlow<String?>(null)
        val toast: StateFlow<String?> = _toast.asStateFlow()

        fun load() {
            viewModelScope.launch {
                if (_state.value !is BusinessFileUiState.Loaded) _state.value = BusinessFileUiState.Loading
                _state.value =
                    when (val result = claims.businessFile(businessId)) {
                        is NetworkResult.Success ->
                            if (result.data.lines.isEmpty()) BusinessFileUiState.Empty else BusinessFileUiState.Loaded(result.data.lines)
                        is NetworkResult.Failure -> BusinessFileUiState.Error(ClaimRefusal.from(result.error).message)
                    }
            }
        }

        fun confirm(key: String) = act(key, ACTION_CONFIRM, null, "Confirmed")

        fun hide(key: String) = act(key, ACTION_HIDE, null, "Hidden from your page")

        fun unhide(key: String) = act(key, ACTION_UNHIDE, null, "Back on your page")

        fun fix(
            key: String,
            value: String,
        ) = act(key, ACTION_FIX, value.trim(), "Saved")

        /** The owner's reply to an official line (1–280 characters); it shows under the line on the public page. */
        fun respond(
            key: String,
            text: String,
        ) = act(key, ACTION_RESPOND, text.trim().take(MAX_RESPONSE), "Your answer is on your page")

        fun unrespond(key: String) = act(key, ACTION_UNRESPOND, null, "Answer removed")

        /**
         * The licence, bond and insurance group's Confirm: every line in turn, each PATCH awaited before the next, under
         * one busy state for the group; the first refusal stops it and is said.
         */
        fun confirmAll(keys: List<String>) {
            if (_busyKey.value != null || keys.isEmpty()) return
            viewModelScope.launch {
                _busyKey.value = keys.first()
                for (key in keys) {
                    val body = BusinessFilePatchRequest(key = key, action = ACTION_CONFIRM, value = null)
                    when (val result = claims.updateBusinessFile(businessId, body)) {
                        is NetworkResult.Success -> _state.update { BusinessFileUiState.Loaded(result.data.lines) }
                        is NetworkResult.Failure -> {
                            _toast.value = ClaimRefusal.from(result.error).message
                            break
                        }
                    }
                }
                _busyKey.value = null
            }
        }

        /** Reads the business's website. Nothing is saved until the owner takes a line. */
        fun checkWebsite() {
            if (_websiteWork.value != null) return
            viewModelScope.launch {
                _websiteWork.value = WEBSITE_READ
                _website.value = null
                when (val result = claims.checkWebsite(businessId)) {
                    is NetworkResult.Success -> _website.value = result.data
                    is NetworkResult.Failure -> _toast.value = ClaimRefusal.from(result.error).message
                }
                _websiteWork.value = null
            }
        }

        /** Saves lines as the website has them: hours to the location, the rest as the owner's own answer. */
        fun take(changes: List<BusinessWebsiteChange>) {
            if (_websiteWork.value != null || _busyKey.value != null || changes.isEmpty()) return
            viewModelScope.launch {
                _websiteWork.value = if (changes.size > 1) WEBSITE_ALL else changes.first().key
                var refused: String? = null
                for (change in changes) {
                    val result = save(change)
                    if (result is NetworkResult.Failure) {
                        refused = ClaimRefusal.from(result.error).message
                        break
                    }
                    _website.update { check -> check?.copy(changes = check.changes.filterNot { it.key == change.key }) }
                }
                (claims.businessFile(businessId) as? NetworkResult.Success)?.let { file ->
                    _state.value = BusinessFileUiState.Loaded(file.data.lines)
                }
                val left = _website.value?.changes.orEmpty()
                _toast.value = refused ?: if (left.isEmpty()) "Your page says what your website says" else "Saved"
                _websiteWork.value = null
            }
        }

        private suspend fun save(change: BusinessWebsiteChange): NetworkResult<Any> {
            val locationId = change.locationId
            val hours = change.hours
            return if (locationId != null && hours != null) {
                businesses.setLocationHours(businessId, locationId, SetBusinessHoursRequest(hours))
            } else {
                claims.updateBusinessFile(businessId, BusinessFilePatchRequest(key = change.key, action = ACTION_FIX, value = change.value))
            }
        }

        fun dismissToast() {
            _toast.value = null
        }

        private fun act(
            key: String,
            action: String,
            value: String?,
            done: String,
        ) {
            if (_busyKey.value != null) return
            viewModelScope.launch {
                _busyKey.value = key
                when (
                    val result =
                        claims.updateBusinessFile(
                            businessId,
                            BusinessFilePatchRequest(key = key, action = action, value = value),
                        )
                ) {
                    is NetworkResult.Success -> {
                        _state.update { BusinessFileUiState.Loaded(result.data.lines) }
                        _toast.value = done
                    }
                    is NetworkResult.Failure -> _toast.value = ClaimRefusal.from(result.error).message
                }
                _busyKey.value = null
            }
        }

        companion object {
            /** The owner dashboard's nav arg, reused by the file route. */
            const val BUSINESS_ID_KEY = "businessId"
            private const val ACTION_CONFIRM = "confirm"
            private const val ACTION_FIX = "fix"
            private const val ACTION_HIDE = "hide"
            private const val ACTION_UNHIDE = "unhide"
            private const val ACTION_RESPOND = "respond"
            private const val ACTION_UNRESPOND = "unrespond"
            const val MAX_RESPONSE = 280
            const val WEBSITE_READ = "read"
            const val WEBSITE_ALL = "all"
        }
    }
