package app.pantopus.android.ui.screens.dispatch.help

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.dispatch.HelpFavorsPatch
import app.pantopus.android.data.api.models.dispatch.HelpPaidPatch
import app.pantopus.android.data.api.models.dispatch.HelpQuietHoursDto
import app.pantopus.android.data.api.models.dispatch.HelpRatePatch
import app.pantopus.android.data.api.models.dispatch.HelperPreferenceDto
import app.pantopus.android.data.api.models.dispatch.HelperPreferencePatch
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.dispatch.DispatchRepository
import app.pantopus.android.data.dispatch.dispatchMessage
import app.pantopus.android.data.dispatch.isOff
import app.pantopus.android.data.moments.MomentsRepository
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListBanner
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListGroup
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListRow
import app.pantopus.android.ui.screens.shared.grouped_list.GroupedListUiState
import app.pantopus.android.ui.screens.shared.grouped_list.RowControl
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.Locale
import javax.inject.Inject

/** A rate being written for one paid category. */
data class RateEdit(
    val category: String,
    val label: String,
    val kind: String,
    val dollars: String,
)

/** Where a row asks the screen to go: the phone check, payouts, or verifying a home. */
enum class HelpDoor { Phone, Payouts, VerifyHome }

/**
 * "Ways I Can Help" (Track A 2B, Spec §4 2B, §5.3; addendum `ta-core` 2B.2): one calm Settings screen, all off until the
 * person turns something on, never listed or shown to anyone. Free favors and lending; paid help only while its gate is
 * on for the person (`paid.available`); how far, at most how many a month, quiet hours, and Pause. Each change is saved
 * at once with `PUT /api/dispatch/helper-preferences` and drawn from the server's answer; a refusal puts it back and says
 * the server's words. A section turned on waits for its first category before it is saved (the server needs one).
 */
@HiltViewModel
@Suppress("TooManyFunctions")
class WaysICanHelpViewModel
    @Inject
    constructor(
        private val dispatch: DispatchRepository,
        private val moments: MomentsRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<GroupedListUiState>(GroupedListUiState.Loading)
        val state: StateFlow<GroupedListUiState> = _state.asStateFlow()

        private val _banner = MutableStateFlow<GroupedListBanner?>(null)
        val banner: StateFlow<GroupedListBanner?> = _banner.asStateFlow()

        private val _rate = MutableStateFlow<RateEdit?>(null)

        /** The rate dialog, while open. */
        val rate: StateFlow<RateEdit?> = _rate.asStateFlow()

        private val _notices = MutableSharedFlow<String>(extraBufferCapacity = 2)
        val notices: SharedFlow<String> = _notices.asSharedFlow()

        private val _doors = MutableSharedFlow<HelpDoor>(extraBufferCapacity = 1)
        val doors: SharedFlow<HelpDoor> = _doors.asSharedFlow()

        private val _gone = MutableStateFlow(false)

        /** The server has dispatch off for this person: the screen goes. */
        val gone: StateFlow<Boolean> = _gone.asStateFlow()

        private var prefs: HelperPreferenceDto? = null

        /** A section switched on here that has no category yet (not saved until one is chosen). */
        private var favorsOpening = false
        private var paidOpening = false
        private var saving: Job? = null

        fun load() {
            viewModelScope.launch {
                when (val result = dispatch.helperPreferences()) {
                    is NetworkResult.Success -> {
                        prefs = result.data
                        rebuild()
                    }
                    is NetworkResult.Failure ->
                        if (result.error.isOff) {
                            _gone.value = true
                        } else if (prefs == null) {
                            _state.value = GroupedListUiState.Error(result.error.dispatchMessage("Couldn't load your settings."))
                        }
                }
            }
        }

        // ─── Changes ─────────────────────────────────────────────────

        fun onToggle(
            rowId: String,
            on: Boolean,
        ) {
            val p = prefs ?: return
            when {
                rowId == ROW_PAUSED -> save(HelperPreferencePatch(paused = on))
                rowId == ROW_FAVORS -> toggleFavors(p, on)
                rowId == ROW_PAID -> togglePaid(p, on)
                rowId == ROW_QUIET -> save(HelperPreferencePatch(quietHours = if (on) DEFAULT_QUIET else null), clearQuiet = !on)
                rowId.startsWith(FAVOR_CAT) -> toggleCategory(p, rowId.removePrefix(FAVOR_CAT), on, paid = false)
                rowId.startsWith(PAID_CAT) -> toggleCategory(p, rowId.removePrefix(PAID_CAT), on, paid = true)
            }
        }

        private fun toggleFavors(
            p: HelperPreferenceDto,
            on: Boolean,
        ) {
            if (on && p.favors?.categories.isNullOrEmpty()) {
                favorsOpening = true
                rebuild()
            } else {
                favorsOpening = false
                save(HelperPreferencePatch(favors = HelpFavorsPatch(enabled = on)))
            }
        }

        private fun togglePaid(
            p: HelperPreferenceDto,
            on: Boolean,
        ) {
            val needs = p.paid?.needs.orEmpty()
            if (on && needs.isNotEmpty()) {
                viewModelScope.launch { _doors.emit(if (PHONE in needs) HelpDoor.Phone else HelpDoor.Payouts) }
                rebuild()
                return
            }
            if (on && p.paid?.categories.isNullOrEmpty()) {
                paidOpening = true
                rebuild()
            } else {
                paidOpening = false
                save(HelperPreferencePatch(paid = HelpPaidPatch(enabled = on)))
            }
        }

        private fun toggleCategory(
            p: HelperPreferenceDto,
            key: String,
            on: Boolean,
            paid: Boolean,
        ) {
            val now = (if (paid) p.paid?.categories else p.favors?.categories).orEmpty()
            val next = if (on) (now + key).distinct() else now - key
            val enabled = if (paid) p.paid?.enabled == true || paidOpening else p.favors?.enabled == true || favorsOpening
            if (enabled && next.isEmpty()) {
                // A section that is on needs a category: switching the last one off switches the section off.
                save(
                    if (paid) {
                        HelperPreferencePatch(paid = HelpPaidPatch(enabled = false))
                    } else {
                        HelperPreferencePatch(favors = HelpFavorsPatch(enabled = false))
                    },
                )
                return
            }
            val patch =
                if (paid) {
                    HelperPreferencePatch(paid = HelpPaidPatch(enabled = true.takeIf { paidOpening }, categories = next))
                } else {
                    HelperPreferencePatch(favors = HelpFavorsPatch(enabled = true.takeIf { favorsOpening }, categories = next))
                }
            save(patch)
        }

        fun onSlider(
            rowId: String,
            index: Int,
        ) {
            when (rowId) {
                ROW_FAVOR_RADIUS -> save(HelperPreferencePatch(favors = HelpFavorsPatch(radiusMiles = FAVOR_RADII.getOrNull(index))))
                ROW_FAVOR_CAP -> save(HelperPreferencePatch(favors = HelpFavorsPatch(monthlyCap = FAVOR_CAPS.getOrNull(index))))
                ROW_PAID_RADIUS -> save(HelperPreferencePatch(paid = HelpPaidPatch(radiusMiles = PAID_RADII.getOrNull(index))))
                ROW_PAID_CAP -> save(HelperPreferencePatch(paid = HelpPaidPatch(monthlyCap = PAID_CAPS.getOrNull(index))))
            }
        }

        fun onChip(
            rowId: String,
            value: String,
        ) {
            val quiet = prefs?.quietHours ?: DEFAULT_QUIET
            when (rowId) {
                ROW_QUIET_START -> save(HelperPreferencePatch(quietHours = quiet.copy(startLocal = value)))
                ROW_QUIET_END -> save(HelperPreferencePatch(quietHours = quiet.copy(endLocal = value)))
            }
        }

        fun onRow(rowId: String) {
            when {
                rowId == ROW_NEED_HOME -> viewModelScope.launch { _doors.emit(HelpDoor.VerifyHome) }
                rowId == ROW_NEED_ADULT -> confirmAdult()
                rowId == ROW_NEED_PHONE -> viewModelScope.launch { _doors.emit(HelpDoor.Phone) }
                rowId == ROW_NEED_PAYOUTS -> viewModelScope.launch { _doors.emit(HelpDoor.Payouts) }
                rowId.startsWith(RATE) -> openRate(rowId.removePrefix(RATE))
            }
        }

        /** The pause banner's Resume. */
        fun resume() = save(HelperPreferencePatch(paused = false))

        private fun confirmAdult() {
            viewModelScope.launch {
                when (val result = moments.adultConfirm()) {
                    is NetworkResult.Success -> {
                        val read = dispatch.helperPreferences()
                        (read as? NetworkResult.Success)?.data?.let { fresh ->
                            prefs = fresh
                            rebuild()
                            // The server reads age from the home's record too: a "yes" it can't accept changes nothing.
                            if (NEED_ADULT in fresh.needs.orEmpty()) {
                                _notices.emit("We couldn't confirm you're 18 or older, so helping stays off.")
                            }
                        }
                    }
                    is NetworkResult.Failure -> _notices.emit(result.error.dispatchMessage("Couldn't save that. Try again."))
                }
            }
        }

        // ─── Rates ───────────────────────────────────────────────────

        private fun openRate(key: String) {
            val p = prefs ?: return
            val label = p.categoryOptions?.paid.orEmpty().firstOrNull { it.key == key }?.label ?: key
            val current = p.paid?.rateGuidance?.get(key)
            val dollars = current?.cents?.let { String.format(Locale.US, "%.2f", it / CENTS) }.orEmpty()
            _rate.value = RateEdit(key, label, current?.kind ?: KIND_HOURLY, dollars)
        }

        fun setRateKind(kind: String) {
            _rate.value = _rate.value?.copy(kind = kind)
        }

        fun setRateDollars(value: String) {
            _rate.value = _rate.value?.copy(dollars = value.filter { it.isDigit() || it == '.' }.take(MAX_DOLLAR_CHARS))
        }

        fun closeRate() {
            _rate.value = null
        }

        /** Saves the rate in the dialog; an empty amount takes the category's rate away. */
        fun saveRate() {
            val edit = _rate.value ?: return
            val p = prefs ?: return
            val rates =
                p.paid?.rateGuidance.orEmpty()
                    .mapNotNull { (k, v) -> v.cents?.let { k to HelpRatePatch(v.kind ?: KIND_HOURLY, it) } }
                    .toMap()
            val cents = edit.dollars.toDoubleOrNull()?.let { Math.round(it * CENTS).toInt() }
            if (edit.dollars.isNotBlank() && (cents == null || cents !in MIN_RATE..MAX_RATE)) {
                viewModelScope.launch { _notices.emit("Enter an amount from $5.00 to $500.00.") }
                return
            }
            val next = if (cents == null) rates - edit.category else rates + (edit.category to HelpRatePatch(edit.kind, cents))
            _rate.value = null
            save(HelperPreferencePatch(paid = HelpPaidPatch(rateGuidance = next)))
        }

        // ─── Saving ──────────────────────────────────────────────────

        private fun save(
            patch: HelperPreferencePatch,
            clearQuiet: Boolean = false,
        ) {
            saving?.cancel()
            saving =
                viewModelScope.launch {
                    val result = if (clearQuiet) dispatch.clearQuietHours() else dispatch.saveHelperPreferences(patch)
                    when (result) {
                        is NetworkResult.Success -> {
                            result.data?.let { prefs = it }
                            if (prefs?.favors?.enabled == true) favorsOpening = false
                            if (prefs?.paid?.enabled == true) paidOpening = false
                            rebuild()
                        }
                        is NetworkResult.Failure -> {
                            _notices.emit(result.error.dispatchMessage("Couldn't save that. Try again."))
                            rebuild()
                        }
                    }
                }
        }

        // ─── Drawing ─────────────────────────────────────────────────

        private fun rebuild() {
            val p = prefs ?: return
            val canHelp = p.canHelp != false
            _banner.value =
                GroupedListBanner(
                    icon = PantopusIcon.PauseCircle,
                    title = "Paused",
                    subtitle = "Nobody is asked to help you meanwhile.",
                    actionLabel = "Resume",
                    actionTestTag = "waysICanHelp.resume",
                ).takeIf { p.paused == true }
            _state.value =
                GroupedListUiState.Loaded(
                    groups =
                        listOfNotNull(
                            needsGroup(p),
                            favorsGroup(p, canHelp),
                            paidGroup(p, canHelp),
                            quietGroup(p),
                            pauseGroup(p),
                        ),
                )
        }

        private fun needsGroup(p: HelperPreferenceDto): GroupedListGroup? {
            val needs = p.needs.orEmpty()
            if (p.canHelp != false || needs.isEmpty()) return null
            val rows =
                listOfNotNull(
                    GroupedListRow(ROW_NEED_HOME, "Verify your home", "Only verified residents can help.", RowControl.Chevron)
                        .takeIf { NEED_HOME in needs },
                    GroupedListRow(ROW_NEED_ADULT, "Confirm you're 18 or older", "Helping is for adults.", RowControl.Chevron)
                        .takeIf { NEED_ADULT in needs },
                )
            return GroupedListGroup(id = "needs", overline = "Before you can help", rows = rows)
        }

        private fun favorsGroup(
            p: HelperPreferenceDto,
            canHelp: Boolean,
        ): GroupedListGroup {
            val favors = p.favors
            val on = favors?.enabled == true || favorsOpening
            val rows =
                mutableListOf(
                    GroupedListRow(ROW_FAVORS, "Help with free favors", null, RowControl.Toggle(on), toggleEnabled = canHelp),
                )
            if (on) {
                p.categoryOptions?.favors.orEmpty().filter { !it.key.isNullOrBlank() }.forEach { option ->
                    rows +=
                        GroupedListRow(
                            FAVOR_CAT + option.key,
                            option.label ?: option.key.orEmpty(),
                            null,
                            RowControl.Toggle(option.key in favors?.categories.orEmpty()),
                        )
                }
                rows +=
                    GroupedListRow(
                        ROW_FAVOR_RADIUS,
                        "How far",
                        null,
                        RowControl.Slider(FAVOR_RADII.map(::milesWords), nearest(FAVOR_RADII, favors?.radiusMiles ?: DEFAULT_FAVOR_RADIUS)),
                    )
                rows +=
                    GroupedListRow(
                        ROW_FAVOR_CAP,
                        "At most a month",
                        null,
                        RowControl.Slider(FAVOR_CAPS.map { "$it" }, nearestInt(FAVOR_CAPS, favors?.monthlyCap ?: DEFAULT_FAVOR_CAP)),
                    )
            }
            return GroupedListGroup(
                id = "favors",
                overline = "Free favors & lending",
                helper = capHelper(on, favors?.monthCount, favors?.monthlyCap, favors?.capReached) ?: FAVORS_HELPER,
                rows = rows,
            )
        }

        private fun paidGroup(
            p: HelperPreferenceDto,
            canHelp: Boolean,
        ): GroupedListGroup? {
            val paid = p.paid?.takeIf { it.available == true } ?: return null
            val on = paid.enabled == true || paidOpening
            val needs = paid.needs.orEmpty()
            val rows = mutableListOf<GroupedListRow>()
            if (PHONE in needs) rows += GroupedListRow(ROW_NEED_PHONE, "Verify your phone", "Needed before paid help.", RowControl.Chevron)
            if (PAYOUTS in needs) rows += GroupedListRow(ROW_NEED_PAYOUTS, "Set up payouts", "So you can be paid.", RowControl.Chevron)
            rows += GroupedListRow(ROW_PAID, "Offer paid help", null, RowControl.Toggle(on), toggleEnabled = canHelp)
            if (on) {
                val options = p.categoryOptions?.paid.orEmpty().filter { !it.key.isNullOrBlank() }
                options.forEach { option ->
                    rows +=
                        GroupedListRow(
                            PAID_CAT + option.key,
                            option.label ?: option.key.orEmpty(),
                            null,
                            RowControl.Toggle(option.key in paid.categories.orEmpty()),
                        )
                }
                options.filter { it.key in paid.categories.orEmpty() }.forEach { option ->
                    val rate = paid.rateGuidance?.get(option.key)?.text?.takeIf { it.isNotBlank() }
                    rows +=
                        GroupedListRow(
                            RATE + option.key,
                            "Least for ${option.label ?: option.key}",
                            rate ?: "Not set",
                            RowControl.Chevron,
                        )
                }
                rows +=
                    GroupedListRow(
                        ROW_PAID_RADIUS,
                        "How far",
                        null,
                        RowControl.Slider(PAID_RADII.map(::milesWords), nearest(PAID_RADII, paid.radiusMiles ?: DEFAULT_PAID_RADIUS)),
                    )
                rows +=
                    GroupedListRow(
                        ROW_PAID_CAP,
                        "At most a month",
                        null,
                        RowControl.Slider(PAID_CAPS.map { "$it" }, nearestInt(PAID_CAPS, paid.monthlyCap ?: DEFAULT_PAID_CAP)),
                    )
            }
            return GroupedListGroup(
                id = "paid",
                overline = "Paid help",
                helper = capHelper(on, paid.monthCount, paid.monthlyCap, paid.capReached) ?: PAID_HELPER,
                rows = rows,
            )
        }

        private fun quietGroup(p: HelperPreferenceDto): GroupedListGroup {
            val quiet = p.quietHours
            val rows =
                mutableListOf(
                    GroupedListRow(ROW_QUIET, "Quiet hours", "Requests wait until they end.", RowControl.Toggle(quiet != null)),
                )
            if (quiet != null) {
                rows +=
                    GroupedListRow(
                        ROW_QUIET_START,
                        "From",
                        null,
                        RowControl.Chips(QUIET_STARTS, quiet.startLocal ?: DEFAULT_QUIET.startLocal.orEmpty(), clockTimes = true),
                    )
                rows +=
                    GroupedListRow(
                        ROW_QUIET_END,
                        "Until",
                        null,
                        RowControl.Chips(QUIET_ENDS, quiet.endLocal ?: DEFAULT_QUIET.endLocal.orEmpty(), clockTimes = true),
                    )
            }
            return GroupedListGroup(id = "quiet", overline = "Quiet hours", rows = rows)
        }

        private fun pauseGroup(p: HelperPreferenceDto): GroupedListGroup =
            GroupedListGroup(
                id = "pause",
                overline = null,
                helper =
                    "Nobody can see these settings, and you're never listed anywhere. " +
                        "Saying no to a request is one tap and always private.",
                rows =
                    listOf(
                        GroupedListRow(
                            ROW_PAUSED,
                            "Pause all help",
                            "Nothing is sent to you while paused.",
                            RowControl.Toggle(p.paused == true),
                        ),
                    ),
            )

        private fun capHelper(
            on: Boolean,
            count: Int?,
            cap: Int?,
            reached: Boolean?,
        ): String? {
            if (!on || count == null || cap == null) return null
            return if (reached == true) {
                "You've helped $cap times this month, your limit. You won't be asked again until next month."
            } else {
                "$count of $cap this month."
            }
        }

        companion object {
            const val ROW_PAUSED = "paused"
            const val ROW_FAVORS = "favors.enabled"
            const val ROW_PAID = "paid.enabled"
            const val ROW_QUIET = "quiet.enabled"
            const val ROW_QUIET_START = "quiet.start"
            const val ROW_QUIET_END = "quiet.end"
            const val ROW_FAVOR_RADIUS = "favors.radius"
            const val ROW_FAVOR_CAP = "favors.cap"
            const val ROW_PAID_RADIUS = "paid.radius"
            const val ROW_PAID_CAP = "paid.cap"
            const val ROW_NEED_HOME = "need.home"
            const val ROW_NEED_ADULT = "need.adult"
            const val ROW_NEED_PHONE = "need.phone"
            const val ROW_NEED_PAYOUTS = "need.payouts"
            const val FAVOR_CAT = "favorCat:"
            const val PAID_CAT = "paidCat:"
            const val RATE = "rate:"
            const val KIND_HOURLY = "hourly"
            const val KIND_FLAT = "flat"
            private const val PHONE = "phone"
            private const val PAYOUTS = "payouts"
            private const val NEED_HOME = "verified_home"
            private const val NEED_ADULT = "adult"
            private const val CENTS = 100.0
            private const val MIN_RATE = 500
            private const val MAX_RATE = 50_000
            private const val MAX_DOLLAR_CHARS = 7
            private const val DEFAULT_FAVOR_RADIUS = 1.5
            private const val DEFAULT_PAID_RADIUS = 3.0
            private const val DEFAULT_FAVOR_CAP = 2
            private const val DEFAULT_PAID_CAP = 8
            private val FAVOR_RADII = listOf(0.5, 1.0, 1.5, 3.0, 5.0, 10.0)
            private val PAID_RADII = listOf(1.0, 3.0, 5.0, 10.0, 15.0, 25.0)
            private val FAVOR_CAPS = listOf(1, 2, 4, 8, 15, 30)
            private val PAID_CAPS = listOf(2, 4, 8, 15, 30, 60)
            private val QUIET_STARTS = listOf("20:00", "21:00", "22:00", "23:00")
            private val QUIET_ENDS = listOf("06:00", "07:00", "08:00", "09:00")
            private val DEFAULT_QUIET = HelpQuietHoursDto(startLocal = "21:00", endLocal = "08:00")
            private const val FAVORS_HELPER =
                "Lend a tool, pick up a package, water plants, check on a pet, jump a car. " +
                    "Always free, and only when you're asked privately."
            private const val PAID_HELPER =
                "Pet care, tutoring, moving help, yard and snow, house-watching, errands, tech setup. Never licensed trades."

            private fun milesWords(miles: Double): String = if (miles % 1.0 == 0.0) "${miles.toInt()} mi" else "$miles mi"

            private fun nearest(
                stops: List<Double>,
                value: Double,
            ): Int = stops.indices.minByOrNull { kotlin.math.abs(stops[it] - value) } ?: 0

            private fun nearestInt(
                stops: List<Int>,
                value: Int,
            ): Int = stops.indices.minByOrNull { kotlin.math.abs(stops[it] - value) } ?: 0
        }
    }
