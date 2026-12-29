package app.pantopus.android.data.crewday

import android.content.Context
import app.pantopus.android.data.storage.ChatFileCipher
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import timber.log.Timber
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.time.Instant
import java.util.UUID
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/** A photo of finished work on this phone: when it was added, and once it is up, the [path] the report names it by. */
@JsonClass(generateAdapter = true)
data class CrewDayReportPhoto(
    val id: String,
    val takenAt: Long,
    val path: String? = null,
)

/**
 * One home's report of finished work, as it is on this phone. [label] is the crew's own name for the home ("Home A"): the
 * street is never kept, since the phone has to forget it when the server closes it.
 */
@JsonClass(generateAdapter = true)
data class CrewDayReport(
    val accountId: String,
    val homeId: String,
    val businessId: String,
    val label: String,
    val details: String? = null,
    /** What was agreed, line by line, and which of it is ticked as done. */
    val agreed: List<String> = emptyList(),
    val ticked: List<String> = emptyList(),
    val note: String = "",
    val photos: List<CrewDayReportPhoto> = emptyList(),
    val stage: String = WRITING,
    /** Why the server refused it, in its own words. */
    val problem: String? = null,
    /** The person isn't on this route any more, or the home is gone: sending again won't help by itself. */
    val closed: Boolean = false,
    val begunAt: Long = 0,
    /** Photos a report went out with whose answer never came: it may have arrived, and the first one stands. */
    val posted: List<String> = emptyList(),
) {
    val isEmpty: Boolean get() = photos.isEmpty() && ticked.isEmpty() && note.isBlank()

    /** What the household reads: what was done, then the note. */
    val summary: String
        get() =
            listOf(
                done(),
                note.trim(),
            ).filter(String::isNotEmpty).joinToString(" ").ifEmpty { "The agreed work is done." }.take(LONGEST)

    /** When the last photo was taken, on this phone's clock. */
    val capturedAt: String? get() = photos.maxOfOrNull { it.takenAt }?.let { Instant.ofEpochMilli(it).toString() }

    /** How long the note may be beside what was ticked. */
    val noteRoom: Int get() = LONGEST - done().let { if (it.isEmpty()) 0 else it.length + 1 }

    /** Long terms of a private quote aren't said twice: the household has them on the same page. */
    private fun done(): String =
        ticked
            .joinToString(" ") { it.trim().trimEnd('.') + "." }
            .takeIf { it.length in 1..LONGEST_DONE }
            ?.let { "Done: $it" }
            .orEmpty()

    companion object {
        const val WRITING = "writing"

        /** Finished here, and not known to have arrived. */
        const val WAITING = "waiting"
        const val REFUSED = "refused"

        /** The server's limit for a summary. */
        private const val LONGEST = 500
        private const val LONGEST_DONE = 280
    }
}

/**
 * Reports of finished work that haven't arrived yet, encrypted under noBackupFilesDir, one folder per home. What is
 * written is on the disk before it is called saved. A folder belongs to one account: another one's is deleted, never read.
 */
@Singleton
class CrewDayReportStore
    @Inject
    constructor(
        @ApplicationContext context: Context,
        private val cipher: ChatFileCipher,
        moshi: Moshi,
    ) {
        private val root = File(context.noBackupFilesDir, "crew-day-reports")
        private val adapter = moshi.adapter(CrewDayReport::class.java)

        fun load(account: String): List<CrewDayReport> {
            val mine = folder(account)
            root.listFiles().orEmpty().filter { it != mine }.forEach { it.deleteRecursively() }
            sweep()
            return mine.listFiles().orEmpty().mapNotNull { home ->
                runCatching {
                    val file = File(home, REPORT)
                    adapter
                        .fromJson(cipher.decrypt(file.readBytes(), scope(file)).toString(Charsets.UTF_8))
                        ?.takeIf { it.accountId == account && it.homeId == home.name }
                }.onFailure { Timber.w("A saved Crew Day report could not be opened") }.getOrNull()
            }
        }

        /** Deletes what nobody changed for [KEPT_DAYS], whoever's it is and whether or not it can still be opened. */
        fun sweep(now: Long = System.currentTimeMillis()) {
            root.listFiles().orEmpty().flatMap { it.listFiles().orEmpty().toList() }.forEach { home ->
                val changed = home.walkTopDown().filter { it.isFile }.maxOfOrNull { it.lastModified() } ?: 0
                if (now - changed > TimeUnit.DAYS.toMillis(KEPT_DAYS)) home.deleteRecursively()
            }
        }

        /** Throws when the phone can't keep it. */
        fun save(report: CrewDayReport) {
            write(File(home(report), REPORT), adapter.toJson(report).toByteArray())
            val kept = report.photos.map { name(it.id) }.toSet() + REPORT
            home(report).listFiles().orEmpty().filter { it.name !in kept && it.name.startsWith(PHOTO) && old(it) }.forEach { it.delete() }
        }

        fun savePhoto(
            report: CrewDayReport,
            id: String,
            jpeg: ByteArray,
        ) = write(File(home(report), name(id)), jpeg)

        fun photo(
            report: CrewDayReport,
            id: String,
        ): ByteArray? =
            runCatching {
                val file = File(home(report), name(id))
                cipher.decrypt(file.readBytes(), scope(file))
            }.getOrNull()

        fun remove(report: CrewDayReport) {
            home(report).deleteRecursively()
        }

        fun clear() {
            root.deleteRecursively()
        }

        fun hasAny(): Boolean = root.walkTopDown().any { it.isFile }

        /** A photo is written before the report that names it: one only just written isn't a leftover. */
        private fun old(file: File) = System.currentTimeMillis() - file.lastModified() > LEFTOVER_MS

        private fun write(
            file: File,
            bytes: ByteArray,
        ) {
            val folder = checkNotNull(file.parentFile)
            check(folder.isDirectory || folder.mkdirs()) { "no folder for the report" }
            val temporary = File.createTempFile("write-", ".tmp", folder)
            try {
                FileOutputStream(temporary).use { output ->
                    output.write(cipher.encrypt(bytes, scope(file)))
                    output.fd.sync()
                }
                Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } finally {
                temporary.delete()
            }
        }

        private fun scope(file: File) = "crew-day-report/${file.relativeTo(root).path}"

        private fun name(photo: String) = "$PHOTO${UUID.fromString(photo)}.enc"

        private fun home(report: CrewDayReport) = File(folder(report.accountId), UUID.fromString(report.homeId).toString())

        private fun folder(account: String) =
            File(root, MessageDigest.getInstance("SHA-256").digest(account.toByteArray()).joinToString("") { "%02x".format(it) })

        companion object {
            /** As long as the iPhone keeps one. */
            const val KEPT_DAYS = 30L
            private const val REPORT = "report.enc"
            private const val PHOTO = "photo-"
            private const val LEFTOVER_MS = 60_000L
        }
    }
