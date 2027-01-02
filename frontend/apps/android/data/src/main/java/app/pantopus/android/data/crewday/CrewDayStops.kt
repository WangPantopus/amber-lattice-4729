package app.pantopus.android.data.crewday

import android.content.Context
import app.pantopus.android.data.api.models.crewday.CrewDayPhoneDto
import app.pantopus.android.data.api.models.crewday.CrewDayStopBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.storage.ChatFileCipher
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import timber.log.Timber
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/** The same no a page would get, in the same words, for a stop that was taken from somebody off the route. */
private val OFF_ROUTE =
    NetworkError.Forbidden(
        """{"code":"$NOT_ON_ROUTE_TEAM","error":"Only the people working this route can open its homes. Ask an owner to add you."}""",
    )

/** Work somebody stopped that the server hasn't confirmed: nobody is known to have been told. No street is kept. */
@JsonClass(generateAdapter = true)
data class CrewDayKeptStop(
    val accountId: String,
    val homeId: String,
    val businessId: String,
    /** The crew's own name for the home ("Home A"). */
    val label: String,
    val reason: String,
    /** The reason in the words that were tapped. */
    val title: String,
    val note: String = "",
    val pressedAt: Long = 0,
    /** Why the server refused it, in its words; it isn't sent again without the person. */
    val problem: String? = null,
    /** The crew's manager, kept with the stop: it is needed most where there is no signal to ask for it. */
    val manager: CrewDayPhoneDto? = null,
    /** When its day ends, by the server; null where that wasn't said. */
    val until: String? = null,
) {
    val isHurt: Boolean get() = reason == HURT

    fun end(): Instant = dayEnd(until, pressedAt)

    /** The same stop, also where the manager's number went while it was on its way. */
    fun isSame(sent: CrewDayKeptStop): Boolean = copy(manager = null) == sent.copy(manager = null)

    /** Once its day is over the manager's number goes. What the worker wrote, and why, stay until it is sent. */
    fun asOf(now: Instant): CrewDayKeptStop = if (manager == null || now.isBefore(end())) this else copy(manager = null)

    companion object {
        const val HURT = "hurt"
    }
}

/** Unsent stops, encrypted under noBackupFilesDir, one file per home in a folder per account; another account's is deleted, never read. */
@Singleton
class CrewDayStopStore
    @Inject
    constructor(
        @ApplicationContext context: Context,
        private val cipher: ChatFileCipher,
        moshi: Moshi,
    ) {
        private val root = File(context.noBackupFilesDir, "crew-day-stops")
        private val adapter = moshi.adapter(CrewDayKeptStop::class.java)

        fun load(account: String): List<CrewDayKeptStop> {
            val mine = folder(account)
            root.listFiles().orEmpty().filter { it != mine }.forEach { it.deleteRecursively() }
            sweep()
            return mine.listFiles().orEmpty().filter { it.name.endsWith(SEALED) }.mapNotNull { file ->
                runCatching { adapter.fromJson(cipher.decrypt(file.readBytes(), scope(file)).toString(Charsets.UTF_8)) }
                    .onFailure { Timber.w("A kept Crew Day stop could not be opened") }
                    .getOrNull()
                    ?.takeIf { it.accountId == account && file(it) == file }
            }
        }

        /** Throws when the phone can't keep it. */
        fun save(stop: CrewDayKeptStop) {
            val file = file(stop)
            val folder = checkNotNull(file.parentFile)
            check(folder.isDirectory || folder.mkdirs()) { "no folder for the stop" }
            val temporary = File.createTempFile("write-", ".tmp", folder)
            try {
                FileOutputStream(temporary).use { output ->
                    output.write(cipher.encrypt(adapter.toJson(stop).toByteArray(), scope(file)))
                    output.fd.sync()
                }
                Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } finally {
                temporary.delete()
            }
        }

        fun remove(stop: CrewDayKeptStop): Boolean = file(stop).let { !it.exists() || it.delete() }

        fun clear() {
            root.deleteRecursively()
        }

        fun hasAny(): Boolean = root.walkTopDown().any { it.isFile }

        /** As long as a report is kept, whoever's it is. */
        fun sweep(now: Long = System.currentTimeMillis()) {
            root.walkTopDown().filter { it.isFile && now - it.lastModified() > TimeUnit.DAYS.toMillis(CrewDayReportStore.KEPT_DAYS) }
                .toList().forEach { it.delete() }
        }

        private fun scope(file: File) = "crew-day-stop/${file.relativeTo(root).path}"

        private fun file(stop: CrewDayKeptStop) = File(folder(stop.accountId), UUID.fromString(stop.homeId).toString() + SEALED)

        private fun folder(account: String) =
            File(root, MessageDigest.getInstance("SHA-256").digest(account.toByteArray()).joinToString("") { "%02x".format(it) })

        private companion object {
            const val SEALED = ".enc"
        }
    }

/** A live warning, separate from the existing encrypted record. Never infer a saved draft from a Stop reply. */
data class CrewDayStopSaving(
    val stopFailed: Boolean = false,
    val draftFailed: Boolean = false,
    val arrived: Boolean = false,
)

private fun MutableStateFlow<Map<String, CrewDayStopSaving>>.saving(
    id: String,
    change: (CrewDayStopSaving) -> CrewDayStopSaving,
) = update { issues ->
    val next = change(issues[id] ?: CrewDayStopSaving())
    if (next == CrewDayStopSaving()) issues - id else issues + (id to next)
}

/**
 * The stops this phone still has to send. [CrewDayReports] owns when: it sends a home's stop before anything else about
 * that home, and lets go of them at a sign-out by the same rules as the reports.
 */
@Singleton
class CrewDayStops
    @Inject
    constructor(
        private val store: CrewDayStopStore,
        private val repository: CrewDayCrewRepository,
    ) {
        /** The disk, one at a time. */
        private val disk = Mutex()
        private val issues = MutableStateFlow<Map<String, CrewDayStopSaving>>(emptyMap())
        val saving = issues.asStateFlow()

        internal fun draftSaved(
            id: String,
            saved: Boolean,
        ) = issues.saving(id) { it.copy(draftFailed = !saved) }

        private val _kept = MutableStateFlow<Map<String, CrewDayKeptStop>>(emptyMap())

        /** By home. */
        val kept: StateFlow<Map<String, CrewDayKeptStop>> = _kept.asStateFlow()

        /** Homes and crews that stopped being this person's while the app ran. A stop written for one of them holds no number. */
        private val lost = ConcurrentHashMap.newKeySet<String>()

        private val _heard = MutableStateFlow<Map<String, String>>(emptyMap())

        /** Homes whose stop arrived since the app was opened: what became of it, in the server's words. */
        val heard: StateFlow<Map<String, String>> = _heard.asStateFlow()

        internal fun forget(homeId: String) = _heard.update { it - homeId }

        internal suspend fun load(account: String) =
            disk.withLock { _kept.value = withContext(Dispatchers.IO) { store.load(account) }.associateBy { it.homeId } }

        private val pressed: MutableSet<String> = ConcurrentHashMap.newKeySet()

        /** "Stop" was just tapped there and isn't written down yet. */
        fun isPressed(homeId: String): Boolean = homeId in pressed

        /** From the tap until the stop is kept, its home counts as stopped: writing it down may have to wait. */
        internal suspend fun pressing(
            homeId: String,
            keeping: suspend () -> Unit,
        ) {
            if (!pressed.add(homeId)) return
            try {
                keeping()
            } finally {
                pressed -= homeId
            }
        }

        /**
         * On the screen at once and tried in any case, also when the phone can't write it down. [allowed] is asked under the
         * lock: after a sign-out has begun nothing is written any more.
         */
        internal suspend fun keep(
            stop: CrewDayKeptStop,
            allowed: () -> Boolean = { true },
        ) = disk.withLock {
            if (allowed()) write(stop)
        }

        internal suspend fun dayEnded(now: Instant) =
            disk.withLock {
                _kept.value.values.filter { it.asOf(now) != it }.forEach { write(it) }
            }

        fun isLost(
            homeId: String,
            businessId: String,
        ): Boolean = homeId in lost || businessId in lost

        /** The number goes at once from the stops of [ids], homes or crews, and no write brings it back. All else stays. */
        internal suspend fun withoutNumber(ids: Set<String>) =
            disk.withLock {
                lost += ids
                _kept.value.values.filter { it.manager != null && isLost(it.homeId, it.businessId) }.forEach { write(it) }
            }

        /** A read asked since the loss says that they are this person's. [allowed] is asked under the lock: another loss may have come. */
        internal suspend fun theirsAgain(
            ids: Set<String>,
            allowed: () -> Boolean,
        ) = disk.withLock { if (allowed()) lost -= ids }

        /** Refused for good: said on its card, without the number. Only of the stop that was sent, and as it stands now. */
        private suspend fun refused(
            sent: CrewDayKeptStop,
            why: String,
        ) = disk.withLock {
            val now = _kept.value[sent.homeId]?.takeIf { it.pressedAt == sent.pressedAt } ?: return@withLock
            write(now.copy(problem = why, manager = null))
        }

        /** Under [disk]. Also a try that began before midnight, or before a loss, writes only what may still be kept. */
        private suspend fun write(stop: CrewDayKeptStop) {
            val kept = stop.asOf(Instant.now()).let { if (isLost(it.homeId, it.businessId)) it.copy(manager = null) else it }
            _kept.update { it + (kept.homeId to kept) }
            val result = withContext(Dispatchers.IO) { runCatching { store.save(kept) } }
            result.onFailure { Timber.w(it, "Couldn't keep a Crew Day stop on this phone") }
            issues.saving(kept.homeId) { it.copy(stopFailed = result.isFailure) }
        }

        internal suspend fun retrySaving(
            stop: CrewDayKeptStop,
            current: () -> Boolean,
        ) {
            val issue = issues.value[stop.homeId]
            if (issue?.arrived == true) {
                if (!issue.draftFailed) remove(stop.homeId) { current() && it == stop }
            } else {
                keep(stop, current)
            }
        }

        internal suspend fun remove(
            homeId: String,
            allowed: (CrewDayKeptStop) -> Boolean = { true },
        ): Boolean =
            disk.withLock {
                val stop = _kept.value[homeId]?.takeIf(allowed) ?: return@withLock false
                val gone = withContext(Dispatchers.IO) { runCatching { store.remove(stop) }.getOrDefault(false) }
                if (!gone) {
                    issues.saving(homeId) { it.copy(stopFailed = true) }
                    return@withLock false
                }
                _kept.update { it - homeId }
                issues.update { it - homeId }
                true
            }

        /** Sign-out: nothing stays on the screen; with [files] nothing on the disk either. */
        internal suspend fun leave(files: Boolean) =
            disk.withLock {
                _kept.value = emptyMap()
                _heard.value = emptyMap()
                issues.value = emptyMap()
                lost.clear()
                if (files) withContext(Dispatchers.IO) { store.clear() }
            }

        internal fun sweep(): Boolean {
            store.sweep()
            return store.hasAny()
        }

        /** True once the server has it. No answer: it stays and is tried again. A refusal is final: it is said until the person has read it. */
        internal suspend fun send(
            stop: CrewDayKeptStop,
            offRoute: suspend (String, NetworkError) -> Unit,
        ): Boolean {
            val body = CrewDayStopBody(stop.reason, stop.note.trim().ifEmpty { null }, Instant.ofEpochMilli(stop.pressedAt).toString())
            return when (val sent = repository.stopWork(stop.homeId, body)) {
                is NetworkResult.Success -> {
                    val id = stop.homeId
                    if (_kept.value[id]?.let { it.accountId == stop.accountId && it.pressedAt == stop.pressedAt } == true) {
                        if (issues.value[id]?.draftFailed == true || !remove(id) { it.isSame(stop) }) {
                            issues.saving(id) { it.copy(arrived = true) }
                        }
                        sent.data.stopSent?.text?.takeIf(String::isNotBlank)?.let { text -> _heard.update { it + (id to text) } }
                        // Taken all the same, and without the home: whoever sent it is off the route.
                        if (sent.data.stopSent != null && sent.data.home == null) offRoute(id, OFF_ROUTE)
                    }
                    true
                }
                is NetworkResult.Failure -> {
                    val code = sent.error.code
                    if (code != null && code !in CrewDayReports.WAIT && code < CrewDayReports.SERVER_FAULT) {
                        refused(stop, sent.error.crewDayMessage)
                        if (sent.error.takesAway) offRoute(stop.homeId, sent.error)
                    }
                    false
                }
            }
        }
    }
