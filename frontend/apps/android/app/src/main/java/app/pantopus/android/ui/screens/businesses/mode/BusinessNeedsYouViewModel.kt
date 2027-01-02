package app.pantopus.android.ui.screens.businesses.mode

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessNeedsYouDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessesRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What needs this member at the business, as it was last read. */
data class BusinessNeeds(
    /** The last list read. One that couldn't be read again stays, and a line under it says so. */
    val list: BusinessNeedsYouDto? = null,
    val reading: Boolean = false,
    /** The last read failed, which is never the same as nothing. */
    val failed: Boolean = false,
    /** Nothing has answered yet. */
    val firstRead: Boolean = true,
    /** There is no list: the server is older than this app, or the read failed. The counted lines stand in its place. */
    val missing: Boolean = false,
)

/** "What needs you" on Business Mode's Home. A person who lost their role sees the rows go at the next read. */
@HiltViewModel
class BusinessNeedsYouViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
    ) : ViewModel() {
        private val _needs = MutableStateFlow(BusinessNeeds())
        val needs: StateFlow<BusinessNeeds> = _needs.asStateFlow()

        private var reads = 0

        suspend fun read(businessId: String) {
            val read = ++reads
            _needs.update { it.copy(reading = true) }
            val answer = businesses.needsYou(businessId)
            currentCoroutineContext().ensureActive()
            // A newer read says it.
            if (read != reads) return
            _needs.update { now ->
                when (answer) {
                    is NetworkResult.Success -> BusinessNeeds(list = answer.data, firstRead = false)
                    is NetworkResult.Failure ->
                        when (answer.error) {
                            is NetworkError.Forbidden -> BusinessNeeds(firstRead = false)
                            // A server without the list: as it was before.
                            NetworkError.NotFound -> BusinessNeeds(list = now.list, firstRead = false, missing = now.list == null)
                            else -> BusinessNeeds(list = now.list, failed = true, firstRead = false, missing = now.list == null)
                        }
                }
            }
        }

        fun retry(businessId: String) {
            viewModelScope.launch { read(businessId) }
        }
    }
