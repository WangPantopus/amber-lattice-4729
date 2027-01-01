package app.pantopus.android.ui.screens.crewday.crew

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.crewday.CrewDayBusyDto
import app.pantopus.android.data.api.models.crewday.CrewDayDetailDto
import app.pantopus.android.data.api.models.crewday.CrewDayJobDto
import app.pantopus.android.data.api.models.crewday.CrewDayListDto
import app.pantopus.android.data.api.models.crewday.CrewDayNextRouteDto
import app.pantopus.android.data.api.models.crewday.CrewDayOfferDaysDto
import app.pantopus.android.data.api.models.crewday.CrewDayOptionDto
import app.pantopus.android.data.api.models.crewday.CrewDayPackagesDto
import app.pantopus.android.data.api.models.crewday.CrewDayPilotDto
import app.pantopus.android.data.api.models.crewday.CrewDaySameWork
import app.pantopus.android.data.api.models.crewday.CrewDayTemplateDto
import app.pantopus.android.data.api.models.crewday.CrewDayTripDto
import app.pantopus.android.data.api.models.crewday.CrewDayUsualDto
import app.pantopus.android.data.api.models.crewday.CrewDayUsualPriceDto
import app.pantopus.android.data.api.models.crewday.CrewDayWorthDto
import app.pantopus.android.data.api.models.crewday.CrewTeamDto
import app.pantopus.android.data.api.models.crewday.CrewTeamsDto
import app.pantopus.android.data.api.models.crewday.tripControls
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.crewday.CrewDayCrewRepository
import app.pantopus.android.data.crewday.CrewDayForm
import app.pantopus.android.data.crewday.CrewDayReports
import app.pantopus.android.data.crewday.CrewTeamsRepository
import app.pantopus.android.data.crewday.compared
import app.pantopus.android.data.crewday.crewDayCode
import app.pantopus.android.data.crewday.crewDayField
import app.pantopus.android.data.crewday.crewDayMessage
import app.pantopus.android.ui.screens.crewday.CrewDayUiState
import app.pantopus.android.ui.screens.crewday.crewCents
import app.pantopus.android.ui.screens.crewday.crewDollarsTyped
import app.pantopus.android.ui.screens.crewday.loaded
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalTime
import java.time.temporal.ChronoUnit
import javax.inject.Inject

/** A kind of home or an extra while it is typed; [key] keeps a row itself when another one above it goes. */
data class CrewDayPriceLine(
    val key: Int,
    val id: String? = null,
    val label: String = "",
    val typed: String = "",
    val needsLook: Boolean = false,
    val usualItemId: String? = null,
    /** Where the comparison stands at the server, for this very price. */
    val usual: CrewDayUsualDto? = null,
    /** What the crew says now; null: nothing yet. */
    val said: CrewDaySameWork? = null,
    val trip: CrewDayTripDto? = null,
    val tripSaid: Boolean = false,
) {
    val cents: Int? get() = if (needsLook) null else crewCents(typed)

    fun keep(): JSONObject =
        JSONObject()
            .put("id", id)
            .put("label", label)
            .put("typed", typed)
            .put("look", needsLook)
            .put("usual", usualItemId)
            .put("said", said?.let { JSONObject().put("yes", it.yes).put("cents", it.priceCents).put("tax", it.tax) })
            .put("trip", trip?.takeIf { tripSaid }?.let { JSONObject().put("drive", it.driveMinutes).put("setup", it.setupMinutes) })
            .put("trip_said", tripSaid)

    fun option() =
        CrewDayOptionDto(
            id = id,
            label = label,
            needsLook = needsLook,
            priceCents = cents,
            usualItemId = usualItemId,
            said = said,
            trip = trip,
            tripSaid = tripSaid,
        )

    /** The price, its name or its catalog service is another one now: what was said of the old one goes, and it is asked again. */
    fun askedAgain() = copy(usual = null, said = null)
}

/** A line [CrewDayPriceLine.keep] wrote. */
private fun JSONObject.line(key: Int) =
    CrewDayPriceLine(
        key = key,
        id = optString("id").ifEmpty { null },
        label = optString("label"),
        typed = optString("typed"),
        needsLook = optBoolean("look"),
        usualItemId = optString("usual").ifEmpty { null },
        said =
            optJSONObject("said")?.let {
                CrewDaySameWork(it.optBoolean("yes"), it.optInt("cents"), it.optString("tax").ifEmpty { null })
            },
        trip = optJSONObject("trip")?.let { CrewDayTripDto(it.minutesOf("drive"), it.minutesOf("setup")) },
        tripSaid = optBoolean("trip_said"),
    )

/** Work that isn't taxed has no tax in its catalog price either; when that is taken back, it isn't said yet. */
internal fun CrewDaySameWork.withTax(untaxed: Boolean): CrewDaySameWork =
    if (untaxed) copy(tax = "none") else copy(tax = tax.takeIf { it != "none" })

private fun JSONObject.minutesOf(key: String): Int? = if (isNull(key)) null else optInt(key)

/** What was typed, on what the server knows of the same price as long as nothing about it changed. */
private fun List<CrewDayPriceLine>.on(
    fresh: List<CrewDayPriceLine>,
    catalog: List<CrewDayUsualPriceDto>,
): List<CrewDayPriceLine> =
    map { line ->
        // Said of a catalog price that is another one by now: nobody said it of this one.
        val stands = line.said?.let { said -> !said.yes || catalog.any { it.id == line.usualItemId && it.priceCents == said.priceCents } }
        val typed = if (stands == false) line.copy(said = null) else line
        val known = fresh.firstOrNull { it.id != null && it.id == typed.id } ?: return@map typed
        val same = known.label == typed.label && known.typed == typed.typed && known.usualItemId == typed.usualItemId
        typed.copy(usual = known.usual.takeIf { same }, trip = if (typed.tripSaid) typed.trip else known.trip)
    }

/** The [field] of the form a sentence is about: it stands there. [press]: which try it was, so that the page goes there each time. */
data class CrewDayRefusedField(
    val field: String,
    val text: String,
    val press: Int,
)

/** The form as it stands: [form] without its prices and tax, which are kept as they are typed. */
data class CrewDayEditorUi(
    val list: CrewDayListDto,
    val form: CrewDayForm,
    val homes: List<CrewDayPriceLine>,
    val extras: List<CrewDayPriceLine>,
    val tax: String,
    /** The street's address as typed, to pick one from the list. */
    val street: String,
    /** "I have other work that day": only the time left is offered. */
    val otherWork: Boolean,
    /** The crew's own work on the date; null until read. */
    val jobs: List<CrewDayJobDto>? = null,
    /** What the server says about the date, and about the rain date, that were picked; null until it was asked. */
    val pilotDay: CrewDayPickedDay? = null,
    val rainDay: CrewDayPickedDay? = null,
    /** Daylight and the team for the picked date and hours, and for the rain date's; null until asked. */
    val look: CrewDayDateLook? = null,
    val rainLook: CrewDayDateLook? = null,
    /** The fields that may still change; null: all of them. */
    val editable: List<String>? = null,
    /** It can be opened from here: a new day, a draft, or one Pantopus sent back or set up. */
    val opens: Boolean = true,
    /** What the crew's next paid day has to be. An offer to a street isn't one yet. */
    val route: CrewDayNextRouteDto? = null,
    /** Null: the business runs one crew, or teams aren't open. */
    val teams: CrewTeamsDto? = null,
    /** After a refusal the crew must choose again, even when only one team remains. */
    val replacingTeam: Boolean = false,
    /** The saved day's status, and the team and things it was saved with; null for a new one. */
    val savedStatus: String? = null,
    val savedTeam: String? = null,
    val savedEquipment: List<String>? = null,
    /** The packages typed, where the crew offers them for this work; null: it names its own prices. */
    val packs: CrewDayPacks? = null,
    val packNames: CrewDayPackagesDto? = null,
    /** A saved day with prices of its own keeps them: packages are never put beside them. */
    val ownPriced: Boolean = false,
    val trip: CrewDayTripDraft? = null,
    val protectedTerms: Boolean = false,
) {
    fun can(field: String): Boolean = editable == null || field in editable

    val retryTeams: Boolean get() = replacingTeam && teams == null

    /** Only a first submission can rely on the new day's single team by default. */
    val team: CrewTeamDto?
        get() {
            val all = teams?.teams ?: return null
            val picked = form.teamId ?: return all.singleOrNull()?.takeIf { savedStatus == null && !replacingTeam }
            return all.firstOrNull { it.id == picked }
        }

    /** Worth a question: more than one team, or things that may stay behind. A day that is over has none. */
    val asksTeam: Boolean
        get() {
            val all = teams?.teams ?: return false
            if (savedStatus != null && savedStatus !in TEAM_OPEN) return false
            return replacingTeam || all.size > 1 || (form.teamId != null && team == null) || team?.equipmentIds?.isNotEmpty() == true
        }

    val missingTeam: String?
        get() {
            val mustSay = savedStatus == null || savedStatus in TEAM_PICKS
            val needsChoice = replacingTeam || (mustSay && (teams?.teams?.size ?: 0) > 1)
            return TEAM_WANTED.takeIf { needsChoice && team == null }
        }

    /** The date check's answer is for these: the hours, and the team with its things. */
    fun asked(rain: Boolean): CrewDayAsked? = form.asked(rain)?.copy(team = "${team?.id.orEmpty()} ${form.equipmentIds?.joinToString()}")

    val teamQuery: Map<String, String> get() = team?.let { form.teamQuery(it.id) }.orEmpty()

    /** A crew in the pilot says for each day and offer how long one home takes: no day takes more homes than fit. */
    val asksMinutes: Boolean get() = packs == null && (list.pilot.asksMinutes || teams != null) && can(CrewDayEditorViewModel.MINUTES_FIELD)

    /** Whether a sentence about this field can stand at it. */
    fun shows(field: String): Boolean =
        when (field) {
            CrewDayEditorViewModel.CAPACITY_FIELD -> can(field)
            CrewDayEditorViewModel.TEAM_FIELD -> asksTeam
            CrewDayEditorViewModel.MINUTES_FIELD -> asksMinutes || (otherWork && can("service_date"))
            else -> false
        }

    val taxRateBp: Int? get() = if (tax.isBlank()) 0 else tax.trim().toBigDecimalOrNull()?.movePointRight(2)?.toInt()

    /** How many homes fit in the time left, to say as it is typed; the server has the last word. */
    val fits: Int?
        get() {
            val minutes = form.minutesPerHome?.takeIf { packs == null && (otherWork || asksMinutes) && it > 0 } ?: return null
            val from = form.windowStart.minutes() ?: return null
            val to = form.windowEnd.minutes() ?: return null
            val taken =
                form.busy.sumOf { job ->
                    val start = job.start.minutes() ?: return@sumOf 0
                    val end = job.end.minutes() ?: return@sumOf 0
                    (minOf(to, end) - maxOf(from, start)).coerceAtLeast(0)
                }
            return ((to - from - taken) / minutes).coerceAtLeast(0)
        }
}

/** A day in one of these still takes another team; in the second two it has to say which. */
private const val TEAM_WANTED = "Pick which team goes."
private val TEAM_OPEN = setOf("draft", "declined", "pending_review", "awaiting_crew", "open", "in_progress")
private val TEAM_PICKS = setOf("draft", "declined")

private val CrewDayPilotDto?.asksMinutes: Boolean get() = this != null && on && takesPart

/** What is typed, to come back to after the app was closed behind the crew. */
private fun CrewDayEditorUi.keep(): String =
    JSONObject()
        .put("form", form.keep())
        .put("homes", JSONArray(homes.map { it.keep() }))
        .put("extras", JSONArray(extras.map { it.keep() }))
        .put("tax", tax)
        .put("street", street)
        .put("other_work", otherWork)
        .put("packs", packs?.keep())
        .put("own_priced", ownPriced)
        .put("replacing_team", replacingTeam)
        .put("review_trip", trip?.active == true || trip?.clear == true)
        .toString()

/** The day as the server has it, with what [keep] wrote over it; null when that can't be read. */
private fun CrewDayEditorUi.typed(
    saved: String,
    nextKey: () -> Int,
): CrewDayEditorUi? =
    runCatching {
        val typed = JSONObject(saved)
        if (typed.optBoolean("review_trip")) return null

        fun lines(name: String) = typed.getJSONArray(name).let { list -> List(list.length()) { list.getJSONObject(it).line(nextKey()) } }
        copy(
            form = form.kept(typed.getJSONObject("form")),
            homes = lines("homes").on(homes, list.usualPrices),
            extras = lines("extras"),
            tax = typed.getString("tax"),
            street = typed.getString("street"),
            otherWork = typed.getBoolean("other_work"),
            packs = typed.optJSONObject("packs")?.let(CrewDayPacks::read) ?: packs,
            ownPriced = typed.optBoolean("own_priced", ownPriced),
            replacingTeam = typed.optBoolean("replacing_team"),
        )
    }.getOrNull()

private fun String.minutes(): Int? =
    runCatching { ChronoUnit.MINUTES.between(LocalTime.MIDNIGHT, LocalTime.parse(this)).toInt() }.getOrNull()

/** A day saved from the form: [preview] shows it as homes will see it before it opens. */
data class CrewDaySaved(
    val dayId: String,
    val preview: Boolean,
)

/** New day (blank, for a request, a repeat, or what is left of a day), or a saved one to change. */
@HiltViewModel
@Suppress("TooManyFunctions")
class CrewDayEditorViewModel
    @Inject
    constructor(
        private val repository: CrewDayCrewRepository,
        private val crews: CrewTeamsRepository,
        reports: CrewDayReports,
        private val kept: SavedStateHandle,
    ) : ViewModel() {
        internal val calendarReview = CrewCalendarReview()

        private val businessId: String = arg(CrewDaysTabViewModel.BUSINESS_ID_KEY).orEmpty()
        private val repeatOf: String? = arg(REPEAT_KEY)

        /** The street a new day is for. */
        val requestId: String? = arg(REQUEST_KEY)
        val fill: Boolean = kept.get<Boolean>(FILL_KEY) == true

        /** An offer for that street, not a day: nothing opens until the homes choose it and the crew has checked its calendar. */
        val offering: Boolean = requestId != null && kept.get<Boolean>(OFFER_KEY) == true
        val offerNote: StateFlow<String> = kept.getStateFlow(OFFER_NOTE, "")
        val offerHours: StateFlow<Int> = kept.getStateFlow(OFFER_HOURS, DAY_HOURS)

        private fun reviewOffer() {
            access.edited()
            _state.value.loaded?.trip?.takeIf { it.thisOffer }?.let { changeTrip(it.copy(thisOffer = false)) }
        }

        fun writeOfferNote(words: String) {
            reviewOffer()
            kept[OFFER_NOTE] = words
        }

        fun offerFor(hours: Int) {
            reviewOffer()
            kept[OFFER_HOURS] = hours
        }

        /** Where homes decide one by one an offer stands for days, so that each has time to look. Null: as long as is usual. */
        val offerDays: StateFlow<Int?> = kept.getStateFlow<Int?>(OFFER_DAYS, null)

        fun offerForDays(days: Int) {
            reviewOffer()
            kept[OFFER_DAYS] = days
        }

        /** For how long an offer may stand there; null where one home chooses for its street. */
        fun offerDaysOf(ui: CrewDayEditorUi): CrewDayOfferDaysDto? =
            ui.list.requests
                .firstOrNull { offering && it.id == requestId && it.eachAnswers }
                ?.let { it.pool?.days ?: CrewDayOfferDaysDto() }

        /** The day being changed: the one it was opened for, or the draft its first save made. */
        private var dayId: String? = arg(SAVED_KEY) ?: arg(CrewDayBoardViewModel.DAY_ID_KEY)

        /** What the page says it is doing. */
        val purpose: Purpose =
            when {
                arg(CrewDayBoardViewModel.DAY_ID_KEY) != null -> Purpose.Edit
                offering -> Purpose.Offer
                fill -> Purpose.Fill
                repeatOf != null -> Purpose.Repeat
                else -> Purpose.New
            }

        private val _state = MutableStateFlow<CrewDayUiState<CrewDayEditorUi>>(CrewDayUiState.Loading)
        val state: StateFlow<CrewDayUiState<CrewDayEditorUi>> = _state.asStateFlow()

        private val _busy = MutableStateFlow<String?>(null)
        val busy: StateFlow<String?> = _busy.asStateFlow()

        private val _problem = MutableStateFlow<String?>(null)
        val problem: StateFlow<String?> = _problem.asStateFlow()

        private val _refusedAt = MutableStateFlow<CrewDayRefusedField?>(null)

        /** The field [problem] is about, as long as it says the same; null: it stands at the form's foot. */
        val refusedAt: StateFlow<CrewDayRefusedField?> = _refusedAt.asStateFlow()

        /** Says it, at its field where that is on the first step: the form goes there. */
        private fun say(
            text: String?,
            field: String? =
                when (text) {
                    MINUTES_WANTED -> MINUTES_FIELD
                    TEAM_WANTED -> TEAM_FIELD
                    else -> null
                },
        ) {
            _problem.value = text
            val at = field?.takeIf { text != null && _state.value.loaded?.shows(it) == true }
            _refusedAt.value = at?.let { CrewDayRefusedField(it, text.orEmpty(), (_refusedAt.value?.press ?: 0) + 1) }
            if (at != null) kept[STEP_KEY] = WORK
        }

        private val access = CrewDayEditorAccess(reports, kept, businessId, crews, requestId, offering) { dayId ?: repeatOf }

        private fun currentReader(): Boolean {
            if (access.current()) return true
            closeEditor(NetworkError.Forbidden)
            return false
        }

        private fun closeEditor(error: NetworkError) {
            access.closed = true
            _busy.value = null
            _problem.value = null
            _refusedAt.value = null
            kept[STEP_KEY] = WORK
            _state.value = CrewDayUiState.Error(error).copy(closed = true)
        }

        private fun reloadTerms() {
            _busy.value = null
            say("The trip conditions changed. Check the latest prices and limits before saving again.")
            load()
        }

        private suspend fun refused(error: NetworkError) {
            if (error.code in EDITOR_DENIED) return closeEditor(error)
            if (error.crewDayCode in RECHECK_TERMS) return reloadTerms()
            if (error.crewDayField?.startsWith("worth") == true) {
                kept[STEP_KEY] = if (error.crewDayField == "worth.min_proceeds_cents") WORK else PRICES
                return say(error.crewDayMessage)
            }
            if (error.crewDayCode != "TEAM_NEEDED") return say(error.crewDayMessage, error.crewDayField)
            kept[STEP_KEY] = WORK
            // A rejected choice is no longer usable, even if the next read never arrives.
            ui { it.copy(teams = null, replacingTeam = true, form = it.form.copy(teamId = null, equipmentIds = null)) }
            reloadTeams()
        }

        fun retryTeams() {
            if (_busy.value != null || _state.value.loaded?.retryTeams != true) return
            _busy.value = TEAMS
            viewModelScope.launch {
                reloadTeams()
                _busy.value = null
            }
        }

        private suspend fun reloadTeams() {
            val list = _state.value.loaded?.list ?: return
            val result = crews.teams(businessId)
            if (!currentReader() || _state.value.loaded?.list !== list) return
            when (result) {
                is NetworkResult.Failure ->
                    if (result.error.code in EDITOR_DENIED) {
                        closeEditor(result.error)
                    } else {
                        say("We couldn't reload the teams. Your changes are still here.")
                    }
                is NetworkResult.Success -> {
                    val page = access.noteRoster(result.data)
                    ui { it.copy(teams = page) }
                    if (page == null) {
                        say("No teams are available. Your changes are still here.")
                    } else {
                        say(TEAM_WANTED)
                    }
                }
            }
        }

        private val _saved = MutableSharedFlow<CrewDaySaved>(extraBufferCapacity = 1)
        val saved: SharedFlow<CrewDaySaved> = _saved.asSharedFlow()

        /** Where a new day's form is; kept while the app is away. An open day's few fields stay on one page. */
        val step: StateFlow<Int> = kept.getStateFlow(STEP_KEY, WORK)

        fun back() {
            _problem.value = null
            kept[STEP_KEY] = WORK
        }

        /** On to the prices, once the street and the date are known. */
        fun next() {
            val now = _state.value.loaded ?: return
            val missing = whereAndWhen(now)
            say(missing)
            if (missing == null) kept[STEP_KEY] = PRICES
        }

        private var nextKey = 0
        private var reading: Job? = null

        init {
            load()
        }

        private fun arg(key: String): String? = kept.get<String>(key)?.takeIf { it.isNotBlank() }

        /** The first day an offer sent now can name; null where the server didn't say, or it isn't an offer. */
        fun firstOfferDate(ui: CrewDayEditorUi): LocalDate? {
            val from = ui.list.requests.firstOrNull { offering && it.id == requestId }?.offerFrom ?: return null
            return (if (ui.form.conditional) from.conditional else from.guaranteed)?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        }

        fun load() {
            if (!currentReader() || _busy.value != null) return
            _state.value = CrewDayUiState.Loading
            viewModelScope.launch {
                val result = access.read(repository, dayId ?: repeatOf) ?: return@launch
                if (!currentReader()) return@launch
                when (result) {
                    is NetworkResult.Success -> start(result.data.list, result.data.detail, result.data.teams)
                    is NetworkResult.Failure ->
                        if (result.error.code in EDITOR_DENIED) {
                            closeEditor(
                                result.error,
                            )
                        } else {
                            _state.value = CrewDayUiState.Error(result.error)
                        }
                }
            }
        }

        /** Another team: busy hours filled from the last one's jobs go with it, ones typed by hand stay. */
        fun pickTeam(id: String) {
            val now = _state.value.loaded ?: return
            if (now.team?.id == id || now.teams?.teams?.none { it.id == id } != false) return
            val refusal = _refusedAt.value
            if (refusal?.field == TEAM_FIELD && refusal.text == _problem.value) say(null)
            val filled = now.jobs.orEmpty().filterNot { it.otherTeam }.map { CrewDayBusyDto(it.start, it.end) }
            val busy = if (now.form.busy == filled) emptyList() else now.form.busy
            ui { it.copy(form = it.form.copy(teamId = id, equipmentIds = null, busy = busy)) }
            readJobs()
        }

        /** Ticked and unticked among what the team has; with all of it ticked nothing is said. */
        fun toggleEquipment(id: String) {
            val team = _state.value.loaded?.team ?: return
            ui {
                val picked = (it.form.equipmentIds ?: team.equipmentIds).toSet()
                val next = if (id in picked) picked - id else picked + id
                val said = next.sorted().takeUnless { _ -> next == team.equipmentIds.toSet() }
                it.copy(form = it.form.copy(teamId = team.id, equipmentIds = said))
            }
            readJobs()
        }

        private fun start(
            list: CrewDayListDto,
            day: CrewDayDetailDto?,
            teams: CrewTeamsDto?,
        ) {
            val form =
                day?.let { CrewDayForm.of(it, repeat = dayId == null) }
                    // A gap is for homes nearby that nobody told of it: they can find it, unless the crew picks otherwise.
                    ?: CrewDayForm
                        .blank(list, list.requests.firstOrNull { it.id == requestId })
                        .within(list.pilot)
                        .copy(discoverable = fill)
            val open = dayId != null && (day?.status == "open" || day?.status == "in_progress")
            val route = (if (dayId == null) list.pilot else day?.pilot)?.nextRoute?.takeUnless { offering || open }
            val fresh =
                CrewDayEditorUi(
                    list = list,
                    form = form.shapedBy(route).let { if (open) it else it.timed(list) },
                    route = route,
                    teams = teams,
                    savedStatus = day?.status?.takeIf { dayId != null },
                    savedTeam = day?.team?.id?.takeIf { dayId != null },
                    savedEquipment = day?.team?.equipment?.map { it.id }?.sorted()?.takeIf { dayId != null },
                    homes = ownLines(form),
                    packs = CrewDayPacks.of(form.priceOptions),
                    ownPriced = day != null && CrewDayPacks.of(form.priceOptions) == null,
                    extras = form.addOns.map(::line),
                    tax = taxTyped(form.taxRateBp),
                    street = if (form.streetLabel.isBlank()) "" else "${form.streetLabel}, ${form.city}",
                    // In the pilot the minutes are said for every day, and so say nothing about other work.
                    otherWork = fill || form.busy.isNotEmpty() || (form.minutesPerHome != null && !list.pilot.asksMinutes),
                    editable = day?.editableFields?.takeIf { open },
                    opens = dayId == null || day?.can?.open == true,
                )
            access.original = day
            val checked = fresh.withTrip(day, newDay = dayId == null, gap = fill)
            _state.value = CrewDayUiState.Loaded(access.restore(checked) { nextKey++ })
            readPackages()
            readJobs()
            askWorth()
            askPilot(rain = false)
            askPilot(rain = true)
            lookedAt.clear()
            askLook(rain = false)
            askLook(rain = true)
        }

        /** The rows of the crew's own prices; where packages are sent, the usual two stand ready behind them. */
        private fun ownLines(form: CrewDayForm) =
            (if (CrewDayPacks.of(form.priceOptions) == null) form.priceOptions else CrewDayForm().priceOptions).map(::line)

        /** Whether the crew offers packages for this work. Unread or off, the form stays as it was. */
        private fun readPackages() {
            val service = _state.value.loaded?.form?.service?.takeIf(String::isNotEmpty) ?: return
            viewModelScope.launch {
                val names = (repository.packages(businessId, service) as? NetworkResult.Success)?.data?.takeIf { it.on } ?: return@launch
                ui {
                    if (it.form.service != service) {
                        it
                    } else {
                        it.copy(packNames = names, packs = it.packs ?: CrewDayPacks().takeUnless { _ -> it.ownPriced })
                    }
                }
            }
        }

        private fun line(option: CrewDayOptionDto) =
            CrewDayPriceLine(
                key = nextKey++,
                id = option.id,
                label = option.label,
                typed = crewDollarsTyped(option.priceCents),
                needsLook = option.needsLook,
                usualItemId = option.usualItemId,
                usual = option.usual,
                trip = option.trip,
            )

        // ── Changes ──

        internal fun changeTrip(draft: CrewDayTripDraft) {
            ui { it.copy(trip = draft) }
        }

        internal fun pickMinimum(
            conditional: Boolean,
            proceeds: Boolean,
        ) = ui { it.withMinimum(conditional, proceeds) }

        fun change(edit: (CrewDayForm) -> CrewDayForm) {
            val before = _state.value.loaded?.form
            ui { it.copy(form = edit(it.form)) }
            val now = _state.value.loaded?.form
            if (before?.serviceDate != now?.serviceDate) {
                readJobs()
                askPilot(rain = false)
            }
            if (before?.rainDate != now?.rainDate) askPilot(rain = true)
        }

        private fun ui(edit: (CrewDayEditorUi) -> CrewDayEditorUi) {
            if (!currentReader()) return
            val before = _state.value.loaded ?: return
            val next = edit(before).fitted().reviewedBy(before)
            if (!before.matchesInput(next)) access.edited()
            _state.value = CrewDayUiState.Loaded(next)
            _state.value.loaded?.let {
                kept[OWNER_KEY] = access.account
                kept[TYPED_KEY] = it.keep()
            }
            askWorth()
            askLook(rain = false)
            askLook(rain = true)
        }

        /** The crew said how many homes: here, or when it saved the day. */
        private val ownHomes: Boolean get() = dayId != null || kept.get<Boolean>(OWN_HOMES) == true

        /** A gap takes as many homes as fit in it, up to the usual number, until the crew picks a number itself. */
        private fun CrewDayEditorUi.fitted(): CrewDayEditorUi {
            if (!fill || route?.capacity != null) return this
            if (ownHomes || form.serviceDate.isEmpty()) return this
            val usual = kept.get<Int>(USUAL_HOMES) ?: form.capacity.also { kept[USUAL_HOMES] = it }
            return copy(form = form.copy(capacity = minOf(fits ?: return this, usual).coerceAtLeast(1)))
        }

        fun pickHomes(homes: Int) {
            kept[OWN_HOMES] = true
            change { it.copy(capacity = homes, minHomes = minOf(it.minHomes, homes)) }
        }

        /** Another service brings its own list of what is included, unless the crew already wrote its own. */
        fun pickService(key: String) {
            val services = _state.value.loaded?.list?.services.orEmpty()
            change { form ->
                val untouched = form.included == services.firstOrNull { it.key == form.service }?.included
                val list = _state.value.loaded?.list
                val usual = list?.usualMinutes(form.service)
                form.copy(
                    service = key,
                    // Untouched minutes go with the work.
                    minutesPerHome = if (form.minutesPerHome == usual) list?.usualMinutes(key) else form.minutesPerHome,
                    // It was said about the other work, and so was what its prices are compared with.
                    notTaxed = false,
                    included = if (untouched) services.firstOrNull { it.key == key }?.included.orEmpty() else form.included,
                )
            }
            ui {
                it.copy(
                    homes = it.homes.map { home -> home.copy(usualItemId = null).askedAgain() },
                    packs = null,
                    packNames = null,
                    ownPriced = false,
                )
            }
            readPackages()
        }

        fun setPacks(packs: CrewDayPacks) = ui { it.copy(packs = packs) }

        fun typeStreet(text: String) = ui { it.copy(street = text) }

        /** A rate takes back the word that the work isn't taxed, and the word clears the rate: only one of them holds. */
        fun typeTax(text: String) = sayTax { it.copy(tax = text, form = it.form.copy(notTaxed = it.form.notTaxed && text.isBlank())) }

        fun sayNotTaxed(on: Boolean) = sayTax { it.copy(tax = if (on) "" else it.tax, form = it.form.copy(notTaxed = on)) }

        /** What was asked is being answered: the sentence that asked for it goes. */
        private fun sayTax(edit: (CrewDayEditorUi) -> CrewDayEditorUi) {
            _problem.value = null
            ui(edit)
        }

        fun setHome(line: CrewDayPriceLine) =
            ui {
                it.copy(
                    homes =
                        it.homes.map { old ->
                            val other = old.label != line.label || old.typed != line.typed || old.usualItemId != line.usualItemId
                            when {
                                old.key != line.key -> old
                                other -> line.askedAgain()
                                else -> line
                            }
                        },
                )
            }

        /** One trip for the whole day: it stands on every price that is compared. */
        fun sayTrip(trip: CrewDayTripDto) =
            ui {
                val said = trip.takeUnless { t -> t.driveMinutes == null && t.setupMinutes == null }
                it.copy(homes = it.homes.map { home -> if (home.usualItemId == null) home else home.copy(trip = said, tripSaid = true) })
            }

        private val _worth = MutableStateFlow<CrewDayWorthDto?>(null)

        /** Whether the discounts are worth it, worked out by the server for the form as it stands; null: nothing to say. */
        val worth: StateFlow<CrewDayWorthDto?> = _worth.asStateFlow()

        private val _worthOld = MutableStateFlow(false)

        /** The last question got no answer: what is shown may be old. */
        val worthOld: StateFlow<Boolean> = _worthOld.asStateFlow()
        private var worthAsking: Job? = null
        private var worthAsked: String? = null

        /** Asks again when something changed that counts for it, once the typing rests. */
        private fun askWorth() {
            val form = _state.value.loaded?.typedForm() ?: return
            if (_state.value.loaded?.trip?.active == true || form.priceOptions.none { it.compared }) {
                worthAsking?.cancel()
                worthAsked = null
                _worth.value = null
                return
            }
            val now = form.worth().toString()
            if (now == worthAsked) return
            worthAsked = now
            worthAsking?.cancel()
            worthAsking =
                viewModelScope.launch {
                    delay(TYPING_RESTS_MS)
                    val answer = repository.worth(businessId, form, dayId)
                    // A server without it yet, or somebody who doesn't see money: nothing is said.
                    val refused = (answer as? NetworkResult.Failure)?.error?.code?.let { it < SERVER_FAULT } == true
                    if (refused) _worth.value = null
                    if (answer is NetworkResult.Success) _worth.value = answer.data
                    _worthOld.value = answer is NetworkResult.Failure && !refused
                    // It is asked again with the next change.
                    if (answer is NetworkResult.Failure && !refused) worthAsked = null
                }
        }

        fun setExtra(line: CrewDayPriceLine) = ui { it.copy(extras = it.extras.map { old -> if (old.key == line.key) line else old }) }

        fun addHome() = ui { it.copy(homes = it.homes + CrewDayPriceLine(nextKey++)) }

        fun addExtra() = ui { it.copy(extras = it.extras + CrewDayPriceLine(nextKey++, needsLook = true)) }

        fun removeLine(key: Int) =
            ui {
                it.copy(homes = it.homes.filterNot { l -> l.key == key }, extras = it.extras.filterNot { l -> l.key == key })
            }

        private fun CrewDayForm.withoutJobs(keepsMinutes: Boolean) =
            copy(busy = emptyList(), minutesPerHome = minutesPerHome.takeIf { keepsMinutes })

        fun setOtherWork(on: Boolean) {
            ui { it.copy(otherWork = on, form = if (on) it.form else it.form.withoutJobs(it.asksMinutes)) }
            readJobs()
        }

        /** The hours already on the crew's Pantopus calendar that day, as a start; the crew changes them as it likes. */
        private fun readJobs() {
            reading?.cancel()
            val now = _state.value.loaded ?: return
            if (!now.otherWork || now.form.serviceDate.isEmpty() || now.editable != null) return ui { it.copy(jobs = null) }
            reading =
                viewModelScope.launch {
                    val read = repository.jobs(businessId, now.form.serviceDate, now.teamQuery)
                    val jobs = (read as? NetworkResult.Success)?.data.orEmpty()
                    ui {
                        val form = it.form
                        val own = jobs.filterNot { job -> job.otherTeam }
                        val hours = form.busy.ifEmpty { own.map { job -> CrewDayBusyDto(job.start, job.end) } }
                        it.copy(jobs = jobs, form = form.copy(busy = hours, minutesPerHome = form.minutesPerHome ?: USUAL_MINUTES))
                    }
                }
        }

        private val asking = mutableMapOf<Boolean, Job>()
        private val looking = mutableMapOf<Boolean, Job>()
        private val lookedAt = mutableMapOf<Boolean, CrewDayAsked>()

        /** Asks about daylight and the team whenever the picked date or hours, or the rain date's, are new ones. */
        private fun askLook(rain: Boolean) {
            val now = _state.value.loaded ?: return
            val asked = now.asked(rain)?.takeIf { now.editable == null }
            if (asked == lookedAt[rain]) return
            looking.remove(rain)?.cancel()
            if (asked == null) {
                lookedAt.remove(rain)
                return
            }
            lookedAt[rain] = asked
            looking[rain] =
                viewModelScope.launch {
                    val result = repository.look(businessId, asked.date, dayId, asked.start, asked.end, now.teamQuery)
                    val said = result as? NetworkResult.Success
                    val look = CrewDayDateLook(asked, said?.data?.daylight, said?.data?.team)
                    ui { if (rain) it.copy(rainLook = look) else it.copy(look = look) }
                }
        }

        /** Asks about the picked date, or the rain date. Hours that nobody changed become those of that date. */
        private fun askPilot(rain: Boolean) {
            asking.remove(rain)?.cancel()
            val now = _state.value.loaded ?: return
            val pilot = now.limits ?: return
            val date = if (rain) now.form.rainDate else now.form.serviceDate
            if (date.isEmpty() || now.editable != null) return
            asking[rain] =
                viewModelScope.launch {
                    val said = repository.pilotDay(businessId, date, dayId, now.form.serviceDate.takeIf { rain })
                    val says = if (said is NetworkResult.Success) said.data else pilot.usual(date)
                    val picked = CrewDayPickedDay(date, says ?: return@launch)
                    ui { if (rain) it.withRainDay(picked) else it.withDay(picked) }
                }
        }

        private suspend fun checkTerms(
            now: CrewDayEditorUi,
            same: () -> Boolean,
        ): Boolean {
            val reviewed = access.review(repository, now)
            if (!currentReader()) return false
            return when {
                reviewed is NetworkResult.Failure -> {
                    _busy.value = null
                    refused(reviewed.error)
                    false
                }
                !same() -> {
                    _busy.value = null
                    reviewOffer()
                    say("Check your changes before sending again.")
                    false
                }
                reviewed is NetworkResult.Success && reviewed.data -> true
                else -> {
                    reloadTerms()
                    false
                }
            }
        }

        // ── Saving ──

        /** Saves the day; [preview]: then shows it as homes will see it. The server checks the whole form as one. */
        fun save(preview: Boolean) {
            val now = _state.value.loaded ?: return
            if (!currentReader() || _busy.value != null || now.retryTeams) return
            val missing = missing(now, goesOut = preview && now.opens)
            say(missing)
            if (missing != null) return
            val form = now.forSubmission().withoutUnchangedTeam(now)
            val same = access.unchanged(now, state, calendarReview.thisVisit())
            _busy.value = if (preview) PREVIEW else SAVE
            viewModelScope.launch {
                if (!checkTerms(now, same)) return@launch
                val id = dayId
                val result =
                    if (id == null) {
                        repository.create(businessId, form, open = false, repeatOf = repeatOf, requestId = requestId)
                    } else {
                        calendarReview.submit(stillCurrent = same) { checked ->
                            access.updateDay(repository, id, form, now, checked, same)
                        }
                    }
                if (!currentReader()) return@launch
                when (result) {
                    is NetworkResult.Success -> {
                        if (!access.permitsEdit(result.data, id)) return@launch closeEditor(NetworkError.Forbidden)
                        dayId = result.data.id
                        kept[SAVED_KEY] = result.data.id
                        if (!form.matchesDay(result.data)) return@launch reloadTerms()
                        access.original = result.data
                        // The lines have their own ids now: the next save changes them instead of adding them again.
                        ui {
                            it.copy(
                                homes = if (it.packs == null) it.homes.named(result.data.priceOptions) else it.homes,
                                packs = it.packs?.named(result.data.priceOptions.orEmpty()),
                                extras = it.extras.named(result.data.addOns),
                            ).withTrip(result.data, newDay = false, gap = fill)
                        }
                        _saved.emit(CrewDaySaved(result.data.id, preview))
                    }
                    is NetworkResult.Failure -> refused(result.error)
                }
                _busy.value = null
            }
        }

        private val _offered = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

        /** The offer went out. */
        val offered: SharedFlow<Unit> = _offered.asSharedFlow()

        fun sendOffer() {
            val now = _state.value.loaded ?: return
            val request = requestId?.takeIf { currentReader() && _busy.value == null && !now.retryTeams } ?: return
            say(missing(now, goesOut = true))
            if (_problem.value != null) return
            val same = access.unchanged(now, state, calendarReview.thisVisit())
            val form = now.forSubmission(offer = true)
            val note = offerNote.value
            val hours = offerHours.value
            val range = offerDaysOf(now)
            val days = offerDays.value.takeIf { range != null }
            if (days != null && range != null && days !in range.least..range.usual) {
                kept[OFFER_DAYS] = null
                reviewOffer()
                return say("Check how long your offer stands.")
            }
            _busy.value = OFFER
            viewModelScope.launch {
                if (!checkTerms(now, same)) return@launch
                if (now.trip?.thisOffer == true) changeTrip(now.trip.copy(thisOffer = false))
                val sent = repository.makeOffer(request, businessId, form, note, hours, days)
                if (!currentReader()) return@launch
                when (sent) {
                    is NetworkResult.Success -> _offered.emit(Unit)
                    is NetworkResult.Failure -> refused(sent.error)
                }
                _busy.value = null
            }
        }

        // ── Templates ──

        private val _templateSaved = MutableStateFlow(false)

        /** These prices were just kept as the usual ones. */
        val templateSaved: StateFlow<Boolean> = _templateSaved.asStateFlow()

        fun useTemplate(template: CrewDayTemplateDto) =
            ui {
                template.capacity?.let { homes -> kept[USUAL_HOMES] = homes }
                val used = it.form.using(template)
                // The crew's own number stays, and no template goes below the homes a trip needs.
                val homes = if (ownHomes) it.form.capacity else maxOf(used.capacity, if (used.conditional) used.minHomes else 1)
                val form = used.copy(capacity = homes).shapedBy(it.route)
                it.copy(
                    form = form,
                    homes = ownLines(form),
                    // A form saved with packages brings them; one with prices of its own puts packages away.
                    packs = CrewDayPacks.of(form.priceOptions),
                    // So that packages read after this don't go beside the form's own prices.
                    ownPriced = CrewDayPacks.of(form.priceOptions) == null,
                    extras = form.addOns.map(::line),
                    tax = taxTyped(form.taxRateBp),
                ).withTemplateTerms(template)
            }

        fun saveTemplate() {
            val now = _state.value.loaded ?: return
            if (!currentReader() || _busy.value != null) return
            val invalid = now.tripIssue(template = true)
            if (invalid != null) return say(invalid)
            val same = access.unchanged(now, state, calendarReview.thisVisit())
            _busy.value = TEMPLATE
            _problem.value = null
            viewModelScope.launch {
                if (!checkTerms(now, same)) return@launch
                val saved = access.saveTemplate(repository, now)
                if (!currentReader()) return@launch
                when (saved) {
                    is NetworkResult.Success -> {
                        val checked = saved.data ?: return@launch reloadTerms()
                        ui { it.copy(list = checked) }
                        _templateSaved.value = true
                    }
                    is NetworkResult.Failure -> refused(saved.error)
                }
                _busy.value = null
            }
        }

        private fun taxTyped(rateBp: Int): String = if (rateBp > 0) (rateBp / PERCENT).toString().removeSuffix(".0") else ""

        enum class Purpose { New, Fill, Repeat, Edit, Offer }

        companion object {
            const val REPEAT_KEY = "repeat"
            const val REQUEST_KEY = "request"
            const val FILL_KEY = "fill"
            private const val OWN_HOMES = "ownHomes"
            private const val USUAL_HOMES = "usualHomes"
            private const val TYPING_RESTS_MS = 700L
            private const val SERVER_FAULT = 500
            const val PREVIEW = "preview"
            const val SAVE = "save"
            const val OFFER_KEY = "offer"
            const val OFFER = "offer"
            const val TEMPLATE = "template"
            const val DAY_HOURS = 24
            private const val OFFER_NOTE = "crewDay.offerNote"
            private const val OFFER_HOURS = "crewDay.offerHours"
            private const val OFFER_DAYS = "crewDay.offerDays"
            const val WORK = 1
            const val PRICES = 2
            const val LOOK = 3
            private const val STEP_KEY = "crewDay.editorStep"
            private const val SAVED_KEY = "crewDay.savedDay"
            private const val PERCENT = 100.0
            const val MINUTES_WANTED =
                "Say how many minutes one home takes, your way there included: 10 to 600. A day never takes more homes than fit."
            const val CAPACITY_FIELD = "capacity"
            const val TEAM_FIELD = "team_id"
            private const val TEAMS = "teams"
            const val MINUTES_FIELD = "minutes_per_home"
        }
    }

private const val CONFLICT = 409
private const val GONE = 410
private val EDITOR_DENIED = setOf(NetworkError.Forbidden.code, NetworkError.NotFound.code, NetworkError.Unauthorized.code, GONE)
private const val CHANGED_REVIEW = """{"code":"CHANGED","error":"Check the current trip conditions."}"""
private const val TYPED_KEY = "crewDay.typedDay"
private const val OWNER_KEY = "crewDay.formOwner"
private val RECHECK_TERMS = setOf("WORTH_UNAVAILABLE", "NOT_EDITABLE", "CHANGED", "GROUP_CHANGED", "NOT_POSSIBLE")
private const val CHANGED_TEAM = """{"code":"TEAM_NEEDED","error":"Check which team goes again."}"""

private data class CrewDayEditorRead(
    val list: CrewDayListDto,
    val detail: CrewDayDetailDto?,
    val teams: CrewTeamsDto?,
)

/** A draft and its private terms are available only after this reader may edit both the business and the day. */
private class CrewDayEditorAccess(
    private val reports: CrewDayReports,
    private val kept: SavedStateHandle,
    private val businessId: String,
    private val crews: CrewTeamsRepository,
    private val requestId: String?,
    private val offering: Boolean,
    private val dayId: () -> String?,
) {
    private val reader = reports.beforeReading()
    val account = reader.account
    var closed = false
    var original: CrewDayDetailDto? = null
    private var roster: CrewTeamsDto? = null
    private var requested = 0
    private var revision = 0L

    fun edited() {
        revision++
    }

    /** Unticking and ticking a preference is a new answer, even if the text is identical. */
    fun unchanged(
        now: CrewDayEditorUi,
        state: StateFlow<CrewDayUiState<CrewDayEditorUi>>,
        here: () -> Boolean,
    ): () -> Boolean {
        val captured = revision
        return { here() && current() && captured == revision && now.matchesInput(state.value.loaded) }
    }

    fun current(): Boolean {
        val now = reports.beforeReading()
        val owner = kept.get<String>(OWNER_KEY)
        val signedIn = account != null && account == now.account && now.session == reader.session
        val sameOwner = owner == null || owner == now.account
        if (closed || !signedIn || !sameOwner) return false
        return reports.routeAccess.latest(businessId, "", dayId()) <= reader.losses
    }

    fun restore(
        fresh: CrewDayEditorUi,
        nextKey: () -> Int,
    ): CrewDayEditorUi {
        val typed = kept.get<String>(TYPED_KEY)
        if (typed == null) kept[OWNER_KEY] = account
        if (kept.get<String>(OWNER_KEY) != account) return fresh
        // Private choices need the current server prices, including their current ids.
        if (fresh.protectedTerms || fresh.trip?.fromSaved == true) return fresh
        return typed?.let { fresh.typed(it, nextKey) } ?: fresh
    }

    fun permitsEdit(
        day: CrewDayDetailDto,
        expectedId: String?,
    ): Boolean {
        if (day.id.isBlank() || !day.canEdit) return false
        if (expectedId != null && day.id != expectedId) return false
        return day.businessUserId == businessId || (day.businessUserId == null && !day.hasTripConditions)
    }

    /** Edit and Repeat share a day check. A worker who cannot edit can still be on the route. */
    private suspend fun readDay(
        repository: CrewDayCrewRepository,
        id: String,
    ): NetworkResult<CrewDayDetailDto> {
        val turn = requested
        val asked = reports.beforeReading()
        val result = repository.day(id)
        if (turn != requested || !current()) return NetworkResult.Failure(NetworkError.Forbidden)
        when (result) {
            is NetworkResult.Failure -> reports.dayRefused(id, businessId, result.error, asked)
            is NetworkResult.Success -> {
                val day = result.data
                if (!day.matchesReportDay(id, businessId)) return NetworkResult.Failure(NetworkError.Forbidden)
                if (day.canEdit || day.onRoute) {
                    reports.rememberDays(businessId, day.reportDays(), asked)
                } else {
                    reports.dayRefused(id, businessId, NetworkError.Forbidden, asked)
                }
            }
        }
        if (turn != requested || !current()) return NetworkResult.Failure(NetworkError.Forbidden)
        return result
    }

    suspend fun read(
        repository: CrewDayCrewRepository,
        from: String?,
    ): NetworkResult<CrewDayEditorRead>? {
        val turn = ++requested
        val list = repository.list(businessId)
        return when {
            turn != requested -> null
            list is NetworkResult.Failure -> list
            list is NetworkResult.Success && current() && list.data.canEdit -> {
                val day = from?.let { readDay(repository, it) }
                val detail = (day as? NetworkResult.Success)?.data
                when {
                    turn != requested -> null
                    day is NetworkResult.Failure -> day
                    !current() || (detail != null && !permitsEdit(detail, from)) -> NetworkResult.Failure(NetworkError.Forbidden)
                    from == null && !list.data.permitsRequest(requestId, offering) -> NetworkResult.Failure(NetworkError.NotFound)
                    else -> choices(list.data, detail, turn)
                }
            }
            else -> NetworkResult.Failure(NetworkError.Forbidden)
        }
    }

    suspend fun review(
        repository: CrewDayCrewRepository,
        now: CrewDayEditorUi,
    ): NetworkResult<Boolean> {
        val fresh = repository.list(businessId)
        lossOfAccess(fresh)?.let { return it }
        // A temporary list failure must not hide a day-level loss of access.
        val day = original
        val permitted = day?.let { checkDay(repository, it) }
        val street = requestId.takeIf { offering || day == null }
        return when {
            !current() -> NetworkResult.Failure(NetworkError.Forbidden)
            permitted is NetworkResult.Failure && permitted.error.code in EDITOR_DENIED -> permitted
            fresh is NetworkResult.Failure -> fresh
            permitted is NetworkResult.Failure -> permitted
            permitted is NetworkResult.Success && !permitted.data -> NetworkResult.Success(false)
            fresh !is NetworkResult.Success || !fresh.data.permitsRequest(street, offering) -> NetworkResult.Success(false)
            !now.sameControls(fresh.data, street) -> NetworkResult.Success(false)
            else -> checkRoster(now)
        }
    }

    private fun lossOfAccess(fresh: NetworkResult<CrewDayListDto>): NetworkResult.Failure? =
        when {
            !current() -> NetworkResult.Failure(NetworkError.Forbidden)
            fresh is NetworkResult.Success && !fresh.data.canEdit -> NetworkResult.Failure(NetworkError.Forbidden)
            fresh is NetworkResult.Failure && fresh.error.code in EDITOR_DENIED -> fresh
            else -> null
        }

    /** A missing endpoint is compatible only with an unassigned form that never had a team. */
    private suspend fun checkRoster(now: CrewDayEditorUi): NetworkResult<Boolean> {
        val reply = crews.teams(businessId)
        if (reply is NetworkResult.Failure) {
            val legacy = reply.error == NetworkError.NotFound && roster == null && now.form.teamId == null
            return if (legacy) NetworkResult.Success(true) else reply
        }
        val live = (reply as NetworkResult.Success).data
        val assigned = now.team
        val validTeam = now.form.teamId == null || assigned != null
        val validGear = now.form.equipmentIds.orEmpty().all { it in assigned?.equipmentIds.orEmpty() }
        val hasChoices = live.on && live.teams.isNotEmpty()
        val stale = !validTeam || !validGear || (hasChoices && live != roster)
        return if (stale) {
            NetworkResult.Failure(NetworkError.ClientError(CONFLICT, CHANGED_TEAM))
        } else {
            NetworkResult.Success(live == roster)
        }
    }

    private suspend fun checkDay(
        repository: CrewDayCrewRepository,
        day: CrewDayDetailDto,
    ): NetworkResult<Boolean> {
        return when (val read = readDay(repository, day.id)) {
            is NetworkResult.Failure -> read
            is NetworkResult.Success ->
                if (permitsEdit(read.data, day.id)) {
                    NetworkResult.Success(day.sameTrip(read.data))
                } else {
                    NetworkResult.Failure(NetworkError.Forbidden)
                }
        }
    }

    suspend fun updateDay(
        repository: CrewDayCrewRepository,
        id: String,
        form: CrewDayForm,
        now: CrewDayEditorUi,
        checked: Boolean?,
        matches: () -> Boolean,
    ): NetworkResult<CrewDayDetailDto> {
        if (checked == true) {
            val review = review(repository, now)
            if (review is NetworkResult.Failure) return review
            if (!current()) return NetworkResult.Failure(NetworkError.Forbidden)
            if (!(review as NetworkResult.Success).data || !matches()) {
                return NetworkResult.Failure(NetworkError.ClientError(CONFLICT, CHANGED_REVIEW))
            }
        }
        return when (val changed = repository.edit(id, form, now.editable, checked)) {
            is NetworkResult.Success -> NetworkResult.Success(changed.data.day)
            is NetworkResult.Failure -> changed
        }
    }

    suspend fun saveTemplate(
        repository: CrewDayCrewRepository,
        now: CrewDayEditorUi,
    ): NetworkResult<CrewDayListDto?> {
        val form = now.forSubmission()
        val result = repository.saveTemplate(businessId, form)
        if (result is NetworkResult.Failure) return result
        if (!current()) return NetworkResult.Failure(NetworkError.Forbidden)
        return when (val fresh = repository.list(businessId)) {
            is NetworkResult.Failure -> fresh
            is NetworkResult.Success -> {
                val page = fresh.data
                if (!page.canEdit) return NetworkResult.Failure(NetworkError.Forbidden)
                val saved = page.templates?.singleOrNull { it.service == form.service }
                val same = saved != null && form.matchesTerms(saved.worth, saved.priceOptions)
                NetworkResult.Success(page.takeIf { same && it.tripControls == now.list.tripControls })
            }
        }
    }

    fun noteRoster(teams: CrewTeamsDto?): CrewTeamsDto? {
        roster = teams
        return teams?.takeIf { it.on && it.teams.isNotEmpty() }
    }

    private suspend fun choices(
        page: CrewDayListDto,
        detail: CrewDayDetailDto?,
        turn: Int,
    ): NetworkResult<CrewDayEditorRead>? {
        val teams = crews.teams(businessId)
        if (turn != requested) return null
        if (!current()) return NetworkResult.Failure(NetworkError.Forbidden)
        if (teams is NetworkResult.Failure && teams.error.code in EDITOR_DENIED && teams.error != NetworkError.NotFound) return teams
        val choices = noteRoster((teams as? NetworkResult.Success)?.data)
        return NetworkResult.Success(CrewDayEditorRead(page, detail, choices))
    }
}

private fun CrewDayEditorUi.withDay(picked: CrewDayPickedDay): CrewDayEditorUi {
    val untouched = form.windowStart to form.windowEnd in listOfNotNull(pilotDay?.hours, limits?.let { it.from to it.to })
    val (from, to) = picked.hours.takeIf { untouched } ?: return copy(pilotDay = picked)
    return copy(pilotDay = picked, form = form.at(from, to))
}

private fun CrewDayEditorUi.withRainDay(picked: CrewDayPickedDay): CrewDayEditorUi {
    val untouched = form.rainStart to form.rainEnd in listOfNotNull(rainDay?.hours, form.windowStart to form.windowEnd)
    val (from, to) = picked.hours.takeIf { untouched } ?: return copy(rainDay = picked)
    return copy(rainDay = picked, form = form.copy(rainStart = from, rainEnd = to))
}

/** The form with its prices and tax as they were typed. */
internal fun CrewDayEditorUi.typedForm(): CrewDayForm =
    form.copy(
        taxRateBp = taxRateBp ?: 0,
        priceOptions =
            packs?.options(packNames?.can.orEmpty().map { it.key })
                ?: homes.map { it.copy(said = it.said?.withTax(form.notTaxed)).option() },
        // With packages no minutes are said for the day: each package says its own.
        minutesPerHome = form.minutesPerHome.takeIf { packs == null },
        addOns = extras.map { it.option() },
    )

/** For a saved day only a change is sent, so nothing is taken back by saving. */
private fun CrewDayForm.withoutUnchangedTeam(ui: CrewDayEditorUi): CrewDayForm {
    val same = !ui.replacingTeam && ui.savedStatus != null && teamId == ui.savedTeam && equipmentIds == ui.savedEquipment
    return if (same) copy(teamId = null, equipmentIds = null) else this
}

private fun List<CrewDayPriceLine>.named(options: List<CrewDayOptionDto>?): List<CrewDayPriceLine> =
    mapIndexed { at, line ->
        options?.getOrNull(at)?.let { line.copy(id = it.id ?: line.id, usual = it.usual, said = null, tripSaid = false) } ?: line
    }

private val MINUTES = 10..600

/** [goesOut]: homes will read it. A draft can wait with its tax; nothing goes out before the crew said something about it. */
private fun missing(
    ui: CrewDayEditorUi,
    goesOut: Boolean,
): String? =
    whereAndWhen(ui)
        ?: ui.packs?.missing
        ?: ui.tripIssue()
        ?: when {
            ui.taxRateBp == null -> "Enter the sales tax as a percent, like 8.7."
            goesOut && ui.taxRateBp == 0 && !ui.form.notTaxed ->
                "Say how much sales tax is inside your prices, or that this work isn't taxed."
            else -> null
        }

private fun whereAndWhen(ui: CrewDayEditorUi): String? =
    when {
        ui.form.streetLabel.isBlank() || ui.form.center == null || ui.form.center?.latitude == 0.0 ->
            "Pick an address on the street from the list, so homes nearby can find their price."
        ui.form.serviceDate.isEmpty() -> "Pick the date."
        ui.missingTeam != null -> ui.missingTeam
        ui.asksMinutes && ui.form.minutesPerHome !in MINUTES -> CrewDayEditorViewModel.MINUTES_WANTED
        else -> null
    }

private const val USUAL_MINUTES = 45

/** In the pilot every day and every offer has its minutes: the template's for this work, else the usual ones. */
private fun CrewDayForm.timed(list: CrewDayListDto): CrewDayForm =
    if (list.pilot.asksMinutes) copy(minutesPerHome = minutesPerHome ?: list.usualMinutes(service)) else this

private fun CrewDayListDto.usualMinutes(service: String): Int =
    templates?.firstOrNull { it.service == service }?.minutesPerHome ?: USUAL_MINUTES

private fun CrewDayForm.shapedBy(route: CrewDayNextRouteDto?): CrewDayForm {
    val homes = route?.capacity ?: capacity
    return copy(
        capacity = homes,
        conditional = route?.commitment?.let { it == "conditional" } ?: conditional,
        minHomes = route?.minHomes ?: minOf(minHomes, homes),
    )
}

/** A blank form's usual hours; those of the first paid days for a crew that takes part. */
private fun CrewDayForm.within(pilot: CrewDayPilotDto?): CrewDayForm =
    pilot
        ?.takeIf { it.on && it.takesPart && it.from.isNotEmpty() && it.to.isNotEmpty() }
        ?.let { copy(windowStart = it.from, windowEnd = it.to) }
        ?: this
