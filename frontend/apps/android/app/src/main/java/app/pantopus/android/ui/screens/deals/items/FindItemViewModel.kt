@file:Suppress("PackageNaming")

package app.pantopus.android.ui.screens.deals.items

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.common.RawJson
import app.pantopus.android.data.api.models.deals.DealFields
import app.pantopus.android.data.api.models.deals.DealLevelDto
import app.pantopus.android.data.api.models.deals.DealLevelThenDto
import app.pantopus.android.data.api.models.deals.FactListDto
import app.pantopus.android.data.api.models.deals.FactRowDto
import app.pantopus.android.data.api.models.deals.HomeSearchThereDto
import app.pantopus.android.data.api.models.deals.ItemGoalDto
import app.pantopus.android.data.api.models.deals.ItemPreviewResponse
import app.pantopus.android.data.api.models.listings.ItemSearchFiltersDto
import app.pantopus.android.data.api.models.listings.SaveItemSearchBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.deals.DealSwitches
import app.pantopus.android.data.deals.DealsRepository
import app.pantopus.android.data.deals.ItemRule
import app.pantopus.android.data.deals.ItemsRepository
import app.pantopus.android.data.deals.LearningSwitch
import app.pantopus.android.data.deals.dealCode
import app.pantopus.android.data.deals.dealId
import app.pantopus.android.data.deals.standing
import app.pantopus.android.data.listings.ListingsRepository
import app.pantopus.android.data.location.ViewingLocationRepository
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.ui.screens.deals.AskedInChat
import app.pantopus.android.ui.screens.deals.DealWords
import app.pantopus.android.ui.screens.deals.ReadBack
import app.pantopus.android.ui.screens.deals.ReadingOf
import app.pantopus.android.ui.screens.deals.asksToReadAgain
import app.pantopus.android.ui.screens.deals.bid.dollarsToCents
import app.pantopus.android.ui.screens.deals.learning.RepeatDraft
import app.pantopus.android.ui.screens.deals.learning.RepeatHandOver
import app.pantopus.android.ui.screens.deals.learning.RepeatRole
import app.pantopus.android.ui.screens.deals.permission
import app.pantopus.android.ui.screens.deals.without
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.ZoneId
import javax.inject.Inject

data class FindItemUi(
    val loading: Boolean = true,
    val failed: Boolean = false,
    /** Refused with a reason that a second try doesn't change. */
    val refused: String? = null,
    val draft: FindItemDraft = FindItemDraft(),
    /** A search that runs, or is paused, is changed. */
    val changes: Boolean = false,
    /** It starts again by itself: what is changed is the one that repeats. */
    val repeats: Boolean = false,
    /** The fields that still have what they said in the chat. */
    val said: List<String> = emptyList(),
    /** What a thing of the kind the server understood can have. */
    val list: FactListDto? = null,
    val reading: ReadingOf<ItemPreviewResponse> = ReadingOf(),
    val tries: Int = 0,
    val working: Boolean = false,
    /** "Save search only" is on its way. */
    val saving: Boolean = false,
    val warning: String? = null,
    /** They have this search already: the way to it. */
    val existing: String? = null,
    /** On, as the server said: its own page. */
    val openDeal: String? = null,
    /** With "Handle everything" the page where that is allowed comes over it. */
    val openHold: Boolean = false,
    /** Kept as an alert, and nothing else: the page says this. */
    val savedOnly: String? = null,
    /** The category and the kind that [list] was read for. */
    val factsFor: String? = null,
    val factsFailed: Boolean = false,
    /** The words are being typed. */
    val typing: Boolean = false,
    /** "Keep mine separate", for as long as this sheet is open. */
    val keptSeparate: Boolean = false,
    val homeWay: String? = null,
    val joining: Boolean = false,
    val homeProblem: String? = null,
    /** They joined: the page of that search. */
    val openHome: String? = null,
) {
    val tried: Boolean get() = tries > 0
    val read: ItemPreviewResponse? get() = reading.read

    /** Somebody at home shared a search for the same thing: asked once, when the words are said, and only for a new one. */
    val somebodyLooks: HomeSearchThereDto?
        get() =
            read?.takeIf { reading.settled && !draft.repeat.on }?.household?.existing
                ?.takeIf { !it.joined && !keptSeparate && !changes }

    /** What the words mean, also while the terms can't be read: a must isn't forgotten because the phone was offline. */
    val understood: ItemPreviewResponse? get() = reading.understood
    val zone: ZoneId get() = understood?.terms?.zone?.let { runCatching { ZoneId.of(it) }.getOrNull() } ?: ZoneId.systemDefault()

    /** The kind and the category it is about: as chosen, or as the words were understood. */
    val kind: String? get() = draft.kind ?: understood?.terms?.kind
    val category: String? get() = draft.category ?: understood?.terms?.category
    internal val factsWanted: String get() = "$category|$kind"

    /** What it must have can't be sent, or said, before the list for this kind is here: it would silently be nothing. */
    val waitsForFacts: Boolean get() = draft.must.answers.isNotEmpty() && category != null && factsFor != factsWanted
    val facts: List<FactRowDto> get() = list?.takeIf { it.kind == kind }?.facts.orEmpty()

    /** The switch as they moved it, or as the level sets it. */
    val asks: Boolean get() = draft.ask ?: understood?.terms?.ask ?: false

    /** What comes after this sheet, for the level that is chosen; null: nothing does. */
    val then: DealLevelThenDto? get() = understood?.levels?.firstOrNull { it.id == draft.level }?.then

    /** Without a home there is nowhere to count the distance from. */
    val noHome: Boolean get() = read?.problems.orEmpty().any { it.field == RADIUS }

    /** What is missing is said once they tried to go on; what doesn't fit, at once. */
    fun problem(field: String): String? {
        val typed =
            when (field) {
                "query" -> false
                "target_cents" -> draft.aim.typed.isNotBlank()
                else -> true
            }
        return read?.problems?.firstOrNull { it.field == field }?.line?.takeIf { tried || typed }
    }

    override fun toString(): String = "FindItemUi"

    companion object {
        const val RADIUS = "radius_miles"
        private val OWN_ROWS =
            setOf(
                "query",
                RADIUS,
                "by",
                "until",
                "must",
                "target_cents",
                "last_cents",
                "same_day_cents",
                "worth_delivery_cents",
                "worth_today_cents",
            )

        internal fun isElsewhere(field: String?): Boolean = field !in OWN_ROWS
    }
}

/** What is read back: the terms, and "Repeat this" beside them. */
private data class FindAsk(
    val terms: RawJson,
    val repeat: DealFields?,
    /** Whose search it is, only once they chose. */
    val shareHome: Boolean?,
    /** How much Pantopus does by them. */
    val level: String,
) {
    override fun toString(): String = "FindAsk"
}

/** Words that were typed in the Marketplace's search. They are handed over here, never in an address, and only to the page the tap opens. */
object FindItemWords {
    private var words: Triple<String, String?, Long>? = null

    fun handOver(
        query: String,
        category: String?,
    ) {
        words = Triple(query.trim(), category, System.currentTimeMillis())
    }

    internal fun take(): Pair<String, String?>? =
        words?.also { words = null }?.takeIf { System.currentTimeMillis() - it.third < SOON }?.let { it.first to it.second }

    private const val SOON = 15_000L
}

/**
 * "Find it for me" (03A): one item, looked for at its full price. It opens on the server's own first terms, or on those of a
 * search that is changed; nothing looks for anything before "Start looking".
 */
@HiltViewModel
@Suppress("TooManyFunctions", "LongParameterList")
class FindItemViewModel
    @Inject
    constructor(
        private val items: ItemsRepository,
        private val deals: DealsRepository,
        private val listings: ListingsRepository,
        private val viewingLocation: ViewingLocationRepository,
        private val switches: DealSwitches,
        private val learning: LearningSwitch,
        private val saved: SavedStateHandle,
        network: NetworkMonitor,
    ) : ViewModel() {
        private val dealId: String? = saved[DEAL_KEY]

        init {
            FindItemWords.take()?.let { (query, category) ->
                saved[QUERY_KEY] = query
                saved[CATEGORY_KEY] = category
            }
            // "Adjust preferences" on a card of the assistant's: everything it had is kept.
            AskedInChat.item()?.takeIf { dealId == null }?.let { asked ->
                saved[DRAFT] = FindItemDraft.from(asked.terms, saved = false).toJson()
                saved[SAID] = ArrayList(asked.said)
            }
        }

        private var said: List<String> = saved.get<ArrayList<String>>(SAID).orEmpty()

        private var rule: ItemRule? = null

        /** The clock of one that repeats, as the server gave it. */
        private var clock: DealFields? = null
        private val readBack =
            ReadBack<FindAsk, ItemPreviewResponse>(viewModelScope, { it.level to (it.repeat != null) }) {
                items.previewFind(it.terms, rule, it.repeat, it.shareHome, said.ifEmpty { null })
            }

        val online: StateFlow<Boolean> = network.isOnline
        private val _ui = MutableStateFlow(FindItemUi(changes = dealId != null, keptSeparate = saved[SEPARATE] ?: false, said = said))
        val ui: StateFlow<FindItemUi> = _ui.asStateFlow()

        init {
            load()
            viewModelScope.launch {
                online.collect {
                    if (!it) return@collect
                    if (_ui.value.factsFailed) readFactsAgain()
                    readBack.afterOffline()
                }
            }
            viewModelScope.launch {
                readBack.reading.collect { now ->
                    _ui.update { it.copy(reading = now) }
                    readFacts()
                    fillFirst(now)
                    // Refused with "Repeat this" on: the switch may have gone off meanwhile.
                    if (now.failed != null && _ui.value.draft.repeat.on) learning.refresh()
                }
            }
            // Without it there is only the ordinary search, and its row isn't drawn.
            viewModelScope.launch {
                learning.on.collect { on ->
                    val draft = _ui.value.draft
                    if (!on && draft.repeat.on && clock == null) change(draft.copy(repeat = draft.repeat.copy(on = false)))
                }
            }
        }

        /** A page that was opened from here may have changed what this rests on. What was typed stays, and says when it can't. */
        fun returned() = if (dealId != null && saved.get<String>(DRAFT) == null) load() else readAgain()

        /** What is saved now, in place of what was typed over an older one. */
        fun reload() {
            saved.remove<String>(DRAFT)
            load()
        }

        fun load(warning: String? = null) {
            _ui.update { it.copy(loading = true, failed = false, refused = null) }
            viewModelScope.launch {
                val own = dealId?.let { (items.goal(it) as? NetworkResult.Success)?.data?.takeIf { goal -> goal.isBuyer } }
                rule = own?.let { ItemRule(it.id, it.revision) }
                clock = own?.terms?.repeat?.let(::DealFields)
                val typed = FindItemDraft.fromJson(saved[DRAFT])
                // After something that went well it is filled in with what that was.
                val wantsRepeat = saved.get<Boolean>(REPEAT_KEY) == true && (learning.on.value || learning.checkAgain())
                val handed = if (wantsRepeat && own == null) RepeatHandOver.take(RepeatRole.Buyer) else null
                val first = if (own == null && dealId == null) items.previewFind(handed?.terms?.toRaw() ?: opening(), null) else null
                val terms = own?.terms ?: (first as? NetworkResult.Success)?.data?.terms
                val error = (first as? NetworkResult.Failure)?.error
                if (error == NetworkError.NotFound) switches.refresh()
                if (terms == null) {
                    _ui.update { it.copy(loading = false, failed = true, refused = error?.standing, existing = error?.dealId) }
                    return@launch
                }
                val repeat =
                    clock?.let { RepeatDraft.from(it, saved = true).renewed() }
                        ?: RepeatDraft.from(handed?.repeat).copy(on = wantsRepeat)
                // What went well was a thing of one kind: repeating it looks for that kind, not for all that shares the words.
                val known = own != null || handed != null
                val start = FindItemDraft.from(terms, saved = known, category = saved[CATEGORY_KEY])
                // Only a search that is there said what goes first; a new one follows what is remembered until they choose.
                val draft = typed ?: start.copy(repeat = repeat, preferSaid = own != null).leveledAs(own)
                _ui.update { it.copy(loading = false, draft = draft, warning = warning, repeats = clock != null) }
                // A must of a search that is changed waits for this list, and nothing else asks for it before something is typed.
                readFacts()
                readBack.anew(readable())
            }
        }

        /** While a permission stands "Handle everything" is what they chose, whichever of the two others it is saved as. */
        private fun FindItemDraft.leveledAs(own: ItemGoalDto?): FindItemDraft =
            if (own?.chosenLevel == DealLevelDto.HANDLE) copy(level = DealLevelDto.HANDLE) else this

        /** What the marketplace was asked for goes along; everything else is the server's to fill in. */
        private fun opening(): RawJson = FindItemDraft.opening(saved[QUERY_KEY], saved[CATEGORY_KEY], saved[SEARCH_KEY], saved[WATCH_KEY])

        private fun follow() = readBack.follow(readable())

        private fun readable(): FindAsk? {
            val now = _ui.value
            return now.draft.takeIf { !now.waitsForFacts && it.isReadable(now.facts) }?.let { ask(it, now) }
        }

        // ---- somebody at home is looking already ----

        /** Whether the words are being typed: the page doesn't change under the finger. */
        fun typing(now: Boolean) = _ui.update { it.copy(typing = now) }

        fun chooseHome(way: String) = _ui.update { it.copy(homeWay = way, homeProblem = null) }

        /** "Keep mine separate" sends nothing and isn't asked again on this sheet; joining starts no search of their own. */
        fun goOnFromHome() {
            val now = _ui.value
            val there = now.somebodyLooks ?: return
            if (now.homeWay == HomeSearchThereDto.SEPARATE) {
                saved[SEPARATE] = true
                _ui.update { it.copy(keptSeparate = true) }
                return
            }
            if (now.homeWay != HomeSearchThereDto.JOIN || now.joining) return
            _ui.update { it.copy(joining = true, homeProblem = null) }
            viewModelScope.launch {
                withContext(NonCancellable) {
                    when (val answer = items.joinHomeSearch(there.id)) {
                        is NetworkResult.Success -> {
                            saved.remove<String>(DRAFT)
                            _ui.update { it.copy(joining = false, openHome = there.id) }
                        }
                        is NetworkResult.Failure -> {
                            val gone = answer.error == NetworkError.NotFound
                            val words = if (gone) NOT_HERE_ANY_MORE else answer.error.standing ?: DealWords.UNHEARD
                            _ui.update { it.copy(joining = false, homeProblem = words) }
                            // It isn't shared any more: the terms are read once more, and the step goes with it.
                            if (gone) readBack.again()
                        }
                    }
                }
            }
        }

        private fun ask(
            draft: FindItemDraft,
            now: FindItemUi,
        ): FindAsk {
            val repeat = draft.repeat.takeIf { it.on }?.toFields(clock)
            // One that repeats is theirs alone: it isn't shared with the home.
            return FindAsk(draft.terms(now.facts), repeat, draft.shareHome.takeIf { repeat == null }, draft.level)
        }

        /** The typical price as the first offer, where the server has one and they haven't typed theirs. */
        private fun fillFirst(now: ReadingOf<ItemPreviewResponse>) {
            val draft = _ui.value.draft
            val suggested = now.read?.suggested?.get("target_cents")
            val fills = now.settled && draft.level == DealLevelDto.NEGOTIATE
            val filled = if (fills) draft.copy(aim = draft.aim.following(suggested)) else draft
            if (filled != draft) change(filled)
        }

        private var readingFacts: String? = null

        fun readFactsAgain() {
            _ui.update { it.copy(factsFailed = false) }
            readFacts()
        }

        /** What a thing of this kind can have, once the server says which kind the words mean. */
        private fun readFacts() {
            val now = _ui.value
            val category = now.category ?: return
            val wanted = now.factsWanted
            if (now.factsFor == wanted || readingFacts == wanted) return
            readingFacts = wanted
            if (now.waitsForFacts) follow()
            viewModelScope.launch {
                val list = (items.factList(category, now.kind, "") as? NetworkResult.Success)?.data
                readingFacts = null
                _ui.update {
                    if (list == null) it.copy(factsFailed = true) else it.copy(list = list, factsFor = wanted, factsFailed = false)
                }
                if (list == null) return@launch
                // The musts of a search that is changed count from here on.
                follow()
            }
        }

        fun change(draft: FindItemDraft) {
            val before = _ui.value.draft
            said =
                said.without(
                    "query" to (draft.query != before.query),
                    "by" to (draft.by != before.by),
                    "radius_miles" to (draft.radius != before.radius),
                    "limit_cents" to (draft.limit != before.limit),
                    "must" to (draft.must != before.must),
                )
            saved[SAID] = ArrayList(said)
            saved[DRAFT] = draft.toJson()
            _ui.update { it.copy(draft = draft, said = said, warning = null, existing = null) }
            readFacts()
            follow()
        }

        fun readAgain() = readBack.again()

        /** What was read is what is turned on, and nothing else. */
        fun start() {
            val now = _ui.value
            val read = now.read
            if (now.working) return
            // Somebody at home looks for the same: that is asked first.
            if (now.somebodyLooks != null) return _ui.update { it.copy(typing = false) }
            if (!now.reading.settled || read?.cardId == null) {
                _ui.update { it.copy(tries = it.tries + 1) }
                return
            }
            _ui.update { it.copy(working = true, warning = null, existing = null) }
            viewModelScope.launch { withContext(NonCancellable) { turnOn(now, read) } }
        }

        private suspend fun readNow(asked: FindAsk) =
            (items.previewFind(asked.terms, rule, asked.repeat, asked.shareHome, said.ifEmpty { null }) as? NetworkResult.Success)?.data

        private suspend fun turnOn(
            now: FindItemUi,
            read: ItemPreviewResponse,
        ) {
            val asked = ask(now.draft, now)
            val fresh = if (read.isFresh) read else readNow(asked)
            val card = fresh?.cardId
            if (card == null || fresh.permission != read.permission || fresh.endsLine != read.endsLine) {
                readBack.again()
                _ui.update { it.copy(working = false, warning = if (fresh == null) DealWords.NOT_CHECKED else CHANGED) }
                return
            }
            when (val answer = deals.save(card)) {
                is NetworkResult.Success -> {
                    saved.remove<String>(DRAFT)
                    val rule = answer.data.rule
                    if (asked.shareHome == true && rule.homeShared == false) GoalSaid.handOver(rule.id, ONLY_YOURS)
                    // It is for one search: what repeats has a page of its own.
                    val asksNext = asked.repeat == null && now.then?.kind == DealLevelThenDto.HOLD_PERMISSION
                    _ui.update { it.copy(working = false, openDeal = rule.id, openHold = asksNext) }
                }
                is NetworkResult.Failure -> {
                    val words = answer.error.standing ?: DealWords.UNHEARD
                    _ui.update { it.copy(working = false, warning = words, existing = answer.error.dealId) }
                    if (answer.error.dealCode == ELSEWHERE) {
                        // Changed on another device: what was typed was about the older search.
                        saved.remove<String>(DRAFT)
                        load(words)
                    } else if (answer.error.asksToReadAgain) {
                        readBack.again()
                    }
                }
            }
        }

        /** Only an alert, as it is today: the words, the kind of thing, the price and the distance, around where they look. */
        fun saveOnly() {
            val now = _ui.value
            if (now.saving || now.working) return
            if (now.draft.isEmpty) {
                _ui.update { it.copy(tries = it.tries + 1, warning = "Say what you’re looking for.") }
                return
            }
            if (now.draft.watchId != null) {
                _ui.update { it.copy(savedOnly = "It stays a quiet heads-up. I do nothing else with it.") }
                return
            }
            if (now.draft.searchId != null) {
                _ui.update { it.copy(savedOnly = "It stays an alert. I do nothing else with it.") }
                return
            }
            _ui.update { it.copy(saving = true, warning = null) }
            viewModelScope.launch {
                val words = saveAlert(now)
                _ui.update { it.copy(saving = false, warning = words, savedOnly = if (words == null) SAVED else null) }
            }
        }

        /** Null once it is saved; else why it isn't. */
        private suspend fun saveAlert(now: FindItemUi): String? {
            val place =
                (viewingLocation.resolve() as? NetworkResult.Success)?.data?.viewingLocation
                    ?: return "Choose where you look first, in the Marketplace."
            val most = dollarsToCents(now.draft.limit)?.takeIf { it > 0 }?.let { it / 100.0 }
            val body =
                SaveItemSearchBody(
                    query = now.draft.query.trim(),
                    filters = ItemSearchFiltersDto(category = now.category, maxPrice = most),
                    latitude = place.latitude,
                    longitude = place.longitude,
                    radiusMiles = now.draft.radius.toDoubleOrNull() ?: ANY_MILES,
                    notify = true,
                )
            val answer = listings.saveItemSearch(body)
            return (answer as? NetworkResult.Failure)?.error?.let { it.standing ?: "Couldn’t save this search. Try again." }
        }

        companion object {
            const val DEAL_KEY = "dealId"
            const val QUERY_KEY = "query"
            const val CATEGORY_KEY = "category"

            /** It opens with "Repeat this" on. */
            const val REPEAT_KEY = "repeat"

            /** A saved search that Pantopus handles from now on. */
            const val SEARCH_KEY = "search"

            /** A quiet heads-up that Pantopus handles from now on. */
            const val WATCH_KEY = "watch"
            private const val SEPARATE = "findItem.separate"
            private const val DRAFT = "findItem.draft"
            private const val SAID = "findItem.said"
            private const val ELSEWHERE = "DEAL_CHANGED"
            private const val CHANGED = "What I may do has changed. Read it once more."
            private const val SAVED = "Search saved. We’ll tell you when a match is posted."
            private const val ANY_MILES = 10.0
        }
    }
