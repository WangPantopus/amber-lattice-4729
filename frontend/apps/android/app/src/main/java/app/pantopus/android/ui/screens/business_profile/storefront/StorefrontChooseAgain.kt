@file:Suppress("PackageNaming", "MatchingDeclarationName")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.businesses.BusinessCatalogItemDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessPagesRepository
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.data.orders.BagLine
import app.pantopus.android.data.orders.StorefrontBagStore
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

sealed interface ChooseAgainState {
    data object Reading : ChooseAgainState

    data class Ready(val item: StorefrontItem) : ChooseAgainState

    /** It isn't sold now, or nobody could tell. */
    data class Failed(val words: String) : ChooseAgainState
}

/** Reads a bag's line as it is sold now, and puts what was chosen for it in its place. */
@HiltViewModel
class ChooseAgainViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
        private val pages: BusinessPagesRepository,
        private val bags: StorefrontBagStore,
    ) : ViewModel() {
        private val _state = MutableStateFlow<ChooseAgainState>(ChooseAgainState.Reading)
        val state: StateFlow<ChooseAgainState> = _state.asStateFlow()
        private var job: Job? = null

        fun read(
            businessId: String,
            line: BagLine,
            places: StorefrontPlaces,
        ) {
            job?.cancel()
            _state.value = ChooseAgainState.Reading
            job =
                viewModelScope.launch {
                    _state.value =
                        when (val answer = itemNow(businessId, line.itemId)) {
                            null -> ChooseAgainState.Failed("Couldn't read what they have now. Check your connection and try again.")
                            else -> {
                                val item =
                                    answer.firstOrNull { it.id.equals(line.itemId, ignoreCase = true) }?.let {
                                        StorefrontItem.from(
                                            it,
                                            it.priceCents?.let(MoneyText::money).orEmpty(),
                                            booking = null,
                                            quotable = false,
                                            onlyAt = onlyAtWords(it.soldAt, places.places),
                                        )
                                    }
                                if (item?.canAdd == true) {
                                    ChooseAgainState.Ready(item)
                                } else {
                                    ChooseAgainState.Failed("${line.name} can't be ordered right now. Take it out to go on.")
                                }
                            }
                        }
                }
        }

        /** The item as the business's page has it now, by its address; none when it is gone, null when nobody could tell. */
        private suspend fun itemNow(
            businessId: String,
            itemId: String,
        ): List<BusinessCatalogItemDto>? {
            val username = (businesses.business(businessId) as? NetworkResult.Success)?.data?.business?.username
            if (username.isNullOrBlank()) return null
            return (pages.publicCatalogItems(username, listOf(itemId)) as? NetworkResult.Success)?.data?.items
        }

        fun change(
            businessId: String,
            key: String,
            to: BagLine,
        ) {
            viewModelScope.launch { bags.update(businessId) { it.changing(key, to) } }
        }
    }

/** A line's item over the bag, with what was chosen before and is still there. */
@Composable
internal fun StorefrontChooseAgain(
    businessId: String,
    line: BagLine,
    places: StorefrontPlaces,
    onDone: () -> Unit,
    viewModel: ChooseAgainViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(line.key) { viewModel.read(businessId, line, places) }
    when (val now = state) {
        ChooseAgainState.Reading -> Unit
        is ChooseAgainState.Ready ->
            if (now.item.id.equals(line.itemId, ignoreCase = true)) {
                StorefrontItemSheet(
                    item = now.item,
                    before = line,
                    onAdd = {
                        viewModel.change(businessId, line.key, it)
                        onDone()
                    },
                    onDismiss = onDone,
                )
            }
        is ChooseAgainState.Failed ->
            AlertDialog(
                onDismissRequest = onDone,
                text = { Text(now.words) },
                confirmButton = { TextButton(onClick = onDone, modifier = Modifier.testTag("chooseAgain.ok")) { Text("OK") } },
            )
    }
}
