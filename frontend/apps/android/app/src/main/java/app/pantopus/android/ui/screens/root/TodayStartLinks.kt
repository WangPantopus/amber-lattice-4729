@file:Suppress("MatchingDeclarationName")

package app.pantopus.android.ui.screens.root

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.navigation.NavHostController
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.homes.MyHomesResponse
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.ui.screens.place.today.TodayStart
import app.pantopus.android.ui.screens.place.today.TodayStarts
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Whether the person has a home to search from: "Buy something" and "Find work" start there. */
@HiltViewModel
class TodayStartsViewModel
    @Inject
    constructor(
        private val homes: HomesRepository,
    ) : ViewModel() {
        private val _hasHome = MutableStateFlow(homes.myHomesCopy()?.hasOne())

        /** Null until their homes are read. */
        val hasHome: StateFlow<Boolean?> = _hasHome.asStateFlow()

        /** The screens' shared copy. A read that failed doesn't take the links away: their pages say what is missing. */
        fun read() {
            viewModelScope.launch { _hasHome.value = homes.myHomesStored().data?.hasOne() ?: _hasHome.value ?: true }
        }

        private fun MyHomesResponse.hasOne(): Boolean = homes.any { it.hasValidListContext }
    }

/** Today's four links: Buy with Pantopus, a new listing, posting a task and Find work with Pantopus, each while it is on. */
@Composable
internal fun TodayStartLinks(
    nav: NavHostController,
    viewModel: TodayStartsViewModel = hiltViewModel(),
) {
    val hasHome by viewModel.hasHome.collectAsStateWithLifecycle()
    LifecycleStartEffect(viewModel) {
        viewModel.read()
        onStopOrDispose { }
    }
    val buy = rememberFindItemOpener(nav)?.takeIf { hasHome != false }
    val work = rememberFindWorkOpener(nav)?.takeIf { hasHome != false }
    val waiting = hasHome == null
    TodayStarts(
        listOfNotNull(
            buy?.let { open -> TodayStart("buy", PantopusIcon.ShoppingBag, "Buy something", waiting) { open("", null) } },
            TodayStart("sell", PantopusIcon.Tag, "Sell something") { nav.openOnce(composeListingRoute()) }
                .takeIf { LaunchFeatures.marketplace },
            TodayStart("help", PantopusIcon.Hand, "Find help") { nav.openOnce(postTaskRoute()) }.takeIf { LaunchFeatures.openGigs },
            work?.let { open -> TodayStart("work", PantopusIcon.Briefcase, "Find work", waiting, open) },
        ),
    )
}
