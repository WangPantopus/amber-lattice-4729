package app.pantopus.android.ui.screens.root

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.orders.StorefrontOrdersRepository
import app.pantopus.android.data.rewards.Offered
import app.pantopus.android.data.rewards.RewardsRepository
import app.pantopus.android.data.support_trains.SupportTrainsRepository
import app.pantopus.android.ui.screens.orders.ActivitySummary
import app.pantopus.android.ui.screens.orders.ActivitySummaryReader
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject

/**
 * The nav simplification's live counts (spec 2.1 and 2.2), read when the app comes back, when the side menu opens and
 * when Today shows: what is open with businesses ([ActivitySummary]) for "Active now" and Needs you, and each of the
 * person's businesses' new orders for "Open <Business> · N new" and the owner's Needs you row. Every read is optional:
 * a refusal or an older server reads as nothing, and nothing is drawn for it. A change of account starts empty.
 */
@HiltViewModel
class NavSimplificationViewModel
    @Inject
    constructor(
        private val reader: ActivitySummaryReader,
        private val orders: StorefrontOrdersRepository,
        private val rewards: RewardsRepository,
        private val supportTrains: SupportTrainsRepository,
        auth: AuthRepository,
        @ApplicationContext context: Context,
    ) : ViewModel() {
        private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        private val _summary = MutableStateFlow<ActivitySummary?>(null)
        val summary: StateFlow<ActivitySummary?> = _summary.asStateFlow()

        private val _pending = MutableStateFlow<Map<String, Int>>(emptyMap())

        /** New orders waiting, by business id (only businesses whose queue the person may read). */
        val pending: StateFlow<Map<String, Int>> = _pending.asStateFlow()

        private val _readyRewards = MutableStateFlow(0)

        /** Punch-card rewards ready to use, beside "Orders, bookings & rewards" (from a server with punch cards). */
        val readyRewards: StateFlow<Int> = _readyRewards.asStateFlow()

        private val _supportTrainActive = MutableStateFlow(false)

        /** The person organizes or helps a Support Train that is going (published or active). */
        val supportTrainActive: StateFlow<Boolean> = _supportTrainActive.asStateFlow()

        private val _lastBusiness = MutableStateFlow<String?>(null)

        /** The business the person last opened from the menu, on this phone ("Open <Business>" with two or more). */
        val lastBusiness: StateFlow<String?> = _lastBusiness.asStateFlow()

        private var account: String? = null
        private var job: Job? = null
        private var readFor: List<String>? = null

        init {
            viewModelScope.launch {
                auth.state
                    .map { (it as? AuthRepository.State.SignedIn)?.user?.id }
                    .distinctUntilChanged()
                    .collect { userId ->
                        account = userId
                        job?.cancel()
                        _summary.value = null
                        _pending.value = emptyMap()
                        _readyRewards.value = 0
                        _supportTrainActive.value = false
                        _lastBusiness.value = userId?.let { prefs.getString(lastKey(it), null) }
                    }
            }
        }

        /** Reads again; [businessIds] are the person's businesses (the menu's switcher list). */
        fun refresh(businessIds: List<String>) {
            if (account == null) return
            // A read already running for the same businesses is enough; a new list (just loaded) starts again.
            if (job?.isActive == true) {
                if (readFor == businessIds) return
                job?.cancel()
            }
            readFor = businessIds
            job =
                viewModelScope.launch {
                    coroutineScope {
                        val summary = async { reader.read() }
                        val train =
                            async {
                                supportTrains.mineStored().data?.supportTrains.orEmpty().any { train ->
                                    train.status == "published" || train.status == "active"
                                }
                            }
                        val ready =
                            async {
                                when (val cards = rewards.myCards()) {
                                    is Offered.Yes -> cards.value.sumOf { it.rewardsAvailable }
                                    else -> 0
                                }
                            }
                        val pending =
                            businessIds.take(MAX_BUSINESSES).map { id ->
                                async {
                                    val counts = (orders.queue(id, "placed") as? NetworkResult.Success)?.data
                                    id to (counts?.counts?.placed ?: counts?.pendingOrdersCount ?: 0)
                                }
                            }
                        _summary.value = summary.await()
                        _readyRewards.value = ready.await()
                        _supportTrainActive.value = train.await()
                        _pending.value = pending.awaitAll().toMap()
                    }
                }
        }

        /** Remembers [businessId] as the one last opened from the menu. */
        fun opened(businessId: String) {
            val who = account ?: return
            _lastBusiness.value = businessId
            prefs.edit().putString(lastKey(who), businessId).apply()
        }

        private fun lastKey(who: String) = "lastBusiness.$who"

        private companion object {
            const val PREFS = "nav_simplification"

            /** Owners of more businesses than this see the first ones' counts only (one read each). */
            const val MAX_BUSINESSES = 5
        }
    }

/** "1 pickup order ready · 1 bill to pay · 1 booking today": "Active now"'s words (spec 2.2); null when nothing is open. */
fun activeNowWords(
    summary: ActivitySummary?,
    toPay: Int,
    today: LocalDate = LocalDate.now(),
): Pair<String, Int>? {
    val s = summary ?: ActivitySummary()
    val ready = s.readyPickups.size
    val onTheWay = s.pickups.size - ready
    val bookings = s.bookingsOn(today).size
    val parts =
        listOfNotNull(
            plural(ready, "pickup order ready", "pickup orders ready"),
            plural(onTheWay, "order in progress", "orders in progress"),
            plural(toPay, "bill to pay", "bills to pay"),
            plural(bookings, "booking today", "bookings today"),
            plural(s.quotesWaiting, "quote waiting", "quotes waiting"),
        )
    val total = ready + onTheWay + toPay.coerceAtLeast(0) + bookings + s.quotesWaiting
    return if (total > 0) parts.joinToString(" · ") to total else null
}

private fun plural(
    n: Int,
    one: String,
    many: String,
): String? =
    when {
        n <= 0 -> null
        n == 1 -> "1 $one"
        else -> "$n $many"
    }
