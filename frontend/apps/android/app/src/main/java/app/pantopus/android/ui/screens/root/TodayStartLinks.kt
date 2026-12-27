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

/** Whether the person has a home to search from: Pantopus's own searches start there. */
@HiltViewModel
class TodayStartsViewModel
    @Inject
    constructor(
        private val homes: HomesRepository,
    ) : ViewModel() {
        private val _hasHome = MutableStateFlow(homes.myHomesCopy()?.hasOne())

        /** Null until their homes are read. */
        val hasHome: StateFlow<Boolean?> = _hasHome.asStateFlow()

        /** The screens' shared copy. */
        fun read() {
            viewModelScope.launch { _hasHome.value = homes.myHomesStored().data?.hasOne() ?: _hasHome.value }
        }

        private fun MyHomesResponse.hasOne(): Boolean = homes.any { it.hasValidListContext }
    }

/**
 * Today's four links, for everybody while the Marketplace and Tasks are on: Buy with Pantopus, a new listing, posting a task
 * and Find work with Pantopus. Who can't start one of the two searches yet comes to the Marketplace and the list of tasks.
 */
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
    // Homes that couldn't be read don't stand in the way: the search's page says what is missing.
    val buy = rememberFindItemOpener(nav)?.takeIf { hasHome != false }
    val work = rememberFindWorkOpener(nav)?.takeIf { hasHome != false }
    TodayStarts(
        buildList {
            if (LaunchFeatures.marketplace) {
                add(
                    TodayStart("buy", PantopusIcon.ShoppingBag, "Buy something") {
                        buy?.invoke("", null) ?: nav.openOnce(marketplaceRoute())
                    },
                )
                add(TodayStart("sell", PantopusIcon.Tag, "Sell something") { nav.openOnce(composeListingRoute()) })
            }
            if (LaunchFeatures.openGigs) {
                add(TodayStart("help", PantopusIcon.Hand, "Find help") { nav.openOnce(postTaskRoute()) })
                add(TodayStart("work", PantopusIcon.Briefcase, "Find work") { work?.invoke() ?: nav.openOnce(tasksRoute()) })
            }
        },
    )
}
