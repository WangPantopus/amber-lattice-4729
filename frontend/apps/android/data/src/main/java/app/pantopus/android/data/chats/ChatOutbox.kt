package app.pantopus.android.data.chats

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.os.SystemClock
import app.pantopus.android.data.api.models.chats.ChatMessageDto
import app.pantopus.android.data.api.models.chats.FindOrCreateTopicBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.TokenStorage
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.data.upload.UploadFile
import app.pantopus.android.data.upload.UploadRepository
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import timber.log.Timber
import java.net.HttpURLConnection.HTTP_BAD_REQUEST
import java.net.SocketTimeoutException
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton

/** One account's ordered, durable outgoing queue. Network work does not occupy the composer's Send button. */
@Singleton
@Suppress("TooManyFunctions") // Draft promotion and delivery share one account-scoped writer and logout boundary.
class ChatOutbox
    @Inject
    constructor(
        private val store: ChatOutboxStore,
        private val tokens: TokenStorage,
        private val repo: ChatRepository,
        private val uploads: UploadRepository,
        private val socket: SocketManager,
        @ApplicationContext private val context: Context,
    ) {
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        private val lock = Mutex()
        private val wake = Channel<Unit>(Channel.CONFLATED)
        private val _entries = MutableStateFlow<List<ChatOutboxEntry>>(emptyList())
        val entries = _entries.asStateFlow()
        private val _accepted = MutableSharedFlow<Pair<ChatSendTarget, ChatMessageDto>>(extraBufferCapacity = MAX_MESSAGES)
        val accepted = _accepted.asSharedFlow()

        @Volatile private var foreground = false

        @Volatile private var backgroundRuns = 0

        @Volatile private var accountRestored = false

        @Volatile private var account: String? = null

        @Volatile private var blockedSession: String? = null

        @Volatile private var generation = 0L

        /** False only after this process cancelled the job and arranged nothing since; null when unknown. */
        @Volatile private var jobArranged: Boolean? = null

        /** What one conversation is sending now. */
        private class Lane(val clientId: String, val startedAt: Long, uploads: Boolean) {
            @Volatile var uploading = uploads
            var job: Job? = null
        }

        /**
         * Each conversation sends in order, one message at a time, and none waits for another's: a long video used to
         * hold up every text to everyone. Changed only under [lock]; read anywhere.
         */
        private val lanes: MutableMap<ChatSendTarget, Lane> = ConcurrentHashMap()
        private val _uploadProgress = MutableStateFlow<Map<String, Float>>(emptyMap())

        /** How much of a message's files has left, 0 to 1, by client id, while they are going out. */
        val uploadProgress = _uploadProgress.asStateFlow()

        /** The queue goes on for a moment after the app leaves the screen, so a message just sent doesn't wait for a job. */
        @Volatile private var lingerUntil = 0L
        private val draftRevisions = mutableMapOf<Pair<ChatSendTarget, String?>, Long>()

        @Synchronized
        private fun reviseDraft(draft: ChatComposerDraft): Long {
            val key = draft.target to draft.topicId
            val revision = (draftRevisions[key] ?: 0L) + 1L
            draftRevisions[key] = revision
            return revision
        }

        @Synchronized
        private fun isCurrentDraft(
            draft: ChatComposerDraft,
            revision: Long,
        ) = draftRevisions[draft.target to draft.topicId] == revision

        init {
            scope.launch {
                // Hydrate the existing token store before observing its hot flow on a cold start.
                tokens.userId()
                tokens.accessTokenFlow.collect { synchronizeAccount() }
            }
            scope.launch {
                socket.connectionState.collect { state ->
                    if (state == SocketManager.ConnectionState.Connected) {
                        lock.withLock {
                            _entries.value = _entries.value.map { if (it.terminal || it.rateLimited) it else it.copy(retryAt = 0) }
                            // A text still waiting for its answer was asked over the connection that just went: it asks again
                            // now, under the same id, instead of waiting out its time. An upload keeps what it has sent.
                            val before = SystemClock.elapsedRealtime() - STALE_REQUEST_MS
                            lanes.values.filter { !it.uploading && it.startedAt < before }.forEach { it.job?.cancel() }
                        }
                        wake.trySend(Unit)
                    }
                }
            }
            scope.launch { drain() }
            scope.launch {
                _entries.collectLatest {
                    // In the foreground the queue delivers at once, and the persisted job is the fallback for a process
                    // that ends first: arrange it after the send has started rather than alongside it. Going to the
                    // background arranges it immediately (backgrounded).
                    if (foreground) delay(FOREGROUND_JOB_DELAY_MS)
                    scheduleDelivery()
                }
            }
        }

        fun foregrounded() {
            foreground = true
            scope.launch {
                synchronizeAccount()
                scheduleDelivery()
            }
            wake.trySend(Unit)
        }

        fun backgrounded() {
            foreground = false
            lingerUntil = SystemClock.elapsedRealtime() + BACKGROUND_LINGER_MS
            scope.launch { scheduleDelivery() }
        }

        private fun mayDeliver() = foreground || backgroundRuns > 0 || SystemClock.elapsedRealtime() < lingerUntil

        /** The platform grants a finite opportunity; foreground and background share the same ordered writer. */
        suspend fun runScheduledDelivery(): Boolean {
            lock.withLock { backgroundRuns++ }
            try {
                synchronizeAccount()
                wake.trySend(Unit)
                // A video needs minutes on a slow connection, and stopping it means starting over. The system lets a job
                // run for ten, and stops it itself (onStopJob) when it can't.
                val budget = if (_entries.value.any { !it.terminal && it.needsUpload() }) UPLOAD_BUDGET_MS else BACKGROUND_BUDGET_MS
                withTimeoutOrNull(budget) { entries.first { pending -> pending.none { !it.terminal } } }
            } finally {
                withContext(NonCancellable) {
                    lock.withLock {
                        backgroundRuns--
                        // A stopped job must release its upload/send. Lost acceptance is retried with the durable id.
                        if (!foreground && backgroundRuns == 0) lanes.values.forEach { it.job?.cancel() }
                    }
                    wake.trySend(Unit)
                }
            }
            return _entries.value.any { !it.terminal }
        }

        fun hasPendingDelivery(): Boolean = !accountRestored || _entries.value.any { !it.terminal }

        /** One persisted job carries no account, credentials, body or attachment path in its system metadata. */
        @Synchronized
        private fun scheduleDelivery() {
            runCatching { scheduleDeliveryIfNeeded() }
                .onFailure { Timber.w("Background chat delivery was not scheduled") }
        }

        private fun scheduleDeliveryIfNeeded() {
            if (!accountRestored || backgroundRuns > 0) return
            val scheduler = context.getSystemService(JobScheduler::class.java) ?: return
            val next = _entries.value.filterNot { it.terminal }.minOfOrNull { it.retryAt }
            if (next == null) {
                // Nothing was arranged since the last cancel: a message delivered in the foreground costs no job call.
                if (jobArranged != false) scheduler.cancel(DELIVERY_JOB_ID)
                jobArranged = false
                return
            }
            jobArranged = null
            if (scheduler.getPendingJob(DELIVERY_JOB_ID) != null) return
            val job =
                JobInfo.Builder(DELIVERY_JOB_ID, ComponentName(context, ChatOutboxJobService::class.java))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setMinimumLatency((next - System.currentTimeMillis()).coerceAtLeast(BACKGROUND_DELAY_MS))
                    .setBackoffCriteria(BACKGROUND_BUDGET_MS, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                    .setPersisted(true)
                    .build()
            if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) Timber.w("Background chat delivery was not scheduled")
        }

        /** Keep draft writes independent of the screen's lifetime, but serialized with logout and sends. */
        fun saveDraft(
            draft: ChatComposerDraft,
            files: List<UploadFile>,
            onFailure: (String) -> Unit,
        ) {
            val revision = reviseDraft(draft)
            scope.launch {
                synchronizeAccount()
                lock.withLock {
                    if (account != draft.target.accountId || !isCurrentDraft(draft, revision)) return@withLock
                    runCatching { store.saveDraft(draft, files) }.onFailure {
                        onFailure("Couldn't save this draft on the device. Free some storage and try again.")
                    }
                }
            }
        }

        suspend fun loadDraft(
            target: ChatSendTarget,
            topicId: String?,
        ): Pair<ChatComposerDraft, List<UploadFile>>? =
            withContext(Dispatchers.IO) {
                synchronizeAccount()
                lock.withLock {
                    if (account != target.accountId) return@withLock null
                    runCatching { store.loadDraft(target, topicId) }.getOrNull()
                }
            }

        private suspend fun synchronizeAccount() {
            val user = tokens.userId()
            val session = tokens.sessionMarker()
            val restored =
                lock.withLock {
                    if (session != null && session == blockedSession) return@withLock false
                    val changed = !accountRestored || user != account
                    if (user != account) {
                        generation++
                        endLanes()
                        account = user
                        _entries.value = if (user == null) emptyList() else store.load(user)
                    }
                    accountRestored = true
                    changed
                }
            // Entry changes arrange the background job themselves; an unchanged account needs no JobScheduler call here.
            if (restored) scheduleDelivery()
            wake.trySend(Unit)
        }

        /**
         * A null result means persisted; failure leaves the caller's original composer text and files intact. The send
         * path does one encrypted metadata write: [draft] (the composer as sent) is not saved again first.
         */
        @Suppress("TooGenericExceptionCaught") // Storage and Keystore providers expose several platform exception types.
        suspend fun enqueue(
            entry: ChatOutboxEntry,
            files: List<UploadFile>,
            draft: ChatComposerDraft? = null,
        ): String? =
            withContext(Dispatchers.IO) {
                synchronizeAccount()
                val error =
                    lock.withLock {
                        if (account != entry.target.accountId) return@withLock "Your account changed. Open the conversation and try again."
                        try {
                            // A draft save still waiting for this writer must not bring the sent text back.
                            draft?.let(::reviseDraft)
                            val saved = store.insert(entry, files, draft)
                            _entries.value = _entries.value + saved
                            null
                        } catch (error: CancellationException) {
                            throw error
                        } catch (error: IllegalStateException) {
                            error.message ?: "Couldn't save the message on this device. Try again."
                        } catch (_: Exception) {
                            Timber.w("An outgoing chat could not be saved")
                            "Couldn't save the message on this device. Try again."
                        }
                    }
                // Woken after the writer is free, so delivery starts without waiting on it.
                if (error == null) wake.trySend(Unit)
                error
            }

        /**
         * A queued photo for its own sending bubble after a relaunch: decrypted in memory while the message is still this
         * account's queued work, never sent anywhere or written elsewhere.
         */
        suspend fun queuedPhoto(
            entry: ChatOutboxEntry,
            attachmentId: String,
        ): ByteArray? =
            withContext(Dispatchers.IO) {
                val held =
                    lock.withLock {
                        _entries.value.firstOrNull { it.clientId == entry.clientId && it.target.accountId == account }
                    } ?: return@withContext null
                val attachment =
                    held.attachments.firstOrNull {
                        it.id == attachmentId && it.mimeType.startsWith("image/") && it.size <= MAX_PHOTO_PREVIEW_BYTES
                    } ?: return@withContext null
                // Read outside the writer: the queued file never changes, and a delivered message's removal only ends this.
                runCatching { store.attachmentBytes(held, attachment) }.getOrNull()
            }

        fun retry(clientId: String) {
            scope.launch {
                lock.withLock {
                    val entry = _entries.value.firstOrNull { it.clientId == clientId } ?: return@withLock
                    if (entry.refused) return@withLock
                    if (entry.rateLimited && entry.retryAt > System.currentTimeMillis()) return@withLock
                    replace(entry.copy(attempts = 0, retryAt = 0, rateLimited = false, error = null, terminal = false))
                }
                wake.trySend(Unit)
            }
        }

        /** Whether a waiting message can still be called off: it hasn't left yet, or only its files are on their way. */
        fun canTakeBack(clientId: String): Boolean = lanes.values.none { it.clientId == clientId && !it.uploading }

        fun discard(clientId: String) {
            scope.launch {
                lock.withLock {
                    val entry = _entries.value.firstOrNull { it.clientId == clientId } ?: return@withLock
                    val lane = lanes[entry.target]?.takeIf { it.clientId == clientId }
                    // One being sent completes normally.
                    if (entry.error == null && !canTakeBack(clientId)) return@withLock
                    lane?.job?.cancel()
                    store.remove(entry)
                    _entries.value = _entries.value.filterNot { it.clientId == clientId }
                }
                wake.trySend(Unit)
            }
        }

        /** A socket echo or a history page can confirm an HTTP response that was lost. */
        fun acknowledge(messages: List<ChatMessageDto>) {
            scope.launch {
                lock.withLock {
                    messages.forEach { message ->
                        val entry =
                            _entries.value.firstOrNull {
                                it.clientId == message.clientMessageId && it.body.roomId == message.roomId &&
                                    it.pending.userId == message.userId
                            } ?: return@forEach
                        store.remove(entry)
                        _entries.value = _entries.value.filterNot { it.clientId == entry.clientId }
                    }
                }
                wake.trySend(Unit)
            }
        }

        /** Called before the token store changes; cancelled requests cannot continue under the next account. */
        suspend fun clear() =
            withContext(Dispatchers.IO) {
                lock.withLock {
                    blockedSession = tokens.sessionMarker()
                    generation++
                    endLanes()
                    account = null
                    _entries.value = emptyList()
                    synchronized(this@ChatOutbox) { draftRevisions.clear() }
                    store.clear()
                    synchronized(this@ChatOutbox) {
                        context.getSystemService(JobScheduler::class.java)?.cancel(DELIVERY_JOB_ID)
                        jobArranged = false
                    }
                }
            }

        private suspend fun drain() {
            while (scope.isActive) {
                val wait = lock.withLock { startReady() }
                if (wait == null) wake.receive() else withTimeoutOrNull(wait) { wake.receive() }
            }
        }

        /**
         * Under [lock]: starts every conversation whose next message is due, and answers how long until the next one is.
         * Order holds within a conversation; one that is refused, waiting or uploading never blocks another.
         */
        private fun startReady(): Long? {
            if (!mayDeliver() || account == null) return null
            val now = System.currentTimeMillis()
            val (due, later) =
                _entries.value.filterNot { it.terminal }.groupBy { it.target }.values.map { it.first() }
                    .filterNot { it.target in lanes }
                    .partition { it.retryAt <= now }
            due.sortedWith(compareBy<ChatOutboxEntry> { it.retryAt }.thenBy { Instant.parse(it.pending.createdAt) })
                .forEach { entry -> if (hasRoom(entry.needsUpload())) start(entry, entry.needsUpload()) }
            return later.minOfOrNull { it.retryAt - now }
        }

        private fun hasRoom(uploads: Boolean): Boolean {
            if (lanes.size >= SENDERS_AT_ONCE) return false
            return !uploads || lanes.values.count { it.uploading } < UPLOADS_AT_ONCE
        }

        @Suppress("TooGenericExceptionCaught") // A provider failure must not stop delivery of every subsequent queued message.
        private fun start(
            entry: ChatOutboxEntry,
            uploads: Boolean,
        ) {
            val revision = generation
            val lane = Lane(entry.clientId, SystemClock.elapsedRealtime(), uploads)
            lanes[entry.target] = lane
            val job =
                scope.launch(start = CoroutineStart.LAZY) {
                    try {
                        deliver(entry, revision, lane)
                    } catch (cancelled: CancellationException) {
                        // Sign-out, a message taken back or a connection that went: the queue goes on without this try.
                        throw cancelled
                    } catch (error: Exception) {
                        Timber.w("An outgoing chat attempt could not finish")
                        fail(entry, NetworkError.Transport(error), revision)
                    } finally {
                        withContext(NonCancellable) {
                            lock.withLock { if (lanes[entry.target] === lane) lanes.remove(entry.target) }
                            _uploadProgress.update { it - entry.clientId }
                            wake.trySend(Unit)
                        }
                    }
                }
            lane.job = job
            job.start()
        }

        /** Under [lock]: the account changed, and nothing of its goes on. */
        private fun endLanes() {
            lanes.values.forEach { it.job?.cancel() }
            lanes.clear()
            _uploadProgress.value = emptyMap()
        }

        private fun ChatOutboxEntry.needsUpload() = attachments.isNotEmpty() && body.fileIds.isNullOrEmpty()

        private fun noteProgress(
            clientId: String,
            fraction: Float,
        ) {
            val shown = _uploadProgress.value[clientId]
            // In whole percents: more often than that only redraws the same number.
            if (shown != null && (shown * PERCENT).toInt() == (fraction * PERCENT).toInt()) return
            _uploadProgress.update { it + (clientId to fraction) }
        }

        private suspend fun current(
            entry: ChatOutboxEntry,
            revision: Long,
        ): Boolean {
            if (revision != generation || account != entry.target.accountId) return false
            return _entries.value.any { it.clientId == entry.clientId } && tokens.userId() == entry.target.accountId
        }

        @Suppress("ReturnCount") // Every preparation step can be cancelled by logout or a confirming socket echo.
        private suspend fun deliver(
            original: ChatOutboxEntry,
            revision: Long,
            lane: Lane,
        ) {
            var entry = original.copy(error = null)
            // A first attempt is already saved exactly as queued; only a retry rewrites its cleared error first.
            if (!current(entry, revision) || (original.error != null && !saveProgress(entry, revision))) return
            entry = resolveTopic(entry, revision) ?: return
            entry = resolveRoom(entry, revision) ?: return
            if (entry.body.replyToId != null) {
                when (val result = repo.validateReplyRoom(entry.target, entry.body.roomId)) {
                    is NetworkResult.Failure -> {
                        fail(entry, result.error, revision)
                        return
                    }
                    is NetworkResult.Success -> if (!current(entry, revision)) return
                }
            }
            entry = uploadAttachments(entry, revision) ?: return
            if (!current(entry, revision)) return
            lane.uploading = false
            // The client's usual 45 seconds is for screens. A text whose connection went is asked again sooner.
            val result =
                withTimeoutOrNull(SEND_TIMEOUT_MS) { repo.sendMessage(entry.body) }
                    ?: NetworkResult.Failure(NetworkError.Transport(SocketTimeoutException("No answer to a message yet")))
            when (result) {
                is NetworkResult.Failure -> fail(entry, result.error, revision)
                is NetworkResult.Success ->
                    lock.withLock {
                        if (revision != generation) return@withLock
                        _accepted.tryEmit(entry.target to result.data.message)
                        store.remove(entry)
                        _entries.value = _entries.value.filterNot { it.clientId == entry.clientId }
                    }
            }
        }

        private suspend fun resolveTopic(
            entry: ChatOutboxEntry,
            revision: Long,
        ): ChatOutboxEntry? {
            val topic = entry.topic ?: return entry
            if (entry.target.kind != "person") return entry
            return when (
                val result =
                    repo.findOrCreateTopic(
                        entry.target.id,
                        FindOrCreateTopicBody(topic.type, topic.referenceId, topic.title),
                    )
            ) {
                is NetworkResult.Failure -> {
                    fail(entry, result.error, revision)
                    null
                }
                is NetworkResult.Success ->
                    entry.copy(
                        body = entry.body.copy(topicId = result.data.topic.id),
                        pending = entry.pending.copy(topicId = result.data.topic.id),
                        topic = null,
                    ).let { if (saveProgress(it, revision)) it else null }
            }
        }

        private suspend fun resolveRoom(
            entry: ChatOutboxEntry,
            revision: Long,
        ): ChatOutboxEntry? {
            if (!current(entry, revision)) return null
            if (entry.body.roomId.isNotEmpty()) return entry
            if (entry.body.replyToId != null) {
                fail(
                    entry,
                    NetworkError.ClientError(HTTP_BAD_REQUEST, "Open the original conversation to reply to this message."),
                    revision,
                )
                return null
            }
            return when (val result = repo.createDirectChat(entry.target.id)) {
                is NetworkResult.Failure -> {
                    fail(entry, result.error, revision)
                    null
                }
                is NetworkResult.Success ->
                    entry.copy(
                        body = entry.body.copy(roomId = result.data.roomId),
                        pending = entry.pending.copy(roomId = result.data.roomId),
                    ).let { if (saveProgress(it, revision)) it else null }
            }
        }

        private suspend fun uploadAttachments(
            entry: ChatOutboxEntry,
            revision: Long,
        ): ChatOutboxEntry? {
            if (!current(entry, revision)) return null
            if (!entry.needsUpload()) return entry
            val files = lock.withLock { store.attachments(entry) }
            val result =
                uploads.uploadChatMedia(entry.body.roomId, files, clientRequestId = entry.clientId) { fraction ->
                    noteProgress(entry.clientId, fraction)
                }
            return when (result) {
                is NetworkResult.Failure -> {
                    fail(entry, result.error, revision)
                    null
                }
                is NetworkResult.Success ->
                    entry.copy(body = entry.body.copy(fileIds = result.data.media.map { it.id }))
                        .let { if (saveProgress(it, revision)) it else null }
            }
        }

        private suspend fun saveProgress(
            entry: ChatOutboxEntry,
            revision: Long,
        ): Boolean =
            lock.withLock {
                if (revision != generation || _entries.value.none { it.clientId == entry.clientId }) return@withLock false
                replace(entry)
            }

        private suspend fun fail(
            entry: ChatOutboxEntry,
            error: NetworkError,
            revision: Long,
        ) {
            lock.withLock {
                val held = _entries.value.firstOrNull { it.clientId == entry.clientId } ?: return@withLock
                if (revision != generation) return@withLock
                val attempts = held.attempts + 1
                val limited = error is NetworkError.ClientError && error.body?.contains("PRE_BID_LIMIT") == true
                val terminal = limited || error.code?.let { it in 400..499 && it != HTTP_TOO_MANY_REQUESTS } == true
                val rateLimited = error.code == HTTP_TOO_MANY_REQUESTS && !limited
                val backoff = (INITIAL_BACKOFF_MS * (1L shl attempts.coerceAtMost(MAX_EXPONENT))).coerceAtMost(MAX_BACKOFF_MS)
                replace(
                    held.copy(
                        attempts = attempts,
                        retryAt = System.currentTimeMillis() + maxOf(backoff, serverRetryDelay(error)),
                        rateLimited = rateLimited,
                        error = error.message,
                        terminal = terminal,
                        refused = error.code == 403,
                    ),
                )
            }
        }

        private fun serverRetryDelay(error: NetworkError): Long {
            if (error !is NetworkError.ClientError || error.code != HTTP_TOO_MANY_REQUESTS) return 0
            val seconds = runCatching { JSONObject(error.body.orEmpty()).optDouble("retryAfter", 0.0) }.getOrDefault(0.0)
            if (!seconds.isFinite() || seconds <= 0) return 0
            // The limiter asks for at most a minute and retry waits out a cooldown, so a bad value can't hold a message long.
            return (kotlin.math.ceil(seconds).coerceAtMost(MAX_SERVER_RETRY_SECONDS) * INITIAL_BACKOFF_MS).toLong()
        }

        private fun replace(entry: ChatOutboxEntry): Boolean {
            val saved = runCatching { store.update(entry) }.isSuccess
            _entries.value =
                _entries.value.map {
                    if (it.clientId != entry.clientId) {
                        it
                    } else if (saved) {
                        entry
                    } else {
                        // The message itself is saved and asking again is safe under the same id: it tries again here, and
                        // after a relaunch, instead of giving up because the disk was full for a moment.
                        entry.copy(
                            retryAt = maxOf(entry.retryAt, System.currentTimeMillis() + UNSAVED_RETRY_MS),
                            error = entry.error ?: "Couldn't update the saved message. Free some device storage.",
                        )
                    }
                }
            return saved
        }

        private companion object {
            const val HTTP_TOO_MANY_REQUESTS = 429
            const val MAX_MESSAGES = 200
            const val INITIAL_BACKOFF_MS = 1000L
            const val MAX_BACKOFF_MS = 60_000L
            const val MAX_SERVER_RETRY_SECONDS = 600.0
            const val MAX_EXPONENT = 6
            const val DELIVERY_JOB_ID = 63_109
            const val BACKGROUND_DELAY_MS = 5_000L
            const val BACKGROUND_BUDGET_MS = 30_000L
            const val UPLOAD_BUDGET_MS = 9 * 60_000L
            const val BACKGROUND_LINGER_MS = 20_000L
            const val STALE_REQUEST_MS = 3_000L
            const val SEND_TIMEOUT_MS = 12_000L
            const val UNSAVED_RETRY_MS = 5_000L

            // Conversations that may send at once, and how many of those may upload: the server takes two per person.
            const val SENDERS_AT_ONCE = 6
            const val PERCENT = 100
            const val UPLOADS_AT_ONCE = 2
            const val FOREGROUND_JOB_DELAY_MS = 1_000L
            const val MAX_PHOTO_PREVIEW_BYTES = 10 * 1024 * 1024
        }
    }
