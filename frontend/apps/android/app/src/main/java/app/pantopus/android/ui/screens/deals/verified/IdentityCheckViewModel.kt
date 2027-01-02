@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.verified

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.routing.ExternalLinks
import app.pantopus.android.data.api.models.deals.VerifyNeedDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.IdentityBack
import app.pantopus.android.data.deals.IdentityCheckRepository
import app.pantopus.android.data.deals.isUnheard
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.place.verify.fastCheckErrorWords
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class IdentityCheckUi(
    /** Stripe's page is being asked for. */
    val opening: Boolean = false,
    /** Stripe's page, for the screen to open once. */
    val openUrl: String? = null,
    val said: String? = null,
) {
    override fun toString(): String = "IdentityCheckUi"
}

/** Opens Stripe's ID check as a home's does, and reads how it went when the person is back. */
@HiltViewModel
class IdentityCheckViewModel
    @Inject
    constructor(
        private val identity: IdentityCheckRepository,
        private val homes: HomesRepository,
        private val saved: SavedStateHandle,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(IdentityCheckUi())
        val ui: StateFlow<IdentityCheckUi> = _ui.asStateFlow()
        private var following: Job? = null

        fun start(
            back: IdentityBack,
            onRead: () -> Unit,
        ) {
            if (_ui.value.opening) return
            _ui.update { it.copy(opening = true, said = null) }
            viewModelScope.launch {
                when (val answer = identity.start(back)) {
                    is NetworkResult.Success -> {
                        val url = answer.data.verificationUrl
                        when {
                            // Done already, or being looked at.
                            url == null -> follow(null, onRead)
                            ExternalLinks.isIdentityPage(url) -> {
                                saved[OPENED] = true
                                _ui.update { it.copy(openUrl = url) }
                            }
                            else -> _ui.update { it.copy(said = DealWords.UNHEARD) }
                        }
                    }
                    is NetworkResult.Failure ->
                        _ui.update { it.copy(said = if (answer.error.isUnheard) DealWords.UNHEARD else fastCheckErrorWords(answer.error)) }
                }
                _ui.update { it.copy(opening = false) }
            }
        }

        fun opened() = _ui.update { it.copy(openUrl = null) }

        /** The page is in front. [shown]: how the check stands on it. */
        fun returned(
            shown: String?,
            onRead: () -> Unit,
        ) {
            if (saved.get<Boolean>(OPENED) == true || shown == VerifyNeedDto.CHECKING) follow(shown, onRead)
        }

        /** Asks a few times while Stripe is still looking. The page is read again whenever it stands differently. */
        private fun follow(
            shown: String?,
            onRead: () -> Unit,
        ) {
            following?.cancel()
            following =
                viewModelScope.launch {
                    var last = shown
                    repeat(ROUNDS) { round ->
                        if (round > 0) delay(EVERY_MS)
                        val now = (identity.read() as? NetworkResult.Success)?.data?.need?.state ?: return@launch
                        if (now != last) onRead()
                        last = now
                        if (now != VerifyNeedDto.CHECKING) {
                            saved[OPENED] = false
                            return@launch
                        }
                    }
                }
        }

        /** The street of the home that is verified, for the sheet's title. */
        suspend fun addressOf(homeId: String): String =
            homes.myHomesStored().data?.homes.orEmpty().firstOrNull { it.id.equals(homeId, ignoreCase = true) }?.address.orEmpty()

        private companion object {
            const val OPENED = "identityCheckOpened"
            const val EVERY_MS = 3_000L
            const val ROUNDS = 11
        }
    }
