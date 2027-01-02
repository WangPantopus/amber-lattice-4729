package app.pantopus.android.ui.screens.gigs.inquiry

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.gigs.GigDto
import app.pantopus.android.data.api.models.gigs.TaskBusinessChoicesDto
import app.pantopus.android.data.api.models.gigs.TaskBusinessDto
import app.pantopus.android.data.api.models.gigs.TaskInquiryMessageBody
import app.pantopus.android.data.api.models.gigs.TaskInquiryReference
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.businesses.refusalCode
import app.pantopus.android.data.gigs.TaskInquiryAttempt
import app.pantopus.android.data.gigs.TaskInquiryDraft
import app.pantopus.android.data.gigs.TaskInquiryRepository
import app.pantopus.android.data.gigs.TaskInquirySlot
import app.pantopus.android.data.gigs.TaskInquiryStore
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.IOException
import java.util.UUID
import javax.inject.Inject

internal const val MAX_QUESTION = 1000
internal const val SOMEBODY_OFFERED =
    "Someone has offered to do this task, so you can’t ask more businesses here. Quotes from the ones you asked stay."

/** The same, when nobody had been asked. */
private const val SOMEBODY_OFFERED_FIRST = "Someone has offered to do this task, so you can’t ask businesses here."

/** One's own open task at one version: another person or a changed task is another source. */
data class TaskInquirySource(
    val actorId: String,
    val gigId: String,
    val updatedAt: String,
    val scopeVersion: Int?,
) {
    /** The answer is about this task as it stands, for this person, and for the sign-in [session] once one is known. */
    fun matches(
        answer: TaskBusinessChoicesDto,
        session: String?,
    ): Boolean =
        answer.actorId == actorId && answer.gigId == gigId && answer.updatedAt == updatedAt &&
            answer.scopeVersion > 0 && (scopeVersion == null || scopeVersion == answer.scopeVersion) &&
            answer.sessionScope.matches(SESSION_SCOPE) && (session == null || session == answer.sessionScope) &&
            answer.businesses.distinctBy { it.businessId }.size == answer.businesses.size &&
            answer.businesses.all { isUuid(it.businessId) && it.name.isNotEmpty() }

    /** Where the question to one business about this version of the task is kept. */
    fun slot(
        version: Int,
        businessId: String,
    ) = TaskInquirySlot(actorId, gigId, version, businessId)

    companion object {
        private val SESSION_SCOPE = Regex("[a-f0-9]{64}")

        /** Null for every task a business can't be asked about: somebody else's, one that isn't open, or a blocked one. */
        fun of(
            gig: GigDto?,
            viewerIsOwner: Boolean,
        ): TaskInquirySource? {
            if (gig == null || !LaunchFeatures.openGigs || !viewerIsOwner) return null
            val actor = gig.userId
            val stamp = gig.updatedAt
            if (gig.status != "open" || gig.acceptedBy != null || gig.blocked != null) return null
            if (actor.isNullOrEmpty() || stamp.isNullOrEmpty() || !isUuid(gig.id)) return null
            return TaskInquirySource(actor, gig.id, stamp, gig.scopeVersion)
        }
    }
}

private fun isUuid(value: String): Boolean = runCatching { UUID.fromString(value) }.isSuccess

private fun <T> NetworkResult<T>.orThrow(): T =
    when (this) {
        is NetworkResult.Success -> data
        is NetworkResult.Failure -> throw IOException(error)
    }

private fun need(holds: Boolean) {
    if (!holds) throw IOException("The answer is about something else")
}

@Immutable
data class TaskInquiryUi(
    val choices: TaskBusinessChoicesDto? = null,
    val failed: Boolean = false,
    /** No business can be asked about this task. */
    val isNobody: Boolean = false,
    val busy: Boolean = false,
    /** The task or the business isn't what it was: nothing is sent before the task is opened again. */
    val changed: Boolean = false,
    /** Somebody offered while a question was being written: the businesses are read again once its sheet has closed. */
    val offered: Boolean = false,
    val drafts: Map<String, TaskInquiryDraft> = emptyMap(),
    val selectedId: String? = null,
    val text: String = "",
    val cleaning: CleaningWords = CleaningWords(),
    val notice: String = "",
    /** Goes up each time the businesses are read, for the quotes they may have sent since. */
    val reads: Int = 0,
) {
    val selected: TaskBusinessDto? get() = choices?.businesses?.firstOrNull { it.businessId == selectedId }
    val attempt: TaskInquiryAttempt? get() = selectedId?.let { drafts[it] }?.attempt
    val message: String get() = text.trim()

    /** A question is on its way, or kept until its answer is known. */
    val isHeld: Boolean get() = busy || attempt != null
    val canSend: Boolean
        get() =
            selected != null && selected?.sentAt == null && attempt == null && !changed && !busy &&
                message.isNotEmpty() && message.length <= MAX_QUESTION

    /** The two fields rewrite the message, so they are offered only until the person changes it by hand. */
    val asksCleaning: Boolean
        get() = choices?.service == CLEANING && attempt == null && text == cleaning.question(CLEANING)
}

/**
 * Asking a local business about one's own open task. Nothing is sent before "Send to …"; the task and the business are
 * read again first. A question without an answer is kept and only checked from then on, never sent a second time.
 */
@HiltViewModel
class TaskInquiryViewModel
    @Inject
    constructor(
        private val repo: TaskInquiryRepository,
        private val store: TaskInquiryStore,
        private val auth: AuthRepository,
    ) : ViewModel() {
        private val _ui = MutableStateFlow(TaskInquiryUi())
        val ui: StateFlow<TaskInquiryUi> = _ui.asStateFlow()
        private var source: TaskInquirySource? = null
        private var sessionScope: String? = null
        private var reading: Job? = null

        /**
         * The page is in front with this task; null while nobody can be asked about it. What was for another task or
         * version goes. Who can be asked is read again each time, but not under a question being written.
         */
        fun show(next: TaskInquirySource?) {
            if (next != source) {
                source = next
                sessionScope = null
                reading?.cancel()
                _ui.value = TaskInquiryUi()
            }
            if (next != null && _ui.value.selectedId == null && !_ui.value.busy) load()
        }

        private fun isCurrent(asked: TaskInquirySource): Boolean =
            source == asked && (auth.state.value as? AuthRepository.State.SignedIn)?.user?.id == asked.actorId

        fun load() {
            val asked = source ?: return
            reading?.cancel()
            reading =
                viewModelScope.launch {
                    _ui.update { it.copy(failed = false, changed = false, offered = false) }
                    val answer = repo.businesses(asked.gigId)
                    val choices = (answer as? NetworkResult.Success)?.data?.takeIf { asked.matches(it, sessionScope) }
                    val drafts = choices?.let { runCatching { draftsFor(asked, it) }.getOrNull() }
                    if (!isCurrent(asked)) return@launch
                    if (choices != null && drafts != null) {
                        sessionScope = choices.sessionScope
                        _ui.update { it.copy(choices = choices, drafts = drafts, isNobody = false, reads = it.reads + 1) }
                    } else {
                        // A 404: nobody can be asked about this task, so there is no panel.
                        val isNobody = (answer as? NetworkResult.Failure)?.error?.code == NOT_FOUND
                        _ui.update { it.copy(choices = null, selectedId = null, failed = !isNobody, isNobody = isNobody) }
                    }
                }
        }

        private suspend fun draftsFor(
            asked: TaskInquirySource,
            choices: TaskBusinessChoicesDto,
        ): Map<String, TaskInquiryDraft> =
            buildMap {
                choices.businesses.forEach { business ->
                    store.read(asked.slot(choices.scopeVersion, business.businessId))?.let { put(business.businessId, it) }
                }
            }

        fun edit(business: TaskBusinessDto) {
            val asked = source ?: return
            _ui.update { ui ->
                val choices = ui.choices
                if (choices == null || ui.busy || business !in choices.businesses) return@update ui
                val saved = ui.drafts[business.businessId]
                ui.copy(
                    selectedId = business.businessId,
                    text = saved?.text ?: ui.cleaning.question(choices.service),
                    notice = if (saved != null && saved.updatedAt != asked.updatedAt) "The task changed. Review your question." else "",
                )
            }
        }

        fun write(text: String) = _ui.update { it.copy(text = text) }

        fun say(cleaning: CleaningWords) =
            _ui.update { if (it.asksCleaning) it.copy(cleaning = cleaning, text = cleaning.question(CLEANING)) else it }

        fun close() {
            val isStale = _ui.value.offered
            if (_ui.value.busy) return
            _ui.update { it.copy(selectedId = null, text = "", notice = "") }
            if (isStale) load()
        }

        fun save(discard: Boolean) {
            val asked = source ?: return
            val ui = _ui.value
            val business = ui.selected ?: return
            val choices = ui.choices ?: return
            if (ui.isHeld || (!discard && !ui.canSend)) return
            work {
                val draft = if (discard) null else TaskInquiryDraft(asked.updatedAt, ui.message)
                val kept = runCatching { keep(asked.slot(choices.scopeVersion, business.businessId), draft) }.isSuccess
                if (!isCurrent(asked)) return@work
                if (kept) {
                    _ui.update { it.copy(selectedId = null, text = "", notice = if (discard) "" else "Draft saved on this device.") }
                    if (_ui.value.offered) load()
                } else {
                    _ui.update { it.copy(notice = "Couldn’t change the draft. Reopen the task to check it.") }
                }
            }
        }

        /** On this phone first, then on the page. */
        private suspend fun keep(
            slot: TaskInquirySlot,
            draft: TaskInquiryDraft?,
        ) {
            store.replace(slot, expected = _ui.value.drafts[slot.businessId], next = draft)
            _ui.update { it.copy(drafts = if (draft == null) it.drafts - slot.businessId else it.drafts + (slot.businessId to draft)) }
        }

        fun send() {
            if (_ui.value.canSend) submit(checkOnly = false)
        }

        /** Asks whether the question arrived. It never sends it. */
        fun check() {
            if (_ui.value.attempt != null && !_ui.value.busy) submit(checkOnly = true)
        }

        private fun work(action: suspend () -> Unit) {
            _ui.update { it.copy(busy = true, notice = "") }
            viewModelScope.launch {
                try {
                    action()
                } finally {
                    _ui.update { it.copy(busy = false) }
                }
            }
        }

        private fun submit(checkOnly: Boolean) {
            val asked = source ?: return
            val ui = _ui.value
            val business = ui.selected ?: return
            val version = ui.choices?.scopeVersion ?: return
            val slot = asked.slot(version, business.businessId)
            reading?.cancel()
            work {
                val sent =
                    try {
                        if (!checkOnly) prepare(asked, slot, business, ui.message)
                        confirm(asked, slot, checkOnly)
                        true
                    } catch (refusal: QuestionRefused) {
                        runCatching { keep(slot, _ui.value.drafts[slot.businessId]?.copy(attempt = null)) }
                            .onSuccess { explain(asked, refusal.words) }
                            .onFailure { say(asked, UNCONFIRMED) }
                        false
                    } catch (_: IOException) {
                        val isOut = _ui.value.drafts[slot.businessId]?.attempt != null
                        if (isOut) {
                            say(asked, UNCONFIRMED)
                        } else {
                            explain(asked, "Couldn’t confirm this business or task. Reopen the task to check it.", changed = true)
                        }
                        false
                    }
                if (sent && isCurrent(asked)) {
                    _ui.update { it.copy(selectedId = null, text = "", notice = "Sent to ${business.name}. Your task stays open.") }
                    load()
                }
            }
        }

        /** Nothing was sent. An offer that came meanwhile is the reason, when the server says so now; else [words]. */
        private suspend fun explain(
            asked: TaskInquirySource,
            words: String,
            changed: Boolean = false,
        ) {
            val reason =
                when (val answer = repo.businesses(asked.gigId)) {
                    is NetworkResult.Success ->
                        SOMEBODY_OFFERED.takeIf { asked.matches(answer.data, sessionScope) && answer.data.asking == false }
                    is NetworkResult.Failure ->
                        SOMEBODY_OFFERED_FIRST.takeIf {
                            answer.error.code == NOT_FOUND && answer.error.refusalCode() == "TASK_NOT_ASKING"
                        }
                }
            say(asked, reason ?: words, changed || reason != null)
            if (reason != null && isCurrent(asked)) _ui.update { it.copy(offered = true) }
        }

        private fun say(
            asked: TaskInquirySource,
            words: String,
            changed: Boolean = false,
        ) {
            if (isCurrent(asked)) _ui.update { it.copy(notice = words, changed = changed) }
        }

        /** Reads the task and the business again, opens the chat, and keeps the one message before it goes out. */
        private suspend fun prepare(
            asked: TaskInquirySource,
            slot: TaskInquirySlot,
            business: TaskBusinessDto,
            message: String,
        ) {
            val fresh = repo.businesses(asked.gigId).orThrow()
            need(isCurrent(asked) && asked.matches(fresh, sessionScope))
            need(fresh.scopeVersion == slot.scopeVersion && business in fresh.businesses)
            val room = repo.room(business.businessId).orThrow().roomId
            need(isCurrent(asked) && isUuid(room))
            keep(slot, TaskInquiryDraft(asked.updatedAt, message, TaskInquiryAttempt(room, UUID.randomUUID().toString())))
        }

        private suspend fun confirm(
            asked: TaskInquirySource,
            slot: TaskInquirySlot,
            checkOnly: Boolean,
        ) {
            val draft = _ui.value.drafts[slot.businessId]
            val attempt = draft?.attempt ?: throw IOException("Nothing to send")
            val body =
                TaskInquiryMessageBody(
                    roomId = attempt.roomId,
                    clientMessageId = attempt.clientMessageId,
                    messageText = draft.text,
                    quoteRequest = TaskInquiryReference(slot.gigId, slot.scopeVersion, slot.businessId),
                )
            need(isCurrent(asked))
            val sent = if (checkOnly) null else deliver(asked, body)
            val receipt = repo.receipt(body).orThrow()
            need(receipt.sent && isUuid(receipt.messageId) && receipt.sentAt.isNotEmpty())
            need(sent == null || (sent.id == receipt.messageId && sent.createdAt == receipt.sentAt))
            keep(slot, null)
        }

        private suspend fun deliver(
            asked: TaskInquirySource,
            body: TaskInquiryMessageBody,
        ) = when (val answer = repo.ask(body)) {
            is NetworkResult.Success ->
                answer.data.message.also {
                    need(it.type == "text" && it.deletedAt == null && it.userId == asked.actorId && it.roomId == body.roomId)
                    need(it.clientMessageId == body.clientMessageId && it.messageText == body.messageText && isUuid(it.id))
                }
            is NetworkResult.Failure ->
                // The one answer that says nothing was sent.
                if (answer.error.code == CONFLICT && answer.error.refusalCode() == "QUOTE_REQUEST_CHANGED") {
                    throw QuestionRefused()
                } else {
                    throw IOException(answer.error)
                }
        }

        private class QuestionRefused : Exception() {
            val words = "Check the work and business again. We saved your draft. Leave out addresses and access details."
        }

        private companion object {
            const val CONFLICT = 409
            const val NOT_FOUND = 404
            const val UNCONFIRMED = "Delivery is unconfirmed. Check again without sending another message."
        }
    }
