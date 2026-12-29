@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.business_profile.storefront

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.orders.StorefrontCommerceDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.businesses.BusinessesRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** One thing to buy without leaving where it was seen: a Moment's "Order" chip. */
data class QuickBuyRequest(
    val businessId: String,
    val username: String?,
    val businessName: String,
    val itemId: String,
    /** Where it was seen (`way_in`). */
    val wayIn: String,
)

data class QuickBuyUi(
    val request: QuickBuyRequest,
    val item: StorefrontItem,
    val commerce: StorefrontCommerceDto?,
    val places: StorefrontPlaces = StorefrontPlaces(),
)

/** Reads the item as its business's page has it now: its price, its choices, and whether there is any. */
@HiltViewModel
class StorefrontQuickBuyViewModel
    @Inject
    constructor(
        private val businesses: BusinessesRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow<QuickBuyUi?>(null)
        val ui: StateFlow<QuickBuyUi?> = _ui.asStateFlow()

        private val _elsewhere = MutableSharedFlow<QuickBuyRequest>(extraBufferCapacity = 1)

        /** It couldn't be read here: the business's page opens on it instead. */
        val elsewhere: SharedFlow<QuickBuyRequest> = _elsewhere.asSharedFlow()

        private var job: Job? = null

        fun open(request: QuickBuyRequest) {
            if (job?.isActive == true) return
            job =
                viewModelScope.launch {
                    val username = request.username?.takeIf { it.isNotBlank() }
                    // A look at one item isn't a visit to the page: nothing is counted.
                    val page =
                        username
                            ?.let { businesses.publicBusiness(it, source = null, countsView = false) as? NetworkResult.Success }
                            ?.data
                    val item = page?.catalog?.firstOrNull { it.id == request.itemId }
                    if (item == null) {
                        _elsewhere.emit(request)
                        return@launch
                    }
                    val price = item.priceCents?.let(MoneyText::money).orEmpty()
                    val onlyAt = onlyAtWords(item.soldAt, page.locations.map { it.asPlace() })
                    _ui.value =
                        QuickBuyUi(
                            request = request,
                            item = StorefrontItem.from(item, price, booking = null, quotable = false, onlyAt = onlyAt),
                            commerce = page.commerce,
                            places = StorefrontPlaces.of(page.locations, page.catalog.soldAtSome()),
                        )
                }
        }

        fun close() {
            job?.cancel()
            _ui.value = null
        }
    }

/**
 * The item's sheet and, after "Buy now", the checkout, over whatever screen the thing was seen on. [onBusy] says one of
 * them is up, so a Moment under it holds still.
 */
@Composable
fun StorefrontQuickBuyHost(
    viewModel: StorefrontQuickBuyViewModel,
    onBusy: (Boolean) -> Unit,
    onAdded: (itemName: String) -> Unit,
    onOpenOrder: (orderId: String) -> Unit,
    onVerifyHome: () -> Unit,
    onOpenItem: (businessId: String, itemId: String) -> Unit,
    bag: StorefrontBagViewModel = hiltViewModel(),
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    // The business whose bag is being paid for; its name goes along, since the item's sheet is gone by then.
    var paying by rememberSaveable { mutableStateOf<String?>(null) }
    var payingName by rememberSaveable { mutableStateOf("") }
    var payingAt by remember { mutableStateOf(StorefrontPlaces()) }
    var payingHandle by rememberSaveable { mutableStateOf<String?>(null) }
    val busy by rememberUpdatedState(onBusy)
    val openItem by rememberUpdatedState(onOpenItem)
    LaunchedEffect(ui != null, paying != null) { busy(ui != null || paying != null) }
    LaunchedEffect(viewModel) { viewModel.elsewhere.collect { openItem(it.businessId, it.itemId) } }
    ui?.let { shown ->
        LaunchedEffect(shown.request.businessId) { bag.bind(shown.request.businessId) }
        StorefrontItemSheet(
            item = shown.item,
            businessName = shown.request.businessName,
            onAdd = { line ->
                bag.add(line, shown.request.wayIn)
                viewModel.close()
                onAdded(shown.item.name)
            },
            onBuyNow = { line ->
                bag.add(line, shown.request.wayIn)
                payingName = shown.request.businessName
                payingAt = shown.places
                payingHandle = shown.request.username
                paying = shown.request.businessId
                viewModel.close()
            },
            onDismiss = viewModel::close,
        )
    }
    paying?.let { businessId ->
        StorefrontCheckoutHost(
            open = true,
            businessId = businessId,
            businessName = payingName,
            commerce = null,
            places = payingAt,
            onClose = { paying = null },
            onPlaced = onOpenOrder,
            onVerify = {
                paying = null
                onVerifyHome()
            },
            username = payingHandle,
        )
    }
}
