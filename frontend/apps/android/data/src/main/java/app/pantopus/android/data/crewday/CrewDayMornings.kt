package app.pantopus.android.data.crewday

import android.content.Context
import app.pantopus.android.data.api.models.crewday.CrewDayHomeDto
import app.pantopus.android.data.api.models.crewday.CrewDayOnDayDto
import app.pantopus.android.data.api.models.crewday.CrewDayPhoneDto
import app.pantopus.android.data.api.models.crewday.CrewDayProofKeyDto
import app.pantopus.android.data.storage.ChatFileCipher
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import timber.log.Timber
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.time.Duration
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton

/**
 * A home of a day that is coming, kept so that work can be stopped or reported there without signal. It says no more than the
 * crew's own name for the home: no address, no access note.
 */
@JsonClass(generateAdapter = true)
data class CrewDayMorningHome(
    val homeId: String,
    val businessId: String,
    val dayId: String,
    val label: String,
    val details: String? = null,
    /** What the crew does there, line by line. */
    val agreed: List<String> = emptyList(),
    /** The work had begun when this was read. */
    val started: Boolean = false,
    val onDay: CrewDayOnDayDto = CrewDayOnDayDto(),
    val manager: CrewDayPhoneDto? = null,
    /** It was skipped when this was read: on its day the server first wants to hear that there is a way in. */
    val skipped: Boolean = false,
    /** The kind of work, by Pantopus's own key (`gutter_cleaning`): the app has the words for it. */
    val service: String? = null,
    /** What was agreed beyond that, by key: `add_ons`, `extra_work`. */
    val more: List<String> = emptyList(),
    /** Its place on the route when the list of stops was read: only a name. */
    val n: Int? = null,
    /** Its worker opened it or its day with a signal. Else the phone knows it from the list of stops alone. */
    val opened: Boolean = true,
    /** The server's own time by which nothing of it is on the phone; null from a server that names none. */
    val goneAt: String? = null,
    /** The photos a report of it needs one of each. */
    val proofNeeded: List<CrewDayProofKeyDto> = emptyList(),
) {
    fun isOpen(now: Instant): Boolean = !now.isBefore(instant(onDay.from) ?: Instant.MAX) && !isGone(now)

    /** Its day is over. Work finished then can still be reported: the server takes it as a late report. */
    fun isLate(now: Instant): Boolean = !now.isBefore(instant(onDay.until) ?: Instant.MIN)

    /** A day after its own: somebody who came home without signal has had the time to write it down. */
    fun isOver(now: Instant): Boolean = !now.isBefore(end() ?: Instant.MIN)

    /** Nothing of it may be on the phone any more. The day after is only for a home that was opened. */
    fun isGone(now: Instant): Boolean = isOver(now) || (!opened && isLate(now))

    fun beginsBefore(time: Instant): Boolean = (instant(onDay.from) ?: Instant.MIN).isBefore(time)

    /** Its report is refused until somebody says that there is a way in. After midnight it goes as a late one all the same. */
    fun needsWayIn(now: Instant): Boolean = skipped && !isLate(now)

    /**
     * After its day only the stop itself stays, for a late report: "Home A", the server's times and the kind of work. Nothing anybody
     * typed, no phone number, and nothing that says how far the work had come: the worker says what was done.
     */
    fun asOf(now: Instant): CrewDayMorningHome =
        if (isLate(now)) {
            CrewDayMorningHome(
                homeId = homeId,
                businessId = businessId,
                dayId = dayId,
                label = label,
                onDay = onDay.copy(stop = emptyList()),
                service = service,
                more = more,
                opened = opened,
                goneAt = goneAt,
                proofNeeded = proofNeeded,
            )
        } else {
            this
        }

    /** When something of it goes: at the end of its day, and a day after that. */
    fun ends(): List<Instant> = listOfNotNull(instant(onDay.until), end())

    /** As much of the home as a stop or a report begins with. */
    fun home() = CrewDayHomeDto(id = homeId, label = label, details = details, managerPhone = manager, proofNeeded = proofNeeded)

    private fun end(): Instant? = goneAt?.let(::instant) ?: instant(onDay.until)?.plus(LATE)

    private fun instant(at: String): Instant? = runCatching { Instant.parse(at) }.getOrNull()

    private companion object {
        val LATE: Duration = Duration.ofDays(1)
    }
}

/** One person's, in one file. */
@JsonClass(generateAdapter = true)
data class CrewDayMorningFile(
    val accountId: String,
    val homes: List<CrewDayMorningHome>,
)

/** Encrypted under noBackupFilesDir, one file per account; another account's is deleted, never read. */
@Singleton
class CrewDayMorningStore
    @Inject
    constructor(
        @ApplicationContext context: Context,
        private val cipher: ChatFileCipher,
        moshi: Moshi,
    ) {
        private val root = File(context.noBackupFilesDir, "crew-day-mornings")
        private val adapter = moshi.adapter(CrewDayMorningFile::class.java)

        fun load(account: String): List<CrewDayMorningHome> {
            val mine = file(account)
            root.listFiles().orEmpty().filter { it != mine }.forEach { it.delete() }
            if (!mine.isFile) return emptyList()
            return runCatching { adapter.fromJson(cipher.decrypt(mine.readBytes(), scope(mine)).toString(Charsets.UTF_8)) }
                .onFailure { Timber.w("Kept Crew Day homes could not be opened") }
                .getOrNull()
                ?.takeIf { it.accountId == account }
                ?.homes
                .orEmpty()
        }

        /** Throws when the phone can't keep it. */
        fun save(
            account: String,
            homes: List<CrewDayMorningHome>,
        ) {
            val file = file(account)
            if (homes.isEmpty()) {
                file.delete()
                return
            }
            check(root.isDirectory || root.mkdirs()) { "no folder for the homes" }
            val temporary = File.createTempFile("write-", ".tmp", root)
            try {
                FileOutputStream(temporary).use { output ->
                    output.write(cipher.encrypt(adapter.toJson(CrewDayMorningFile(account, homes)).toByteArray(), scope(file)))
                    output.fd.sync()
                }
                Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } finally {
                temporary.delete()
            }
        }

        fun clear() {
            root.deleteRecursively()
        }

        private fun scope(file: File) = "crew-day-mornings/${file.name}"

        private fun file(account: String) =
            File(root, MessageDigest.getInstance("SHA-256").digest(account.toByteArray()).joinToString("") { "%02x".format(it) } + ".enc")
    }

/** The homes of coming days, as they were last read. [CrewDayReports] owns when, and lets go of them at every sign-out. */
@Singleton
class CrewDayMornings
    @Inject
    constructor(
        private val store: CrewDayMorningStore,
    ) {
        /** The disk, one at a time. */
        private val disk = Mutex()
        private val _kept = MutableStateFlow<List<CrewDayMorningHome>>(emptyList())
        val kept: StateFlow<List<CrewDayMorningHome>> = _kept.asStateFlow()

        internal suspend fun load(account: String) = disk.withLock { put(account, withContext(Dispatchers.IO) { store.load(account) }) }

        /** [homes] take the place of all that [replaced] names. [allowed] is asked under the lock, as for a stop. */
        internal suspend fun keep(
            account: String,
            homes: List<CrewDayMorningHome>,
            allowed: () -> Boolean,
            replaced: (CrewDayMorningHome) -> Boolean,
        ) = disk.withLock {
            val ids = homes.map { it.homeId }.toSet()
            if (allowed()) put(account, _kept.value.filterNot { it.homeId in ids || replaced(it) } + homes)
        }

        /** The same for a rule that needs to see what is kept. */
        internal suspend fun change(
            account: String,
            allowed: () -> Boolean,
            rule: (List<CrewDayMorningHome>) -> List<CrewDayMorningHome>,
        ) = disk.withLock { if (allowed()) put(account, rule(_kept.value)) }

        /** What is over goes. True: something is left. */
        internal suspend fun sweep(account: String?): Boolean =
            disk.withLock {
                if (account != null) put(account, _kept.value)
                _kept.value.isNotEmpty()
            }

        internal suspend fun leave() =
            disk.withLock {
                _kept.value = emptyList()
                withContext(Dispatchers.IO) { store.clear() }
            }

        private suspend fun put(
            account: String,
            homes: List<CrewDayMorningHome>,
        ) {
            val now = Instant.now()
            val coming = homes.filterNot { it.isGone(now) }.map { it.asOf(now) }
            val same = coming == _kept.value && coming.size == homes.size
            _kept.value = coming
            if (same) return
            withContext(Dispatchers.IO) { runCatching { store.save(account, coming) } }
                .onFailure { Timber.w(it, "Couldn't keep the homes of a coming Crew Day on this phone") }
        }
    }
