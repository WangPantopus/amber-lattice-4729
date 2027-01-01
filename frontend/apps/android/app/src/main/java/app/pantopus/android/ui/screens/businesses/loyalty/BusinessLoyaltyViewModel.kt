@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.businesses.loyalty

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.rewards.BusinessLoyaltyResponse
import app.pantopus.android.data.api.models.rewards.LoyaltyKind
import app.pantopus.android.data.api.models.rewards.LoyaltyProgramDto
import app.pantopus.android.data.api.models.rewards.LoyaltyProgramRequest
import app.pantopus.android.data.api.models.rewards.LoyaltyReward
import app.pantopus.android.data.api.models.rewards.LoyaltyStatsDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.orders.commerceProblem
import app.pantopus.android.data.rewards.Offered
import app.pantopus.android.data.rewards.RewardsRepository
import app.pantopus.android.ui.screens.businesses.money.MoneyText
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

/** Nav arg of the punch card's screen: the business. */
const val BUSINESS_LOYALTY_ID_KEY = "businessId"

/** The form as it is typed; [request] is null while something in it can't be saved. */
data class PunchCardForm(
    val on: Boolean = true,
    val kind: String = LoyaltyKind.STAMPS,
    val title: String = "Punch card",
    /** How many orders, or how many dollars spent. */
    val stampsText: String = "9",
    val spendText: String = "100",
    val leastText: String = "5",
    val rewardKind: String = LoyaltyReward.FIXED,
    val offText: String = "5",
    val percentText: String = "20",
    /** The most a percentage takes off; empty for no limit. */
    val mostText: String = "",
    /** Days a reward can be used for; empty: it doesn't run out. */
    val daysText: String = "",
) {
    constructor(saved: LoyaltyProgramDto) : this(
        on = saved.isActive,
        kind = saved.programKind,
        title = saved.title,
        stampsText = if (saved.programKind == LoyaltyKind.STAMPS) saved.targetValue.toString() else "9",
        spendText = if (saved.programKind == LoyaltyKind.SPEND) dollars(saved.targetValue) else "100",
        leastText = dollars(saved.minOrderCents),
        rewardKind = saved.rewardKind,
        offText = if (saved.rewardKind == LoyaltyReward.FIXED) dollars(saved.rewardValue) else "5",
        percentText = if (saved.rewardKind == LoyaltyReward.PERCENT) saved.rewardValue.toString() else "20",
        mostText = saved.rewardMaxCents?.let(::dollars).orEmpty(),
        daysText = saved.rewardExpiresDays?.toString().orEmpty(),
    )

    val byOrders: Boolean get() = kind == LoyaltyKind.STAMPS
    val byPercent: Boolean get() = rewardKind == LoyaltyReward.PERCENT

    val titleWrong: Boolean get() = title.isBlank()
    val target: Int?
        get() =
            if (byOrders) {
                stampsText.trim().toIntOrNull()?.takeIf { it in STAMPS }
            } else {
                MoneyText.centsFromDollars(spendText)?.takeIf { it in SPEND }
            }
    val least: Int? get() = MoneyText.centsFromDollars(leastText)?.takeIf { it in CENTS }
    val reward: Int?
        get() =
            if (byPercent) {
                percentText.trim().removeSuffix("%").trim().toIntOrNull()?.takeIf { it in PERCENT }
            } else {
                MoneyText.centsFromDollars(offText)?.takeIf { it in CENTS }
            }
    val mostWrong: Boolean get() = byPercent && mostText.isNotBlank() && most == null
    val daysWrong: Boolean get() = daysText.isNotBlank() && days == null
    private val days: Int? get() = daysText.trim().toIntOrNull()?.takeIf { it in DAYS }
    private val most: Int? get() = MoneyText.centsFromDollars(mostText)?.takeIf { it in CENTS }

    val request: LoyaltyProgramRequest?
        get() {
            if (titleWrong || mostWrong || daysWrong) return null
            return LoyaltyProgramRequest(
                isActive = on,
                programKind = kind,
                title = title.trim(),
                targetValue = target ?: return null,
                minOrderCents = least ?: return null,
                rewardKind = rewardKind,
                rewardValue = reward ?: return null,
                rewardMaxCents = most.takeIf { byPercent },
                rewardExpiresDays = days,
            )
        }

    companion object {
        val STAMPS = 2..30
        val SPEND = 1_000..1_000_000
        val CENTS = 100..50_000
        val PERCENT = 5..100
        val DAYS = 7..365
        const val MAX_TITLE = 80

        /** "5", "7.50". */
        fun dollars(cents: Int): String = MoneyText.dollarsField(cents).removeSuffix(".00")
    }
}

data class BusinessLoyaltyUi(
    val loading: Boolean = true,
    val failed: String? = null,
    /** The card as it is saved; null until the business has made one. */
    val saved: LoyaltyProgramDto? = null,
    val stats: LoyaltyStatsDto = LoyaltyStatsDto(),
    val form: PunchCardForm = PunchCardForm(),
    val saving: Boolean = false,
    val error: String? = null,
) {
    val changed: Boolean get() = saved == null || form != PunchCardForm(saved)

    /** The form as it came, with nothing typed over it. */
    val untouched: Boolean get() = form == (saved?.let(::PunchCardForm) ?: PunchCardForm())
}

/** The business's punch card: one program, saved whole. */
@HiltViewModel
class BusinessLoyaltyViewModel
    @Inject
    constructor(
        private val rewards: RewardsRepository,
        savedStateHandle: SavedStateHandle,
    ) : ViewModel() {
        private val businessId: String = savedStateHandle.get<String>(BUSINESS_LOYALTY_ID_KEY).orEmpty()

        private val _ui = MutableStateFlow(BusinessLoyaltyUi())
        val ui: StateFlow<BusinessLoyaltyUi> = _ui.asStateFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 1)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        init {
            load()
        }

        fun load() {
            _ui.update { it.copy(loading = true, failed = null) }
            viewModelScope.launch {
                when (val result = rewards.program(businessId)) {
                    is Offered.Yes -> show(result.value)
                    Offered.No -> _ui.update { it.copy(loading = false, failed = "Punch cards aren't available for this business yet.") }
                    is Offered.Unread -> _ui.update { it.copy(loading = false, failed = result.error.commerceProblem(READ_FAILED).message) }
                }
            }
        }

        /** On every return: people join, and another person may have changed the card. What is being typed stays. */
        fun readAgain() {
            val ui = _ui.value
            if (ui.loading || ui.saving) return
            if (ui.failed != null) return load()
            viewModelScope.launch {
                val answer = (rewards.program(businessId) as? Offered.Yes)?.value ?: return@launch
                _ui.update { now ->
                    if (now.saving) return@update now
                    now.copy(
                        saved = answer.program,
                        stats = answer.stats ?: LoyaltyStatsDto(),
                        form = if (now.untouched) answer.program?.let(::PunchCardForm) ?: now.form else now.form,
                    )
                }
            }
        }

        private fun show(answer: BusinessLoyaltyResponse) =
            _ui.update { ui ->
                ui.copy(
                    loading = false,
                    saving = false,
                    saved = answer.program,
                    stats = answer.stats ?: LoyaltyStatsDto(),
                    form = answer.program?.let(::PunchCardForm) ?: ui.form,
                )
            }

        fun edit(change: (PunchCardForm) -> PunchCardForm) {
            if (_ui.value.saving) return
            _ui.update { it.copy(form = change(it.form), error = null) }
        }

        fun save() {
            val request = _ui.value.form.request ?: return
            if (_ui.value.saving) return
            _ui.update { it.copy(saving = true, error = null) }
            viewModelScope.launch {
                when (val result = rewards.saveProgram(businessId, request)) {
                    is NetworkResult.Success -> {
                        show(result.data)
                        _notices.emit(if (request.isActive) "Your punch card is on your page" else "Saved. Your punch card is off.")
                    }
                    is NetworkResult.Failure ->
                        _ui.update {
                            it.copy(saving = false, error = result.error.commerceProblem("That didn't go through. Try again.").message)
                        }
                }
            }
        }

        private companion object {
            const val READ_FAILED = "Couldn't read your punch card. Check your connection and try again."
        }
    }

/** The dashboard's row: the business's punch card in one line, and only from a server that has them. */
@HiltViewModel
class PunchCardEntryViewModel
    @Inject
    constructor(
        private val rewards: RewardsRepository,
    ) : ViewModel() {
        private val _line = MutableStateFlow<String?>(null)

        /** Null draws no row. */
        val line: StateFlow<String?> = _line.asStateFlow()

        fun read(businessId: String) {
            viewModelScope.launch {
                when (val result = rewards.program(businessId)) {
                    is Offered.Yes -> _line.value = words(result.value)
                    Offered.No -> _line.value = null
                    is Offered.Unread -> Unit
                }
            }
        }

        private fun words(answer: BusinessLoyaltyResponse): String {
            val program = answer.program ?: return "Give people a reason to come back"
            if (!program.isActive) return "Off"
            val people = answer.stats?.enrolledCount ?: 0
            return listOfNotNull(
                listOfNotNull(program.rewardText, program.targetText?.let { "after $it" }).joinToString(" ").ifEmpty { program.title },
                when (people) {
                    0 -> null
                    1 -> "1 customer"
                    else -> "$people customers"
                },
            ).joinToString(" · ")
        }
    }
