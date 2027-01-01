package app.pantopus.android.data.crewday

import android.content.Context
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyStopAnswerDto
import app.pantopus.android.data.api.models.crewday.CrewDayMyStopsDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.network.NetworkMonitor
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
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

/**
 * A report that arrived. The server takes a home's report once: [another], someone else on the route had reported this
 * home already; [earlier], this phone's own first try had arrived, and what was changed after it hasn't.
 */
data class CrewDaySentReport(
    val home: CrewDayHomeDto,
    val another: Boolean = false,
    val earlier: Boolean = false,
)

/**
 * Taken before a read whose answer is to be kept on the phone: whose it was, since which sign-in, and after how many losses of
 * access. An answer that comes late says nothing about somebody else, and one asked before a loss is old as a whole.
 */
data class CrewDayReadTicket(
    val account: String?,
    val session: Int,
    val losses: Int,
)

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

    internal fun crewHomes(crew: String?): Set<String> = businesses.filterValues { it == crew }.keys

    fun current(
        then: CrewDayReadTicket,
        now: CrewDayReadTicket,
        business: String,
        home: String,
    ): Boolean = now.account != null && then.account == now.account && then.session == now.session && latest(business, home) <= then.losses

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

        fun readStop(homeId: String) = halts.forget(homeId)

        /** Homes of coming days where the signed-in person is on the route, for when they can't be read. */
        val mornings: Flow<List<CrewDayMorningHome>> =
            combine(ahead.kept, auth.state) { homes, _ -> homes.takeIf { account() != null }.orEmpty() }

        fun beforeReading() = CrewDayReadTicket(account(), sessions.get(), losses.get())

        /** Still the asker's: the same person, and no sign-out in between. */
        private fun isAskers(asked: CrewDayReadTicket): Boolean =
            asked.account != null && asked.account == account() && asked.session == sessions.get()

        /** Nothing was lost since it was asked either: else nothing of the answer is restored or written. */
        private fun stillStands(asked: CrewDayReadTicket): Boolean = isAskers(asked) && asked.losses == losses.get()

        /** A day was just read: its homes as they are now take the place of what was kept for it. */
        suspend fun keepDay(
            dayId: String,
            homes: List<CrewDayMorningHome>,
            asked: CrewDayReadTicket,
        ) {
            load()
            keepMornings(homes.map(::withWhatWasKnown), asked) { it.dayId == dayId }
        }

        /** A home was just read. One whose work stopped, or that isn't on this person's route any more, goes. */
        suspend fun keepHome(
            homeId: String,
            home: CrewDayMorningHome?,
            asked: CrewDayReadTicket,
        ) {
            load()
            keepMornings(listOfNotNull(home?.let(::withWhatWasKnown)), asked) { it.homeId == homeId }
        }

        /** A home's own page doesn't name the kind of work, and no page the number of its stop: the day and the list did. */
        private fun withWhatWasKnown(home: CrewDayMorningHome): CrewDayMorningHome {
            val before = ahead.kept.value.firstOrNull { it.homeId == home.homeId } ?: return home
            return home.copy(service = home.service ?: before.service, more = before.more, n = before.n)
        }

        /** This person's own stops at that crew were read: they take the place of every kept home the list speaks for. */
        suspend fun keepStops(
            businessId: String,
            list: CrewDayMyStopsDto,
            asked: CrewDayReadTicket,
        ) {
            load()
            val me = account() ?: return
            if (!stillStands(asked)) return
            val named = list.stops.map { it.id }.toSet()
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
            lookAfterKept()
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
            strip { it.homeId in homes || it.businessId == crew }
            halts.withoutNumber(homes + listOfNotNull(crew))
            writeChanged()
        }

        private fun lookAfterKept() {
            val times = ahead.kept.value.flatMap { it.ends() }.toSet()
            if (times.isEmpty()) return
            CrewDayReportWorker.lookAfter(context)
            CrewDayReportWorker.lookAfterAt(context, times)
        }

        /** The server was asked for that day and refused: taken off its route, or it is gone. Nothing of it stays. */
        suspend fun dayRefused(
            dayId: String,
            error: NetworkError,
        ) {
            if (error.code !in GONE) return
            load()
            val known = ahead.kept.value.filter { it.dayId == dayId }.map { it.homeId }
            lost(routeAccess.homes(dayId) + known, day = dayId)
            forgetMornings { it.dayId == dayId }
        }

        suspend fun homeRefused(
            homeId: String,
            error: NetworkError,
        ) {
            if (error.code !in GONE) return
            load()
            lost(setOf(homeId))
            forgetMorning(homeId)
        }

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
            load()
            val me = account() ?: return
            if (!stillStands(asked)) return
            halts.theirsAgain(homes.flatMap { listOf(it.homeId, it.businessId) }.toSet()) { stillStands(asked) }
            ahead.keep(me, homes.filterNot { halts.isLost(it.homeId, it.businessId) }, { stillStands(asked) }, replaced)
            lookAfterKept()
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
                all.value = kept.mapValues { it.value.asOf(now) }
                halts.load(me)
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

        /** Not this person's any more: from what they had begun there goes what wasn't theirs. */
        private fun strip(theirs: (CrewDayReport) -> Boolean) {
            all.update { reports -> reports.mapValues { if (theirs(it.value)) it.value.offRoute() else it.value } }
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
            all.value.values.filter { it.stage == CrewDayReport.WAITING && it.accountId == account() }.forEach {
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
        ) {
            load()
            val me = account() ?: return
            val until = endOf(home)
            hold(
                CrewDayKeptStop(
                    me,
                    home.id,
                    businessId,
                    home.label,
                    reason,
                    title,
                    note.trim(),
                    System.currentTimeMillis(),
                    manager = home.managerPhone,
                    until = until,
                ),
            )
            CrewDayReportWorker.lookAfter(context)
            mine(home.id)?.let { CrewDayReportWorker.lookAfterAt(context, setOf(it.end())) }
            sendStop(home.id)
        }

        /** The end of that home's day, as its page or the kept home says it; null: nobody said. Also for work that has begun. */
        private fun endOf(home: CrewDayHomeDto): String? =
            home.onDay?.until
                ?: home.reportByAt
                ?: midnightAfter(home.serviceDate, home.day?.timezone)
                ?: ahead.kept.value.firstOrNull { it.homeId == home.id }?.onDay?.until

        /** More words for a stop that hasn't arrived. */
        fun addToStop(
            homeId: String,
            note: String,
        ) {
            scope.launch {
                // Waits for a try under way: what already arrived can't be changed here any more.
                turn(homeId).withLock { mine(homeId)?.let { hold(it.copy(note = note.trim())) } }
                sendStop(homeId)
            }
        }

        fun trySendingStop(homeId: String) = sendStop(homeId)

        /** Not stopped after all, or a refusal that was read. A finished report of the same home that waited behind it goes on. */
        fun takeBackStop(homeId: String) {
            scope.launch {
                CrewDayReportWorker.cancelStop(context, homeId)
                turn(homeId).withLock { halts.remove(homeId) }
                resume()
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
        ) {
            load()
            val me = account() ?: return
            if (halts.isLost(home.id, businessId)) return
            routeAccess.remember(home.day?.id, home.id, businessId)
            _sent.update { it - home.id }
            val until = endOf(home)
            all.update { reports ->
                if (reports[home.id]?.accountId == me) return@update reports
                val report =
                    CrewDayReport(
                        accountId = me,
                        homeId = home.id,
                        businessId = businessId,
                        label = home.label,
                        details = home.details,
                        agreed = agreed.filter(String::isNotBlank).distinct(),
                        begunAt = System.currentTimeMillis(),
                        until = until,
                        byCodes = byCodes,
                    )
                reports + (home.id to report)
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
                val now = reports[homeId]?.takeIf { it.stage == CrewDayReport.WRITING } ?: return@update reports
                reports + (homeId to change(now))
            }
            scope.launch { keep(homeId) }
        }

        /** False: the phone couldn't keep it. */
        suspend fun addPhoto(
            homeId: String,
            jpeg: ByteArray,
        ): Boolean {
            val photo = CrewDayReportPhoto(UUID.randomUUID().toString(), System.currentTimeMillis())
            val written =
                disk.withLock {
                    // Asked for under the lock: after a sign-out there is no report any more, and nothing to write.
                    val report = all.value[homeId] ?: return false
                    if (report.stage != CrewDayReport.WRITING || report.accountId != account()) return false
                    withContext(Dispatchers.IO) { runCatching { store.savePhoto(report, photo.id, jpeg) } }.isSuccess
                }
            if (written) edit(homeId) { it.copy(photos = it.photos + photo) }
            return written
        }

        suspend fun photo(
            homeId: String,
            photoId: String,
        ): ByteArray? = all.value[homeId]?.let { report -> withContext(Dispatchers.IO) { store.photo(report, photoId) } }

        /** Finished: kept first, then sent. False: the phone couldn't keep it, and it is still being written. */
        suspend fun send(homeId: String): Boolean {
            val report = all.value[homeId] ?: return false
            if (halts.isLost(homeId, report.businessId)) return false
            move(homeId, CrewDayReport.WAITING)
            if (!keep(homeId)) {
                move(homeId, CrewDayReport.WRITING)
                return false
            }
            CrewDayReportWorker.schedule(context, homeId)
            scope.launch { deliver(homeId) }
            return true
        }

        /** Back to writing, unless it is on its way right now. */
        fun change(homeId: String) {
            scope.launch {
                // Waits for a delivery under way: what it sent can't be changed any more.
                turn(homeId).withLock { move(homeId, CrewDayReport.WRITING) }
                keep(homeId)
            }
        }

        private fun move(
            homeId: String,
            stage: String,
        ) = all.update { reports ->
            val now = reports[homeId] ?: return@update reports
            reports + (homeId to now.copy(stage = stage, problem = null, closed = false))
        }

        /** Deletes it from this phone. */
        suspend fun discard(homeId: String) {
            CrewDayReportWorker.cancel(context, homeId)
            turn(homeId).withLock { drop(homeId) }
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
                // The stop goes first. Until it is through, or taken back, nothing says that this home's work was finished.
                val stop = mine(homeId)
                if (stop != null && !sent(stop)) return@withLock if (mine(homeId)?.problem == null) Delivery.LATER else Delivery.DONE
                val report = all.value[homeId]?.takeIf { it.stage == CrewDayReport.WAITING && it.accountId == account() }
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
                halts.send(stop).also { if (it || mine(stop.homeId)?.problem != null) forgetMorning(stop.homeId) }
            } finally {
                _sending.update { it - stop.homeId }
            }
        }

        /** Sends the photos that aren't up yet; null once all are, and the report itself can go. */
        private suspend fun photosUp(report: CrewDayReport): Delivery? {
            val running = runsNow(report.homeId)
            for (photo in report.photos.filter { it.path == null }) {
                // Its day ended while the photos went up: the next try asks first.
                val jpeg = photo(report.homeId, photo.id) ?: return refuse(report.homeId, UNREADABLE)
                if (mine(report.homeId) != null || running != runsNow(report.homeId) || !waiting(report.homeId)) return Delivery.LATER
                when (val up = repository.uploadWorkPhoto(report.homeId, jpeg)) {
                    is NetworkResult.Success -> arrived(report.homeId, photo.id, up.data)
                    is NetworkResult.Failure -> return failed(report.homeId, up.error)
                }
            }
            // Stopped while the photos went up: the stop goes first.
            return Delivery.LATER.takeIf { mine(report.homeId) != null || running != runsNow(report.homeId) }
        }

        /** The phone keeps that home as one of a day that is still going on. */
        private fun runsNow(homeId: String): Boolean {
            val now = Instant.now()
            return ahead.kept.value.any { it.homeId == homeId && !it.isLate(now) }
        }

        /**
         * Nothing leaves the phone before the server has said that this home is still this person's, its photos neither: also on its
         * day, since they may have been moved since the phone last heard. Null: it is theirs.
         */
        private suspend fun stillTheirs(report: CrewDayReport): Delivery? =
            when (val asked = repository.myStop(report.homeId)) {
                is NetworkResult.Success -> answered(report, asked.data)
                // An older server doesn't know the question. Any other answer is none.
                is NetworkResult.Failure -> if (asked.error.code == NOT_THERE) byItsPage(report) else Delivery.LATER
            }

        /** Its worker opened it, and its day isn't over. */
        private fun openedToday(homeId: String): Boolean {
            val now = Instant.now()
            return ahead.kept.value.any { it.homeId == homeId && it.opened && !it.isLate(now) }
        }

        private suspend fun byItsPage(report: CrewDayReport): Delivery? =
            when (val home = repository.home(report.homeId)) {
                is NetworkResult.Success -> null
                is NetworkResult.Failure -> failed(report.homeId, home.error)
            }

        /** What the server said to a report that is still here. A word this app doesn't know: it waits. */
        private suspend fun answered(
            report: CrewDayReport,
            answer: CrewDayMyStopAnswerDto,
        ): Delivery? =
            when (answer.report) {
                "now", "late" -> null
                "access" -> refuse(report.homeId, WAY_IN_FIRST)
                "no" -> {
                    notTheirs(report.homeId)
                    refuse(report.homeId, NOT_TAKEN, closed = !answer.mine)
                }
                // Tried from here on its own day: sending it again is safe, and the answer says which report the household sees.
                "done" -> if (report.tried && openedToday(report.homeId)) null else arrivedBefore(report)
                "wait" -> {
                    mark(report.homeId) { it.copy(problem = NOT_YET) }
                    Delivery.LATER
                }
                else -> Delivery.LATER
            }

        private fun waiting(id: String): Boolean = all.value[id]?.stage == CrewDayReport.WAITING

        /** The server has a report of this home already. Where this one had gone out before, its answer got lost. */
        private suspend fun arrivedBefore(report: CrewDayReport): Delivery {
            val here = all.value[report.homeId]?.takeIf { waiting(it.homeId) } ?: return Delivery.DONE
            val home = CrewDayHomeDto(id = here.homeId, label = here.label, details = here.details)
            _sent.update { it + (here.homeId to CrewDaySentReport(home, another = !here.tried && here.posted.isEmpty())) }
            drop(here.homeId)
            forgetMorning(here.homeId)
            return Delivery.DONE
        }

        private suspend fun post(
            now: CrewDayReport,
            paths: List<String>,
        ) = if (waiting(now.homeId)) {
            repository.reportDone(now.homeId, paths, now.summary, now.capturedAt).takeIf { waiting(now.homeId) }
        } else {
            null
        }

        private suspend fun deliver(report: CrewDayReport): Delivery {
            (stillTheirs(report) ?: photosUp(report))?.let { return it }
            val now = all.value[report.homeId] ?: return Delivery.DONE
            val paths = now.photos.mapNotNull { it.path }
            mark(now.homeId) { it.copy(posted = (it.posted + paths).distinct(), tried = true) }
            val done = post(now, paths) ?: return Delivery.DONE
            return when (done) {
                is NetworkResult.Success -> {
                    val stored = done.data.photos.map { it.path }
                    val same = stored.toSet() == paths.toSet() && now.isWhat(done.data.summary)
                    val mine = stored.isEmpty() || stored.any { it in now.posted + paths }
                    val earlier = mine && stored.isNotEmpty() && !same
                    _sent.update { it + (now.homeId to CrewDaySentReport(done.data, another = !mine, earlier = earlier)) }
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
            if (code in GONE || error.crewDayCode == NOT_ON_ROUTE) notTheirs(homeId)
            return if (waits) Delivery.LATER else refuse(homeId, error.crewDayMessage, closed = code in GONE)
        }

        private suspend fun notTheirs(homeId: String) {
            // The loss first: a late answer that is waiting for the disk then writes nothing after the removal.
            lost(setOf(homeId))
            forgetMorning(homeId)
        }

        private suspend fun refuse(
            homeId: String,
            why: String,
            closed: Boolean = false,
        ): Delivery {
            mark(homeId) { it.copy(stage = CrewDayReport.REFUSED, problem = why, closed = closed) }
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
                // Every write is trimmed: a page left open must not put back what went at midnight.
                val now = Instant.now()
                all.update { reports ->
                    val here = reports[homeId] ?: return@update reports
                    val kept = here.asOf(now)
                    reports + (homeId to if (halts.isLost(homeId, here.businessId)) kept.offRoute() else kept)
                }
                val report = all.value[homeId]
                if (report != null && report.accountId != account()) {
                    // Begun as its person was signing out: it goes, unwritten.
                    all.update { it - homeId }
                    false
                } else if (report == null || saved[homeId] == report) {
                    true
                } else {
                    withContext(Dispatchers.IO) { runCatching { store.save(report) } }
                        .onSuccess { saved[homeId] = report }
                        .onFailure { Timber.w(it, "Couldn't keep a Crew Day report on this phone") }
                        .isSuccess
                }
            }

        private fun turn(homeId: String) = deliveries.getOrPut(homeId) { Mutex() }

        internal companion object {
            private const val UNREADABLE = "One of the photos can't be read on this phone any more. Take it out and add another."
            const val SERVER_FAULT = 500
            private val REFUSALS = 400 until SERVER_FAULT

            /** Signed out for now, timed out, asked too often. */
            val WAIT = setOf(401, 408, 429)
            private val GONE = setOf(403, 404)
            private const val NOT_THERE = 404
            private const val NOT_ON_ROUTE = "NOT_ON_ROUTE"
            private const val NOT_ON_TEAM = "NOT_ON_TEAM"
            private const val WAY_IN_FIRST = "You skipped this home. Say that there is a way in first."
            private const val NOT_TAKEN = "No report is taken for this home any more."
            private const val NOT_YET = "Something else has to happen at this home first. Your report goes by itself once it can."
        }
    }
