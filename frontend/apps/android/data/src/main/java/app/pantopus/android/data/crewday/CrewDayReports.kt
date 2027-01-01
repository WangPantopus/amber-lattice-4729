package app.pantopus.android.data.crewday

import android.content.Context
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyStopAnswerDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyStopsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import app.pantopus.android.data.network.NetworkMonitor
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import timber.log.Timber
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import javax.inject.Inject
import javax.inject.Singleton

/** Refused at a home, and about its whole day: this person is no longer one of those who work the route. */
internal const val NOT_ON_ROUTE_TEAM = "NOT_ON_ROUTE_TEAM"

// The phone's own words on a report that waits or was turned down.
private const val UNREADABLE = "One of the photos can't be read on this phone any more. Take it out and add another."
private const val WAY_IN_FIRST = "You skipped this home. Say that there is a way in first."
private val GONE = setOf(403, 404)
private const val NOT_TAKEN = "No report is taken for this home any more."
private const val NOT_YET = "Something else has to happen at this home first. Your report goes by itself once it can."

private fun CrewDayHomeDto.stopFor(
    account: String,
    businessId: String,
    reason: String,
    title: String,
    note: String,
    until: String?,
): CrewDayKeptStop =
    CrewDayKeptStop(
        account,
        id,
        businessId,
        label,
        reason,
        title,
        note.trim(),
        System.currentTimeMillis(),
        manager = managerPhone,
        until = until,
    )

/** A home's own page doesn't name the kind of work, and no page the number of its stop: the day and the list did. */
private fun CrewDayMornings.withWhatWasKnown(home: CrewDayMorningHome): CrewDayMorningHome {
    val before = kept.value.firstOrNull { it.homeId == home.homeId } ?: return home
    return home.copy(service = home.service ?: before.service, more = before.more, n = before.n)
}

private fun CrewDayMornings.lookAfterKept(context: Context) {
    val times = kept.value.flatMap { it.ends() }.toSet()
    if (times.isEmpty()) return
    CrewDayReportWorker.lookAfter(context)
    CrewDayReportWorker.lookAfterAt(context, times)
}

private suspend fun CrewDayMornings.keepCurrent(
    actor: String,
    homes: List<CrewDayMorningHome>,
    stops: CrewDayStops,
    replaced: (CrewDayMorningHome) -> Boolean,
    current: () -> Boolean,
) {
    if (!current()) return
    stops.theirsAgain(homes.flatMap { listOf(it.homeId, it.businessId) }.toSet(), current)
    keep(actor, homes.filterNot { stops.isLost(it.homeId, it.businessId) }, current, replaced)
}

/** The end of that home's day, as its page or the kept home says it; null: nobody said. Also for work that has begun. */
private fun CrewDayMornings.endOf(home: CrewDayHomeDto): String? =
    home.onDay?.until
        ?: home.reportByAt
        ?: midnightAfter(home.serviceDate, home.day?.timezone)
        ?: kept.value.firstOrNull { it.homeId == home.id }?.onDay?.until

/** Under the reports disk lock. A failed write must never count as a saved pause. */
private suspend fun CrewDayReportStore.saveNow(
    homeId: String,
    all: MutableStateFlow<Map<String, CrewDayReport>>,
    saved: MutableMap<String, CrewDayReport>,
    halts: CrewDayStops,
    account: () -> String?,
): Boolean {
    // Every write is trimmed: a page left open must not put back what went at midnight.
    val now = Instant.now()
    all.update { reports ->
        val here = reports[homeId] ?: return@update reports
        val kept = here.asOf(now)
        reports + (homeId to if (halts.isLost(homeId, here.businessId)) kept.offRoute() else kept)
    }
    val report = all.value[homeId]
    return if (report != null && report.accountId != account()) {
        // Begun as its person was signing out: it goes, unwritten.
        all.update { it - homeId }
        false
    } else if (report == null || saved[homeId] == report) {
        true
    } else {
        withContext(Dispatchers.IO) { runCatching { save(report) } }
            .onSuccess { saved[homeId] = report }
            .onFailure { Timber.w(it, "Couldn't keep a Crew Day report on this phone") }
            .isSuccess
    }
}

private fun CrewDayReport.pausedBy(stop: CrewDayKeptStop?): CrewDayReport =
    if (stop?.accountId == accountId && stage == CrewDayReport.WAITING) copy(stage = CrewDayReport.WRITING, problem = null) else this

/** Under the same home's delivery lock. Preserve the work, including any uncertain earlier attempt. */
private suspend fun MutableStateFlow<Map<String, CrewDayReport>>.keepDraft(
    stop: CrewDayKeptStop,
    keep: suspend (String) -> Boolean,
): Boolean {
    val id = stop.homeId
    update { reports ->
        val report = reports[id] ?: return@update reports
        reports + (id to report.pausedBy(stop))
    }
    return keep(id)
}

/** Neither acknowledging a refusal nor taking a stop back is permission to send a report. */
private suspend fun CrewDayStops.dismiss(
    stop: CrewDayKeptStop,
    reports: MutableStateFlow<Map<String, CrewDayReport>>,
    keep: suspend (String) -> Boolean,
    current: () -> Boolean,
): Boolean {
    if (!current()) return false
    val saved = reports.keepDraft(stop, keep)
    draftSaved(stop.homeId, saved)
    if (!saved || stop.homeId in saving.value) return false
    return remove(stop.homeId) { current() && reports.value[it.homeId]?.stage != CrewDayReport.WAITING }
}

/** The phone keeps that home as one of a day that is still going on; [opened]: and its worker opened it. */
private fun List<CrewDayMorningHome>.stillOn(
    homeId: String,
    opened: Boolean = false,
): Boolean {
    val now = Instant.now()
    return any { it.homeId == homeId && (it.opened || !opened) && !it.isLate(now) }
}

/**
 * Sends only while [holds], asked here and again by the client at every attempt, since it may renew the sign-in or send
 * again by itself. Null: held back, and nothing can have left. Once an attempt may have gone out, its answer counts.
 */
private suspend fun <T> whileItHolds(
    holds: () -> Boolean,
    send: suspend (AuthenticatedDispatchGuard) -> NetworkResult<T>,
): NetworkResult<T>? {
    if (!holds()) return null
    var held = false
    val guard =
        AuthenticatedDispatchGuard {
            held = !holds()
            check(!held)
        }
    val answer = send(guard)
    // A 401 to the only attempt there was is a clear no.
    val refused = guard.attempts == 1 && (answer as? NetworkResult.Failure)?.error == NetworkError.Unauthorized
    return answer.takeUnless { held && (guard.attempts == 0 || refused) }
}

/**
 * A report that arrived. The server takes a home's report once: [another], someone else on the route had reported this
 * home already; [earlier], this phone's own first try had arrived, and what was changed after it hasn't.
 */
data class CrewDaySentReport(
    val home: CrewDayHomeDto,
    val another: Boolean = false,
    val earlier: Boolean = false,
)

/** Keep named photos and their explanation on the same guarded request as the report. */
private suspend fun CrewDayCrewRepository.sendReport(
    report: CrewDayReport,
    paths: List<String>,
    holds: () -> Boolean,
): NetworkResult<CrewDayHomeDto>? {
    val note = report.proofNote.trim().takeIf { it.isNotEmpty() && report.unshown != null }
    return whileItHolds(holds) { guard ->
        reportDone(report.homeId, paths, report.summary, report.capturedAt, guard, report.proof(), note)
    }
}

private fun CrewDayReport.received(
    home: CrewDayHomeDto,
    paths: List<String>,
): CrewDaySentReport {
    val stored = home.photos.map { it.path }
    val same = stored.toSet() == paths.toSet() && isWhat(home.summary)
    val mine = stored.isEmpty() || stored.any { it in posted + paths }
    return CrewDaySentReport(home, another = !mine, earlier = mine && stored.isNotEmpty() && !same)
}

/**
 * Taken before a read whose answer is to be kept on the phone: whose it was, since which sign-in, and after how many losses of
 * access. An answer that comes late says nothing about somebody else, and one asked before a loss is old as a whole.
 */
data class CrewDayReadTicket(
    val account: String?,
    val session: Int,
    val losses: Int,
)

/** Not this person's any more: from what they had begun there goes what wasn't theirs. */
private fun MutableStateFlow<Map<String, CrewDayReport>>.strip(theirs: (CrewDayReport) -> Boolean) {
    update { reports -> reports.mapValues { if (theirs(it.value)) it.value.offRoute() else it.value } }
}

private fun MutableStateFlow<Map<String, CrewDayReport>>.linkDays(
    businessId: String,
    days: Map<String, String>,
    asked: CrewDayReadTicket,
    current: () -> Boolean,
) = update { reports ->
    if (!current()) return@update reports
    reports.mapValues { (id, draft) ->
        val day = days[id]
        val matches = draft.accountId == asked.account && draft.businessId == businessId
        if (matches && !day.isNullOrBlank() && draft.dayId != day) draft.copy(dayId = day) else draft
    }
}

private fun MutableStateFlow<Map<String, CrewDayReport>>.move(
    homeId: String,
    stage: String,
    actor: String?,
) = update { reports ->
    val now = reports[homeId]?.takeIf { !it.closed && it.accountId == actor } ?: return@update reports
    reports + (homeId to now.copy(stage = stage, problem = null))
}

/** Closing a screen must not cancel the write that keeps its draft private after a restart. */
private suspend fun CrewDayReports.onDenial(
    error: NetworkError,
    asked: CrewDayReadTicket = beforeReading(),
    close: suspend () -> Unit,
) {
    if (error.code !in GONE) return
    withContext(NonCancellable) {
        load()
        val now = beforeReading()
        if (now.account != null && asked.account == now.account && asked.session == now.session) close()
    }
}

/**
 * Only a fresh authorized read, of the home and crew in [read], can reopen a revoked draft. The user must review and send it.
 * With nothing begun there it still ends the loss, or a new report could never open.
 */
private suspend fun MutableStateFlow<Map<String, CrewDayReport>>.reopen(
    draft: CrewDayReport?,
    read: Set<String>,
    stops: CrewDayStops,
    current: () -> Boolean,
): Boolean {
    if (draft != null && (!draft.closed || draft.businessId !in read)) return false
    stops.theirsAgain(read, current)
    if (draft == null) return false
    val writing = draft.copy(stage = CrewDayReport.WRITING, closed = false, problem = null)
    update { reports ->
        if (reports[draft.homeId] !== draft || !current()) return@update reports
        reports + (draft.homeId to writing)
    }
    return value[draft.homeId] === writing
}

private fun CrewDayReport.writableBy(actor: String?): Boolean = !closed && stage == CrewDayReport.WRITING && accountId == actor

private fun Map<String, CrewDayReport>.beginDraft(
    home: CrewDayHomeDto,
    actor: String,
    businessId: String,
    dayId: String?,
    work: List<String>,
    byCodes: Boolean,
    until: String?,
): Map<String, CrewDayReport> {
    val kept = get(home.id)?.takeIf { it.accountId == actor }
    if (kept != null) {
        if (kept.businessId != businessId) return this
        // Learn named photos only while writing. A route link by itself never changes the stage.
        val learns = kept.stage == CrewDayReport.WRITING && home.proofNeeded.isNotEmpty()
        val proof = if (learns) home.proofNeeded else kept.proofNeeded
        return this + (home.id to kept.copy(dayId = kept.dayId ?: dayId, proofNeeded = proof))
    }
    val report =
        CrewDayReport(
            accountId = actor,
            homeId = home.id,
            businessId = businessId,
            label = home.label,
            dayId = dayId,
            details = home.details,
            agreed = work.filter(String::isNotBlank).distinct(),
            begunAt = System.currentTimeMillis(),
            until = until,
            byCodes = byCodes,
            proofNeeded = home.proofNeeded,
        )
    return this + (home.id to report)
}

private suspend fun CrewDayReportStore.readPhoto(
    photoId: String,
    draft: () -> CrewDayReport?,
): ByteArray? {
    val report = draft() ?: return null
    return withContext(Dispatchers.IO) { photo(report, photoId) }?.takeIf { draft()?.accountId == report.accountId }
}

private val CrewDayReport.queued: Boolean get() = !closed && stage == CrewDayReport.WAITING

private fun CrewDayReport.offRoute(): CrewDayReport =
    stripped().copy(stage = if (stage == CrewDayReport.WAITING) CrewDayReport.WRITING else stage, closed = true)

/** An open child belongs to the route it last read. A fresh entry can ask again after a loss. */
class CrewDayRouteAccess internal constructor() {
    private val businesses = ConcurrentHashMap<String, String>()
    private val days = ConcurrentHashMap<String, String>()
    private val lostAt = MutableStateFlow<Map<String, Int>>(emptyMap())
    val changes = lostAt.asStateFlow()

    fun remember(
        day: String?,
        home: String,
        business: String,
    ) {
        if (business.isNotBlank() && home.isNotBlank()) businesses[home] = business
        if (!day.isNullOrBlank() && home.isNotBlank()) days[home] = day
    }

    internal fun homes(day: String): Set<String> = days.filterValues { it == day }.keys

    /** A legacy draft with no known route could belong to this day. Keep known other routes available offline. */
    internal fun refusedHomes(
        dayId: String,
        businessId: String,
        drafts: Map<String, CrewDayReport>,
        kept: List<CrewDayMorningHome>,
    ): Set<String> {
        val mornings = kept.associate { it.homeId to it.dayId }
        val affected = homes(dayId).toMutableSet()
        affected.addAll(mornings.filterValues { it == dayId }.keys)
        drafts.forEach { (id, draft) ->
            val day = draft.dayId ?: days[id] ?: mornings[id]
            if (day == dayId || (day.isNullOrBlank() && draft.businessId == businessId)) affected.add(id)
        }
        return affected
    }

    /**
     * The day and crew that a refusal at [home] closes: off the route is the server's word about the whole day, and a visit
     * never changes its day. Null: it is about this home only, or this phone doesn't know its day.
     */
    internal fun dayLost(
        home: String,
        error: NetworkError,
        draft: CrewDayReport?,
        mornings: List<CrewDayMorningHome>,
    ): Pair<String, String>? {
        if (error.crewDayCode != NOT_ON_ROUTE_TEAM) return null
        val kept = mornings.firstOrNull { it.homeId == home }
        val day = (draft?.dayId ?: days[home] ?: kept?.dayId)?.takeIf(String::isNotBlank) ?: return null
        return day to (draft?.businessId ?: businesses[home] ?: kept?.businessId).orEmpty()
    }

    internal fun crewHomes(crew: String?): Set<String> = businesses.filterValues { it == crew }.keys

    fun current(
        then: CrewDayReadTicket,
        now: CrewDayReadTicket,
        business: String,
        home: String,
        day: String? = days[home],
    ): Boolean =
        now.account != null && then.account == now.account && then.session == now.session && latest(business, home, day) <= then.losses

    internal fun revoke(
        keys: Set<String>,
        generation: Int,
    ) {
        lostAt.update { previous -> previous + keys.associateWith { maxOf(generation, previous[it] ?: 0) } }
    }

    fun latest(
        business: String,
        home: String,
        day: String? = days[home],
    ): Int {
        val lost = lostAt.value
        return maxOf(lost[business] ?: 0, lost[home] ?: 0, day?.let { lost[it] } ?: 0)
    }

    internal fun clear() {
        businesses.clear()
        days.clear()
        lostAt.value = emptyMap()
    }
}

/**
 * Reports of finished work from the phone of whoever did it. Everything is kept on the phone first, so a street without
 * signal loses nothing; a finished report is sent when there is a connection, also after the app was closed
 * ([CrewDayReportWorker]). It counts as sent only once the server says so, and the server takes a home's report once: the
 * same one sent again after a lost answer changes nothing. The household's time to look starts there, never here.
 */
@Singleton
@Suppress("TooManyFunctions")
class CrewDayReports
    @Inject
    constructor(
        @ApplicationContext private val context: Context,
        private val store: CrewDayReportStore,
        private val halts: CrewDayStops,
        private val ahead: CrewDayMornings,
        private val repository: CrewDayCrewRepository,
        private val payNotes: CrewDayPayNotes,
        private val auth: AuthRepository,
        network: NetworkMonitor,
    ) {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        /** Every delivery runs here, whoever asked for it (a page, the connection, the background job), so sign-out can end them all. */
        private val deliveriesJob = SupervisorJob()
        private val deliveryScope = CoroutineScope(deliveriesJob + Dispatchers.IO)

        /** Counted up at every sign-out and at every loss of access, for [CrewDayReadTicket]. */
        private val sessions = AtomicInteger()
        private val losses = AtomicInteger()
        val routeAccess = CrewDayRouteAccess()

        /** The session whose sign-out has begun: nothing more is read, written or sent for it. */
        @Volatile private var leaving: AuthRepository.State? = null

        /** The disk, one at a time. */
        private val disk = Mutex()

        /** One delivery per home at a time: the app and its background job may both want to. */
        private val deliveries = ConcurrentHashMap<String, Mutex>()
        private var loadedFor: String? = null

        /** What the disk has, so the same words aren't written twice. */
        private val saved = ConcurrentHashMap<String, CrewDayReport>()

        private val all = MutableStateFlow<Map<String, CrewDayReport>>(emptyMap())

        /** The signed-in person's own, by home. */
        val reports: Flow<Map<String, CrewDayReport>> =
            combine(all, auth.state) { reports, _ -> reports.filterValues { it.accountId == account() } }

        /** Stops of the signed-in person that the server hasn't confirmed, by home. */
        val stops: Flow<Map<String, CrewDayKeptStop>> =
            combine(halts.kept, auth.state) { stops, _ -> stops.filterValues { it.accountId == account() } }

        /** What became of stops that arrived, by home. */
        val heardStops: StateFlow<Map<String, String>> = halts.heard
        val stopSaving = halts.saving

        fun readStop(homeId: String) = halts.forget(homeId)

        /** Homes of coming days where the signed-in person is on the route, for when they can't be read. */
        val mornings: Flow<List<CrewDayMorningHome>> =
            combine(ahead.kept, auth.state, all) { homes, _, drafts ->
                homes.takeIf { account() != null }.orEmpty().filterNot { drafts[it.homeId]?.closed == true }
            }

        fun beforeReading() = CrewDayReadTicket(account(), sessions.get(), losses.get())

        /** Still the asker's: the same person, and no sign-out in between. */
        private fun isAskers(asked: CrewDayReadTicket): Boolean =
            asked.account != null && asked.account == account() && asked.session == sessions.get()

        /** Nothing was lost since it was asked either: else nothing of the answer is restored or written. */
        private fun stillStands(asked: CrewDayReadTicket): Boolean = isAskers(asked) && asked.losses == losses.get()

        /** A current route can identify an older report even when there is no morning to keep. It cannot reopen it. */
        suspend fun rememberDays(
            businessId: String,
            days: Map<String, String>,
            asked: CrewDayReadTicket,
        ) {
            load()
            if (!stillStands(asked)) return
            days.forEach { (id, day) -> routeAccess.remember(day, id, businessId) }
            all.linkDays(businessId, days, asked) { stillStands(asked) }
            writeChanged()
        }

        /** A day was just read: its homes as they are now take the place of what was kept for it. */
        suspend fun keepDay(
            dayId: String,
            homes: List<CrewDayMorningHome>,
            asked: CrewDayReadTicket,
        ) {
            load()
            keepMornings(homes.map(ahead::withWhatWasKnown), asked) { it.dayId == dayId }
        }

        /** A home was just read. One whose work stopped, or that isn't on this person's route any more, goes. */
        suspend fun keepHome(
            homeId: String,
            home: CrewDayMorningHome?,
            asked: CrewDayReadTicket,
            businessId: String,
            dayId: String?,
        ) {
            if (home != null && (home.homeId != homeId || home.businessId != businessId)) return
            if (dayId.isNullOrBlank()) return
            rememberDays(businessId, mapOf(homeId to dayId), asked)
            keepMornings(listOfNotNull(home?.let(ahead::withWhatWasKnown)), asked) { it.homeId == homeId }
            val draft = all.value[homeId]?.takeIf { it.accountId == asked.account }
            if (all.reopen(draft, setOf(homeId, businessId), halts) { stillStands(asked) }) keep(homeId)
        }

        /** This person's own stops at that crew were read: they take the place of every kept home the list speaks for. */
        suspend fun keepStops(
            businessId: String,
            list: CrewDayMyStopsDto,
            asked: CrewDayReadTicket,
        ) {
            val days = list.stops.associate { it.id to it.dayId }
            rememberDays(businessId, days, asked)
            val me = account() ?: return
            if (!stillStands(asked)) return
            val named = days.keys
            halts.theirsAgain(named + businessId) { stillStands(asked) }
            val before = ahead.kept.value.filter { it.businessId == businessId }.map { it.homeId }
            var taken = false
            // Asked again under the disk's lock: a loss may have come while this waited for it.
            ahead.change(me, { stillStands(asked) }) { kept ->
                taken = true
                kept.after(list, businessId, Instant.now()).filterNot { halts.isLost(it.homeId, it.businessId) }
            }
            if (!taken) return
            // Kept until now, or with a stop still to send, and neither named by the list nor beyond it: not this person's any more.
            val stopped = halts.kept.value.values.filter { it.businessId == businessId }.map { it.homeId }
            val after = ahead.kept.value.map { it.homeId }.toSet()
            val gone = (before.filterNot { it in after } + stopped).toSet() - named
            if (gone.isNotEmpty()) lost(gone)
            ahead.lookAfterKept(context)
        }

        /** Asks for them anew. No answer changes nothing; off the team, all of that crew's goes. What was written is kept elsewhere. */
        suspend fun askStops(businessId: String) {
            load()
            val asked = beforeReading()
            when (val answer = repository.myStops(businessId)) {
                is NetworkResult.Success -> answer.data?.let { keepStops(businessId, it, asked) }
                is NetworkResult.Failure ->
                    if (answer.error.crewDayCode == NOT_ON_TEAM && isAskers(asked)) {
                        val me = account() ?: return
                        lost(crew = businessId)
                        ahead.change(me, { isAskers(asked) }) { kept -> kept.filterNot { it.businessId == businessId } }
                    }
            }
        }

        /** Not this person's any more. At once what wasn't theirs goes from what they had begun, and the number from a stop. */
        private suspend fun lost(
            homes: Set<String> = emptySet(),
            crew: String? = null,
            day: String? = null,
        ) {
            routeAccess.revoke(homes + listOfNotNull(crew, day), losses.incrementAndGet())
            _sent.update { it - homes - routeAccess.crewHomes(crew) }
            all.strip { it.homeId in homes || it.businessId == crew }
            halts.withoutNumber(homes + listOfNotNull(crew))
            writeChanged()
        }

        /** A legacy report without a known route could belong to this day. Keep it closed until its own home authorizes it. */
        suspend fun dayRefused(
            dayId: String,
            businessId: String,
            error: NetworkError,
            asked: CrewDayReadTicket = beforeReading(),
        ) = onDenial(error, asked) {
            val homes = routeAccess.refusedHomes(dayId, businessId, all.value, ahead.kept.value)
            lost(homes, day = dayId)
            forgetMornings { it.dayId == dayId || it.homeId in homes }
        }

        suspend fun homeRefused(
            homeId: String,
            error: NetworkError,
        ) = onDenial(error) { notTheirs(homeId, error) }

        /** The server has a stop or a report from here: without signal nothing more is offered there until it is read again. */
        private suspend fun forgetMorning(homeId: String) = forgetMornings { it.homeId == homeId }

        /** A removal holds however old the question was. */
        private suspend fun forgetMornings(which: (CrewDayMorningHome) -> Boolean) {
            val me = account() ?: return
            ahead.keep(me, emptyList(), { account() == me }, which)
        }

        private suspend fun keepMornings(
            homes: List<CrewDayMorningHome>,
            asked: CrewDayReadTicket,
            replaced: (CrewDayMorningHome) -> Boolean,
        ) {
            val me = account() ?: return
            ahead.keepCurrent(me, homes, halts, replaced) { stillStands(asked) }
            ahead.lookAfterKept(context)
        }

        private val _sending = MutableStateFlow<Set<String>>(emptySet())
        val sending: StateFlow<Set<String>> = _sending.asStateFlow()

        private val _sent = MutableStateFlow<Map<String, CrewDaySentReport>>(emptyMap())

        /** Homes whose report arrived since the app was opened, as the server has them. */
        val sent: StateFlow<Map<String, CrewDaySentReport>> = _sent.asStateFlow()

        init {
            scope.launch {
                // Whoever signs in: what others left goes at once, with or without a connection.
                combine(network.isOnline, auth.state) { online, _ -> Triple(account(), online, sessionOver()) }
                    .distinctUntilChanged()
                    .collect { (me, online, over) ->
                        when {
                            // However it ended, the homes of a route go. What the person wrote has its own rule ([sessionEnded]).
                            over -> ahead.leave()
                            me == null -> Unit
                            online -> resume()
                            else -> load()
                        }
                    }
            }
        }

        private fun account(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.takeIf { it !== leaving }?.user?.id

        /** Nobody is signed in, and that is certain: not only that the app hasn't looked yet. */
        private fun sessionOver(): Boolean {
            val now = auth.state.value
            return now != AuthRepository.State.Unknown && now !is AuthRepository.State.SignedIn
        }

        /** Reads what this phone kept for the signed-in person, once. */
        suspend fun load() {
            val me = account() ?: return
            disk.withLock {
                if (loadedFor == me || account() != me) return
                val kept = withContext(Dispatchers.IO) { store.load(me) }.associateBy { it.homeId }
                val now = Instant.now()
                saved.clear()
                saved.putAll(kept)
                _sent.value = emptyMap()
                halts.load(me)
                all.value = kept.mapValues { (id, report) -> report.asOf(now).pausedBy(halts.kept.value[id]) }
                ahead.load(me)
                loadedFor = me
            }
            writeChanged()
            halts.dayEnded(Instant.now())
        }

        /** What goes with the end of a day from a begun report and an unsent stop, also while its page is open. */
        suspend fun dayEnded() {
            val now = Instant.now()
            all.update { reports -> reports.mapValues { it.value.asOf(now) } }
            writeChanged()
            halts.dayEnded(now)
        }

        private suspend fun writeChanged() = all.value.filter { saved[it.key] != it.value }.keys.forEach { keep(it) }

        /** Sends whatever still waits, and asks which of the kept stops are still this person's. */
        suspend fun resume() {
            load()
            ahead.kept.value.map { it.businessId }.filter(String::isNotBlank).distinct().forEach { crew -> scope.launch { askStops(crew) } }
            halts.kept.value.values.filter { it.problem == null && it.accountId == account() }.forEach {
                CrewDayReportWorker.scheduleStop(context, it.homeId, fresh = false)
                scope.launch { deliver(it.homeId) }
            }
            all.value.values.filter { it.queued && it.accountId == account() }.forEach {
                CrewDayReportWorker.schedule(context, it.homeId)
                scope.launch { deliver(it.homeId) }
            }
        }

        /** Work stops here: kept on the phone first, then sent, before anything else about this home. */
        suspend fun stopWork(
            home: CrewDayHomeDto,
            businessId: String,
            reason: String,
            title: String,
            note: String,
        ) = halts.pressing(home.id) {
            val asked = beforeReading()
            val me = asked.account ?: return@pressing
            // Leaving the sheet cannot cancel the two local saves halfway through.
            withContext(NonCancellable) {
                load()
                if (!isAskers(asked) || mine(home.id) != null) return@withContext
                hold(home.stopFor(me, businessId, reason, title, note, ahead.endOf(home)))
                turn(home.id).withLock { mine(home.id)?.let { pause(it) } }
                if (!isAskers(asked)) return@withContext
                CrewDayReportWorker.lookAfter(context)
                mine(home.id)?.let { CrewDayReportWorker.lookAfterAt(context, setOf(it.end())) }
                sendStop(home.id)
            }
        }

        private suspend fun pause(stop: CrewDayKeptStop) {
            halts.draftSaved(stop.homeId, all.keepDraft(stop, ::keep))
        }

        /** Retry only the failed local writes. A Stop the server accepted is never sent again by this button. */
        fun retrySaving(stop: CrewDayKeptStop) {
            val asked = beforeReading()
            val id = stop.homeId
            scope.launch {
                turn(id).withLock {
                    if (!isAskers(asked) || mine(id) != stop) return@withLock
                    pause(stop)
                    halts.retrySaving(stop) { isAskers(asked) && mine(id) == stop }
                }
            }
        }

        /** More words for a stop that hasn't arrived. */
        fun addToStop(
            homeId: String,
            note: String,
        ) {
            scope.launch {
                // Waits for a try under way: what already arrived can't be changed here any more.
                turn(homeId).withLock {
                    if (homeId in stopSaving.value) return@launch
                    mine(homeId)?.let { hold(it.copy(note = note.trim())) }
                }
                sendStop(homeId)
            }
        }

        fun trySendingStop(homeId: String) = sendStop(homeId)

        /** Acknowledgment and take-back both leave any earlier report in writing. */
        fun dismissStop(stop: CrewDayKeptStop) {
            val asked = beforeReading()
            val id = stop.homeId
            scope.launch {
                val removed = turn(id).withLock { halts.dismiss(stop, all, ::keep) { isAskers(asked) && mine(id) == stop } }
                if (removed) CrewDayReportWorker.cancelStop(context, id)
            }
        }

        /** Somebody was hurt and the server isn't known to have heard: worth a word before a chosen sign-out deletes it. */
        suspend fun holdsUnsentHurt(): Boolean {
            load()
            return halts.kept.value.values.any { it.isHurt && it.accountId == account() }
        }

        private suspend fun hold(stop: CrewDayKeptStop) = halts.keep(stop) { account() == stop.accountId }

        private fun mine(homeId: String): CrewDayKeptStop? = halts.kept.value[homeId]?.takeIf { it.accountId == account() }

        private fun sendStop(homeId: String) {
            CrewDayReportWorker.scheduleStop(context, homeId, fresh = true)
            scope.launch { deliver(homeId) }
        }

        /** Opens a report for [home], or leaves the one already begun as it is. [agreed]: what the crew does there. */
        suspend fun begin(
            home: CrewDayHomeDto,
            businessId: String,
            agreed: List<String>,
            /** [agreed] is in the app's own words for Pantopus's keys. */
            byCodes: Boolean = false,
            dayId: String? = home.day?.id,
        ) {
            val asked = beforeReading()
            load()
            val me = asked.account ?: return
            if (!stillStands(asked) || halts.isLost(home.id, businessId)) return
            val day = dayId?.takeIf(String::isNotBlank)
            routeAccess.remember(all.value[home.id]?.dayId ?: day, home.id, businessId)
            _sent.update { it - home.id }
            val until = ahead.endOf(home)
            all.update { reports ->
                if (!stillStands(asked)) return@update reports
                reports.beginDraft(home, me, businessId, day, agreed, byCodes, until)
            }
            keep(home.id)
            CrewDayReportWorker.lookAfter(context)
            all.value[home.id]?.let { CrewDayReportWorker.lookAfterAt(context, setOf(it.end())) }
        }

        /** Changes a report that is being written; it is on the screen at once and on the disk right after. */
        fun edit(
            homeId: String,
            change: (CrewDayReport) -> CrewDayReport,
        ) {
            all.update { reports ->
                val now = reports[homeId]?.takeIf { it.writableBy(account()) } ?: return@update reports
                reports + (homeId to change(now))
            }
            scope.launch { keep(homeId) }
        }

        /** False: the phone couldn't keep it. */
        suspend fun addPhoto(
            homeId: String,
            jpeg: ByteArray,
            key: String? = null,
        ): Boolean {
            val photo = CrewDayReportPhoto(UUID.randomUUID().toString(), System.currentTimeMillis(), key = key)
            val written =
                disk.withLock {
                    // Asked for under the lock: after a sign-out there is no report any more, and nothing to write.
                    val report = all.value[homeId]?.takeIf { it.writableBy(account()) } ?: return false
                    withContext(Dispatchers.IO) { runCatching { store.savePhoto(report, photo.id, jpeg) } }.isSuccess
                }
            if (written) edit(homeId) { it.copy(photos = it.photos + photo) }
            return written
        }

        suspend fun photo(
            homeId: String,
            photoId: String,
        ): ByteArray? = store.readPhoto(photoId) { all.value[homeId]?.takeIf { !it.closed && it.accountId == account() } }

        /** A fresh tap on the current draft. Null if a stop or another change interrupted review. */
        suspend fun send(reviewed: CrewDayReport): Boolean? {
            val id = reviewed.homeId
            val asked = beforeReading()
            if (reviewed.stage == CrewDayReport.WAITING || mine(id) != null || halts.isPressed(id)) return null
            return turn(id).withLock {
                if (reviewed.closed || halts.isLost(id, reviewed.businessId)) return@withLock null
                val same = stillStands(asked) && reviewed.accountId == account() && all.value[id] === reviewed
                if (!same || mine(id) != null || halts.isPressed(id)) return@withLock null
                all.move(id, CrewDayReport.WAITING, asked.account)
                if (!keep(id)) {
                    all.move(id, CrewDayReport.WRITING, asked.account)
                    return@withLock false
                }
                if (!waiting(id)) return@withLock null
                CrewDayReportWorker.schedule(context, id)
                scope.launch { deliver(id) }
                true
            }
        }

        /** Back to writing, unless it is on its way right now. */
        fun change(homeId: String): Job =
            scope.launch {
                // Waits for a delivery under way: what it sent can't be changed any more.
                turn(homeId).withLock { all.move(homeId, CrewDayReport.WRITING, account()) }
                keep(homeId)
            }

        /** Deletes it from this phone. */
        suspend fun discard(homeId: String) {
            CrewDayReportWorker.cancel(context, homeId)
            turn(homeId).withLock { if (all.value[homeId]?.closed == false) drop(homeId) }
        }

        /** Nothing was written after all. */
        fun tidy(homeId: String) {
            scope.launch { if (all.value[homeId]?.let { it.isEmpty && it.stage == CrewDayReport.WRITING } == true) discard(homeId) }
        }

        /**
         * Sign-out: nothing of this person's stays on the phone, and nothing is written or sent after this returns. The
         * background jobs are cancelled, a delivery under way is stopped and waited for, and only then the files go. A
         * request the server already has can't be called back; its answer changes nothing here.
         */
        suspend fun clearAccount() = leave(files = true)

        /**
         * The server ended the session, the person didn't: everything stops as above, but a finished report that waits for
         * signal stays, encrypted, for the same person. Whoever else signs in next has it deleted.
         */
        suspend fun sessionEnded() = leave(files = false)

        private suspend fun leave(files: Boolean) {
            leaving = auth.state.value
            sessions.incrementAndGet()
            if (files) payNotes.leave()
            CrewDayReportWorker.cancelAll(context)
            deliveriesJob.children.toList().forEach { it.cancelAndJoin() }
            disk.withLock {
                all.value = emptyMap()
                _sent.value = emptyMap()
                saved.clear()
                loadedFor = null
                routeAccess.clear()
                if (files) withContext(Dispatchers.IO) { store.clear() }
                halts.leave(files)
                // Read again after the next sign-in: it is no work of anybody's.
                ahead.leave()
            }
        }

        /**
         * Once a day while this phone has a report, also with the app closed since: what is too old goes, what another person
         * left goes, and what still waits is tried. False: there is nothing left to look after.
         */
        suspend fun lookAfter(): Boolean {
            withContext(Dispatchers.IO) { store.sweep() }
            val stops = withContext(Dispatchers.IO) { halts.sweep() }
            resume()
            dayEnded()
            // A session that ended while none of this was running: the job finds it.
            if (sessionOver()) ahead.leave()
            val homes = ahead.sweep(account())
            return stops || homes || withContext(Dispatchers.IO) { store.hasAny() }
        }

        enum class Delivery { DONE, LATER }

        /** Sends one report if it still waits: the photos that aren't up yet, then the report itself. */
        suspend fun deliver(homeId: String): Delivery {
            val delivery = deliveryScope.async { deliverNow(homeId) }
            return try {
                delivery.await()
            } catch (stopped: CancellationException) {
                // Ended by a sign-out: nothing is left to send. Its own caller being cancelled goes on as such.
                currentCoroutineContext().ensureActive()
                Timber.d(stopped, "A Crew Day report's delivery was stopped")
                Delivery.DONE
            }
        }

        private suspend fun deliverNow(homeId: String): Delivery {
            load()
            return turn(homeId).withLock {
                // Save the draft before even an urgent Stop reply. A delivery that saw a Stop never sends a report.
                val stop = mine(homeId)
                if (stop != null) {
                    pause(stop)
                    if (stopSaving.value[homeId]?.arrived == true) return@withLock Delivery.DONE
                    if (sent(stop) || mine(homeId)?.problem != null) return@withLock Delivery.DONE
                    return@withLock Delivery.LATER
                }
                if (halts.isPressed(homeId)) return@withLock Delivery.LATER
                val report = all.value[homeId]?.takeIf { it.queued && it.accountId == account() }
                if (report == null) {
                    Delivery.DONE
                } else {
                    _sending.update { it + homeId }
                    try {
                        deliver(report)
                    } finally {
                        _sending.update { it - homeId }
                    }
                }
            }
        }

        private suspend fun sent(stop: CrewDayKeptStop): Boolean {
            if (stop.problem != null) return false
            _sending.update { it + stop.homeId }
            return try {
                // Heard, or refused for good: either way the server has spoken about this home since it was kept.
                halts.send(stop, ::notTheirs).also { if (it || mine(stop.homeId)?.problem != null) forgetMorning(stop.homeId) }
            } finally {
                _sending.update { it - stop.homeId }
            }
        }

        /** Sends the photos that aren't up yet; null once all are, and the report itself can go. */
        private suspend fun photosUp(
            report: CrewDayReport,
            /** Whether it may still go; asked again after every wait. */
            holds: () -> Boolean,
        ): Delivery? {
            for (photo in report.photos.filter { it.path == null }) {
                if (!holds()) return Delivery.LATER
                photoUp(report.homeId, photo.id, holds)?.let { return it }
            }
            return Delivery.LATER.takeIf { !holds() }
        }

        /** Null once that photo is up. */
        private suspend fun photoUp(
            homeId: String,
            photoId: String,
            holds: () -> Boolean,
        ): Delivery? {
            val jpeg = photo(homeId, photoId)
            // Reading it took its time, also where it turned out unreadable.
            if (!holds()) return Delivery.LATER
            if (jpeg == null) return refuse(homeId, UNREADABLE)
            val up = whileItHolds(holds) { repository.uploadWorkPhoto(homeId, jpeg, guard = it) } ?: return Delivery.LATER
            return when (up) {
                is NetworkResult.Success -> {
                    arrived(homeId, photoId, up.data)
                    null
                }
                is NetworkResult.Failure -> failed(homeId, up.error)
            }
        }

        /**
         * Nothing leaves the phone before the server has said that this home is still this person's, its photos neither: also on its
         * day, since they may have been moved since the phone last heard. Null: it is theirs. An answer overtaken by a loss or another
         * sign-in counts for nothing, and the next try asks anew.
         */
        private suspend fun stillTheirs(
            report: CrewDayReport,
            asked: CrewDayReadTicket,
        ): Delivery? {
            val answer = repository.myStop(report.homeId)
            if (!stillStands(asked)) return Delivery.LATER
            return when (answer) {
                is NetworkResult.Success -> answered(report, answer.data)
                is NetworkResult.Failure ->
                    when {
                        answer.error.code == NOT_THERE -> byItsPage(report, asked)
                        answer.error.crewDayCode == NOT_ON_ROUTE_TEAM -> failed(report.homeId, answer.error)
                        else -> Delivery.LATER
                    }
            }
        }

        private suspend fun byItsPage(
            report: CrewDayReport,
            asked: CrewDayReadTicket,
        ): Delivery? {
            val home = repository.home(report.homeId)
            // Its no counts no more than the first answer would.
            if (!stillStands(asked)) return Delivery.LATER
            return when (home) {
                is NetworkResult.Success -> Delivery.LATER.takeUnless { home.data.id == report.homeId }
                is NetworkResult.Failure -> failed(report.homeId, home.error)
            }
        }

        /** What the server said to a report that is still here. A word this app doesn't know: it waits. */
        private suspend fun answered(
            report: CrewDayReport,
            answer: CrewDayMyStopAnswerDto,
        ): Delivery? =
            when (answer.report.takeIf { answer.id == report.homeId && (answer.mine || it == "no") }) {
                "now", "late" -> null
                "access" -> refuse(report.homeId, WAY_IN_FIRST)
                "no" -> {
                    notTheirs(report.homeId)
                    refuse(report.homeId, NOT_TAKEN, closed = !answer.mine)
                }
                // Tried from here on its own day: sending it again is safe, and the answer says which report the household sees.
                "done" -> if (report.tried && ahead.kept.value.stillOn(report.homeId, opened = true)) null else arrivedBefore(report)
                "wait" -> {
                    mark(report.homeId) { it.copy(problem = NOT_YET) }
                    Delivery.LATER
                }
                else -> Delivery.LATER
            }

        private fun waiting(id: String): Boolean = all.value[id]?.queued == true

        /** The server has a report of this home already. Where this one had gone out before, its answer got lost. */
        private suspend fun arrivedBefore(report: CrewDayReport): Delivery {
            val here = all.value[report.homeId]?.takeIf { waiting(it.homeId) } ?: return Delivery.DONE
            val home = CrewDayHomeDto(id = here.homeId, label = here.label, details = here.details)
            _sent.update { it + (here.homeId to CrewDaySentReport(home, another = !here.tried && here.posted.isEmpty())) }
            drop(here.homeId)
            forgetMorning(here.homeId)
            return Delivery.DONE
        }

        private suspend fun deliver(report: CrewDayReport): Delivery {
            val asked = beforeReading()
            // Before the question: a day that ends while the server is asked has it asked anew.
            val running = ahead.kept.value.stillOn(report.homeId)
            stillTheirs(report, asked)?.let { return it }
            // The server's yes holds while the report still waits here, no stop is waiting for this home (it goes first), its day
            // is as it was and nothing was lost.
            val holds = {
                all.value[report.homeId]?.let { it.queued && it.accountId == asked.account } == true &&
                    mine(report.homeId) == null && !halts.isPressed(report.homeId) &&
                    running == ahead.kept.value.stillOn(report.homeId) && stillStands(asked)
            }
            return photosUp(report, holds) ?: reportUp(report.homeId, holds)
        }

        /** The report itself, once its photos are up. */
        private suspend fun reportUp(
            homeId: String,
            holds: () -> Boolean,
        ): Delivery {
            val now = all.value[homeId] ?: return Delivery.DONE
            val paths = now.photos.mapNotNull { it.path }
            mark(now.homeId) { it.copy(posted = (it.posted + paths).distinct(), tried = true) }
            val done = repository.sendReport(now, paths, holds)
            // Held back before anything could leave: nothing is noted as tried. A send that may have left keeps its note.
            if (done == null) {
                mark(now.homeId) { it.copy(posted = now.posted, tried = now.tried) }
                return Delivery.LATER
            }
            if (!waiting(now.homeId)) return Delivery.DONE
            return when (done) {
                is NetworkResult.Success -> {
                    _sent.update { it + (now.homeId to now.received(done.data, paths)) }
                    drop(now.homeId)
                    forgetMorning(now.homeId)
                    Delivery.DONE
                }
                is NetworkResult.Failure -> {
                    // A plain no: this try didn't arrive. Without an answer it may have.
                    if (done.error.code in REFUSALS) mark(now.homeId) { it.copy(posted = now.posted, tried = now.tried) }
                    failed(now.homeId, done.error)
                }
            }
        }

        private suspend fun arrived(
            homeId: String,
            photoId: String,
            path: String,
        ) = mark(homeId) { now -> now.copy(photos = now.photos.map { if (it.id == photoId) it.copy(path = path) else it }) }

        private suspend fun mark(
            homeId: String,
            change: (CrewDayReport) -> CrewDayReport,
        ) {
            all.update { reports -> reports[homeId]?.let { reports + (homeId to change(it)) } ?: reports }
            keep(homeId)
        }

        /** No answer, a session that ran out or a server in trouble: it goes on waiting. A real refusal is said, and not repeated. */
        private suspend fun failed(
            homeId: String,
            error: NetworkError,
        ): Delivery {
            val code = error.code
            val waits = code == null || code in WAIT || code >= SERVER_FAULT
            // Not this person's any more, or the visit moved or was canceled: what was written stays, the kept home goes.
            if (code in GONE || error.crewDayCode == NOT_ON_ROUTE) notTheirs(homeId, error)
            return if (waits) Delivery.LATER else refuse(homeId, error.crewDayMessage, closed = code in GONE, code = error.crewDayCode)
        }

        private suspend fun notTheirs(
            homeId: String,
            error: NetworkError = NetworkError.Forbidden,
        ) {
            routeAccess.dayLost(homeId, error, all.value[homeId], ahead.kept.value)?.let { return dayRefused(it.first, it.second, error) }
            // The loss first: a late answer that is waiting for the disk then writes nothing after the removal.
            lost(setOf(homeId))
            forgetMorning(homeId)
        }

        private suspend fun refuse(
            homeId: String,
            why: String,
            closed: Boolean = false,
            code: String? = null,
        ): Delivery {
            mark(homeId) { it.copy(stage = CrewDayReport.REFUSED, problem = why, refusedFor = code, closed = it.closed || closed) }
            return Delivery.DONE
        }

        private suspend fun drop(homeId: String) =
            disk.withLock {
                val report = all.value[homeId]
                all.update { it - homeId }
                saved.remove(homeId)
                report?.let { withContext(Dispatchers.IO) { store.remove(it) } }
            }

        /** Writes the report as it is now, if the disk has it differently. */
        private suspend fun keep(homeId: String): Boolean =
            disk.withLock {
                store.saveNow(homeId, all, saved, halts, ::account)
            }

        private fun turn(homeId: String) = deliveries.getOrPut(homeId) { Mutex() }

        internal companion object {
            const val SERVER_FAULT = 500
            private val REFUSALS = 400 until SERVER_FAULT

            /** Signed out for now, timed out, asked too often. */
            val WAIT = setOf(401, 408, 429)
            private const val NOT_THERE = 404
            private const val NOT_ON_ROUTE = "NOT_ON_ROUTE"
            private const val NOT_ON_TEAM = "NOT_ON_TEAM"
        }
    }
