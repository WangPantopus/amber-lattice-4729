package app.pantopus.android.data.orders

import android.content.Context
import app.pantopus.android.data.api.models.orders.BusinessOrderDto
import app.pantopus.android.data.api.models.orders.DeliveryState
import app.pantopus.android.data.api.models.orders.DeliveryStepRequest
import app.pantopus.android.data.api.models.orders.OrderStatus
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.auth.AuthenticatedDispatchGuard
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.storage.ChatFileCipher
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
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
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/** The photo of an order left at the door, on this phone until the server has it. */
@JsonClass(generateAdapter = true)
data class WaitingPhoto(
    /** The request's own: the same photo sent twice is kept once. */
    val id: String,
    val accountId: String,
    val businessId: String,
    val orderId: String,
    val orderNumber: String,
    /** The order's `rev` it was taken at, or where it is since on the very same trip. */
    val seen: Int,
    /** The trip it was taken on, and who had the order then. */
    val trip: Int = 0,
    val by: String? = null,
    /** When that trip began: a slip taken back gives its number to the next one. */
    val leftAt: String? = null,
    val takenAt: Long,
    /** Where it was taken, shared by a tap for this photo. */
    val latitude: Double? = null,
    val longitude: Double? = null,
    val accuracyM: Double? = null,
    /** What they said of its seal, for one that has one. */
    val seal: String? = null,
    /** The server has the photo; that it is delivered is still to be said. */
    val sent: Boolean = false,
    /** Why the server didn't take it: the photo is gone, and another one is needed. */
    val said: String? = null,
) {
    /** Not refused: it goes by itself, and nothing else about its order is to be said meanwhile. */
    val waits: Boolean get() = said == null

    /** The server has it: neither photo nor place is needed here any more. */
    fun arrived() = copy(sent = true, latitude = null, longitude = null, accuracyM = null)

    /** Printed, in a log or a crash report, it says nothing of where a customer lives. */
    override fun toString(): String = "WaitingPhoto(hidden)"
}

/** Where a photo was taken, and how far off the phone says that may be; null where it doesn't say. */
class PhotoPlace(
    val latitude: Double,
    val longitude: Double,
    val accuracyM: Double?,
)

/** What a photo of a door is of: the order as the person saw it when they opened the camera. */
data class AtDoor(
    val orderId: String,
    val orderNumber: String,
    val rev: Int,
    val trip: Int,
    val by: String?,
    val leftAt: String?,
)

/** What the server said about one, for the queue that shows it: the order as it is now, if it is still theirs to see. */
data class HeardPhoto(
    val businessId: String,
    val order: BusinessOrderDto?,
    val words: String,
    val bad: Boolean = false,
)

/**
 * Photos of orders left at the door. A doorstep often has no signal, so a photo is written down first and sent from there, and then the
 * order is said to be delivered; until the server answers, it isn't, and the ticket says so. It lies encrypted outside every backup. Photo and
 * place go once they were sent, when they are taken back, after a day, on signing out, and when this person no longer handles the orders.
 */
@Suppress("TooManyFunctions") // one for each step of a photo's way
@Singleton
class DeliveryPhotos
    @Inject
    constructor(
        private val files: DeliveryPhotoFiles,
        private val deliveries: OrderDeliveryRepository,
        private val auth: AuthRepository,
        network: NetworkMonitor,
    ) {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        /** The files and [all], one change at a time. */
        private val disk = Mutex()
        private val all = MutableStateFlow<List<WaitingPhoto>>(emptyList())

        /** The signed-in person's own, by order. */
        val waiting: Flow<Map<String, WaitingPhoto>> =
            combine(all, auth.state) { photos, _ -> photos.filter { it.accountId == account() }.associateBy { it.orderId } }

        private val _sending = MutableStateFlow<String?>(null)

        /** The order whose photo is on its way now. */
        val sending: StateFlow<String?> = _sending.asStateFlow()

        private val _heard = MutableStateFlow<List<HeardPhoto>>(emptyList())

        /** Not told yet: a queue that opens later says it, too. */
        val heard: StateFlow<List<HeardPhoto>> = _heard.asStateFlow()

        private fun tell(heard: HeardPhoto) = _heard.update { it + heard }

        fun told(heard: HeardPhoto) = _heard.update { it - heard }

        /** Asked to send; asked while it sends, it looks once more. */
        private val asked = Channel<Unit>(Channel.CONFLATED)
        private var tries = 0
        private var again: Job? = null

        init {
            scope.launch { for (one in asked) sendAll() }
            // A connection that comes back, or their own sign-in, sends what waits; without anybody signed in nothing stays here.
            scope.launch {
                combine(network.isOnline, auth.state) { online, _ -> account() to online }.distinctUntilChanged().collect { (me, _) ->
                    if (me == null) {
                        all.value = emptyList()
                        _heard.value = emptyList()
                    }
                    // Sign-out empties the folder before it says so: what was written in between goes too. Not while nobody knows yet who is in.
                    if (auth.state.value == AuthRepository.State.SignedOut) disk.withLock { files.removeAll() }
                    sendWaiting()
                }
            }
        }

        private fun account(): String? = (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id

        fun sendWaiting() {
            asked.trySend(Unit)
        }

        /** Written down, and on its way at once. False where the phone couldn't: nothing was kept. */
        @Suppress("LongParameterList") // what a photo is
        suspend fun keep(
            businessId: String,
            order: AtDoor,
            jpeg: ByteArray,
            takenAt: Long,
            place: PhotoPlace?,
            seal: String?,
        ): Boolean {
            val me = account() ?: return false
            val photo =
                WaitingPhoto(
                    id = UUID.randomUUID().toString(),
                    accountId = me,
                    businessId = businessId,
                    orderId = order.orderId,
                    orderNumber = order.orderNumber,
                    seen = order.rev,
                    trip = order.trip,
                    by = order.by,
                    leftAt = order.leftAt,
                    takenAt = takenAt,
                    latitude = place?.latitude,
                    longitude = place?.longitude,
                    accuracyM = place?.accuracyM,
                    seal = seal,
                )
            val kept =
                disk.withLock {
                    val written = withContext(Dispatchers.IO) { files.write(photo, jpeg) }
                    if (written && account() == me) {
                        gone { it.orderId == order.orderId }
                        all.update { it + photo }
                    } else {
                        files.remove(photo.id)
                    }
                    written && account() == me
                }
            tries = 0
            sendWaiting()
            return kept
        }

        /** Taken back, or read: nothing of it stays. One on its way can't be called back. */
        fun remove(orderId: String) {
            if (_sending.value == orderId) return
            scope.launch { disk.withLock { gone { it.orderId == orderId } } }
        }

        /** This person doesn't handle the business's orders any more. */
        fun ended(businessId: String) {
            scope.launch { disk.withLock { gone { it.businessId == businessId } } }
        }

        private fun gone(which: (WaitingPhoto) -> Boolean) {
            val going = all.value.filter(which)
            all.update { it - going.toSet() }
            going.forEach { files.remove(it.id) }
        }

        /** What lies on this phone from before the app was opened. One of somebody else goes, and one older than a day, with a word about it. */
        private suspend fun readKept() {
            disk.withLock {
                val me = account() ?: return
                val known = all.value.map { it.id }.toSet()
                all.update { it + files.all().filter { one -> one.id !in known } }
                gone { it.accountId != me || System.currentTimeMillis() - it.takenAt > 2 * KEPT_MS }
            }
            all.value.filter {
                it.waits && System.currentTimeMillis() - it.takenAt > KEPT_MS
            }.forEach { refuse(it, if (it.sent) NOT_SAID else TOO_LONG) }
        }

        // ---- sending ----

        private suspend fun sendAll() {
            readKept()
            val failed = mutableSetOf<String>()
            while (true) {
                val photo = all.value.firstOrNull { it.accountId == account() && it.said == null && it.id !in failed } ?: break
                _sending.value = photo.orderId
                val done =
                    try {
                        send(photo)
                    } finally {
                        _sending.value = null
                    }
                if (done) tries = 0 else failed += photo.id
            }
            if (failed.isNotEmpty()) tryLater()
        }

        /** With a connection that didn't carry it: after a quarter of a minute, then a little later each time. */
        private fun tryLater() {
            tries += 1
            again?.cancel()
            again =
                scope.launch {
                    delay((FIRST_WAIT_MS * tries).coerceAtMost(LONGEST_WAIT_MS))
                    sendWaiting()
                }
        }

        /** It is still to go: its person is signed in, and handles the orders. */
        private fun isStill(photo: WaitingPhoto): Boolean = photo.accountId == account() && all.value.any { it.id == photo.id }

        /** Asked again right before each request leaves, also one repeated with a renewed sign-in: it is its own person's, or it doesn't go. */
        private fun ownerOf(photo: WaitingPhoto) =
            AuthenticatedDispatchGuard {
                    credentials ->
                check(credentials?.userId == photo.accountId && isStill(photo)) { "Somebody else is signed in" }
            }

        /** True once it needn't be tried again: it is delivered, or the server said no. */
        private suspend fun send(photo: WaitingPhoto): Boolean = (if (photo.sent) null else upload(photo)) ?: sayDelivered(photo.arrived())

        /** Null once the server has it, and that it is delivered can be said; else whether it needn't be tried again. */
        private suspend fun upload(photo: WaitingPhoto): Boolean? {
            val jpeg = files.photo(photo.id)
            // Somebody else may have signed in while it was read.
            if (!isStill(photo)) return true
            if (jpeg == null) return refuse(photo, "The photo can't be read any more. Take it again.")
            val up = deliveries.sendPhoto(photo, jpeg, ownerOf(photo))
            return when {
                !isStill(photo) -> true
                up is NetworkResult.Failure -> failed(photo, up.error)
                else -> {
                    replace(photo.arrived())
                    if (isStill(photo)) null else true
                }
            }
        }

        private suspend fun sayDelivered(photo: WaitingPhoto): Boolean {
            val step = DeliveryStepRequest(DeliveryStepRequest.DONE, photo.seen, how = DeliveryStepRequest.AT_DOOR, seal = photo.seal)
            val done = deliveries.move(photo.businessId, photo.orderId, step, ownerOf(photo))
            return when {
                !isStill(photo) -> true
                done is NetworkResult.Success -> delivered(photo, done.data)
                else -> failed(photo, (done as NetworkResult.Failure).error)
            }
        }

        private suspend fun delivered(
            photo: WaitingPhoto,
            order: BusinessOrderDto,
        ): Boolean {
            disk.withLock { gone { it.id == photo.id } }
            tell(HeardPhoto(photo.businessId, order, "${photo.orderNumber} is delivered."))
            return true
        }

        /** No answer, or a server in trouble: it goes on waiting. After a no, how the order stands decides what is said. */
        private suspend fun failed(
            photo: WaitingPhoto,
            error: NetworkError,
        ): Boolean {
            val code = error.code
            if (code == null || code !in REFUSALS || code in WAITS) return false
            val words = error.commerceProblem("The photo wasn't taken. Take it again.").message
            if (code in NOT_THEIRS) {
                disk.withLock { gone { it.id == photo.id } }
                tell(HeardPhoto(photo.businessId, null, words, bad = true))
                return true
            }
            // Not known how it stands: asked again with the next try.
            val order = (deliveries.order(photo.businessId, photo.orderId, ownerOf(photo)) as? NetworkResult.Success)?.data
            return when {
                !isStill(photo) -> true
                order == null -> false
                // Only the answer was lost.
                order.status == OrderStatus.COMPLETED && order.delivery?.isCollected != true -> delivered(photo, order)
                order.isStillOn(photo) -> stillOut(photo, order, words)
                else -> {
                    disk.withLock { gone { it.id == photo.id } }
                    tell(HeardPhoto(photo.businessId, order, words))
                    true
                }
            }
        }

        /** Something else was done with it meanwhile. On the same trip and in the same hands the photo counts as before: false, it goes again. */
        private suspend fun stillOut(
            photo: WaitingPhoto,
            order: BusinessOrderDto,
            words: String,
        ): Boolean {
            val rev = order.delivery?.rev ?: photo.seen
            if (rev == photo.seen || order.delivery?.by?.id != photo.by) return refuse(photo.copy(seen = rev), words)
            replace(photo.copy(seen = rev), keepsPicture = !photo.sent)
            return false
        }

        /** On its way on the very trip the photo was taken on. */
        private fun BusinessOrderDto.isStillOn(photo: WaitingPhoto): Boolean =
            status !in OrderStatus.CLOSED &&
                delivery?.let {
                    it.state == DeliveryState.OUT && !it.isCalledOff && it.trips == photo.trip && it.leftAt == photo.leftAt
                } == true

        /** The photo is no use any more; why stays on the ticket until another one is taken. */
        private suspend fun refuse(
            photo: WaitingPhoto,
            words: String,
        ): Boolean {
            replace(photo.copy(said = words, latitude = null, longitude = null, accuracyM = null))
            return true
        }

        private suspend fun replace(
            photo: WaitingPhoto,
            keepsPicture: Boolean = false,
        ) = disk.withLock {
            if (all.value.none { it.id == photo.id }) return@withLock
            all.update { photos -> photos.map { if (it.id == photo.id) photo else it } }
            files.rewrite(photo, keepsPicture)
        }

        private companion object {
            const val FIRST_WAIT_MS = 15_000L
            const val LONGEST_WAIT_MS = 120_000L
            val KEPT_MS = TimeUnit.DAYS.toMillis(1)

            /** On the ticket of one that waited too long; the photo and its place are gone. */
            const val NOT_SAID = "Your photo arrived, but not that it is delivered. Say it again."
            const val TOO_LONG =
                "Your photo waited more than a day without being sent, so it was deleted. Take another one, or look at the order again."
            val REFUSALS = 400..499

            /** The session, a slow line or too many at once: no answer about this photo. */
            val WAITS = setOf(401, 408, 429)
            val NOT_THEIRS = setOf(403, 404)
        }
    }

/** Where they lie: for each its words, and the picture until it is sent. */
@Singleton
class DeliveryPhotoFiles
    @Inject
    constructor(
        @ApplicationContext context: Context,
        private val cipher: ChatFileCipher,
        moshi: Moshi,
    ) {
        private val root = root(context)
        private val adapter = moshi.adapter(WaitingPhoto::class.java)

        private fun words(id: String) = File(root, "${UUID.fromString(id)}$WORDS")

        private fun picture(id: String) = File(root, "${UUID.fromString(id)}$PICTURE")

        fun all(): List<WaitingPhoto> {
            val kept = root.listFiles().orEmpty()
            val named = kept.filter { it.name.endsWith(WORDS) }.map { it.name.removeSuffix(WORDS) }.toSet()
            // A picture without its words, or a half-written file: the app was closed while it was written down.
            kept.filterNot { it.name.endsWith(WORDS) || it.name.removeSuffix(PICTURE) in named }.forEach { it.delete() }
            return named.mapNotNull { id ->
                runCatching { adapter.fromJson(read(File(root, "$id$WORDS")).toString(Charsets.UTF_8)) }
                    .onFailure {
                        Timber.w("A waiting delivery photo could not be opened")
                        File(root, "$id$WORDS").delete()
                        File(root, "$id$PICTURE").delete()
                    }.getOrNull()
            }
        }

        fun photo(id: String): ByteArray? = runCatching { read(picture(id)) }.getOrNull()

        fun write(
            photo: WaitingPhoto,
            jpeg: ByteArray,
        ): Boolean =
            runCatching {
                write(picture(photo.id), jpeg)
                write(words(photo.id), adapter.toJson(photo).toByteArray())
            }.onFailure { remove(photo.id) }.isSuccess

        /** Its picture is sent, or no use any more. */
        fun rewrite(
            photo: WaitingPhoto,
            keepsPicture: Boolean,
        ) {
            runCatching {
                write(words(photo.id), adapter.toJson(photo).toByteArray())
                if (!keepsPicture) picture(photo.id).delete()
            }.onFailure { Timber.w("A waiting delivery photo could not be written down again") }
        }

        fun removeAll() {
            root.deleteRecursively()
        }

        fun remove(id: String) {
            words(id).delete()
            picture(id).delete()
        }

        private fun read(file: File): ByteArray = cipher.decrypt(file.readBytes(), scope(file))

        private fun write(
            file: File,
            bytes: ByteArray,
        ) {
            check(root.isDirectory || root.mkdirs()) { "no folder for the photo" }
            val temporary = File.createTempFile("write-", ".tmp", root)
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

        private fun scope(file: File) = "delivery-photo/${file.name}"

        companion object {
            private const val WORDS = ".json.enc"
            private const val PICTURE = ".jpg.enc"

            private fun root(context: Context) = File(context.noBackupFilesDir, "delivery-photos")

            /** Sign-out: none of the last account's stays on the phone. */
            fun forgetAccounts(context: Context) {
                root(context).deleteRecursively()
            }
        }
    }
