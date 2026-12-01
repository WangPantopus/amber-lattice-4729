package app.pantopus.android.ui.screens.moments.studio

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.ai.readerMessage
import app.pantopus.android.data.api.models.ai.AIPostSuggestionDto
import app.pantopus.android.data.api.models.ai.AIPostSuggestionResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.moments.MomentMediaFile
import app.pantopus.android.data.moments.fieldcard.MomentFieldCardRepository
import app.pantopus.android.data.moments.serverCode
import app.pantopus.android.data.network.NetworkMonitor
import app.pantopus.android.data.pulse.PulseReinventedFeature
import app.pantopus.android.data.upload.UploadFile
import app.pantopus.android.data.upload.UploadRepository
import app.pantopus.android.ui.screens.compose.listing.ListingPhotoProcessor
import app.pantopus.android.ui.screens.compose.pulse.AIPostConfirmDialog
import app.pantopus.android.ui.screens.compose.pulse.PulseSafetyAlertKind
import app.pantopus.android.ui.screens.feed.reinvented.after.StudioPostDraft
import app.pantopus.android.ui.screens.feed.reinvented.after.StudioPostKind
import app.pantopus.android.ui.screens.feed.reinvented.after.StudioPostState
import app.pantopus.android.ui.screens.feed.reinvented.after.studioPostKind
import app.pantopus.android.ui.screens.moments.compose.MomentsComposeUiState
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import app.pantopus.android.ui.theme.PantopusIconImage
import app.pantopus.android.ui.theme.Spacing
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.LocalDateTime
import javax.inject.Inject

/*
 * "Write it with AI" in the Studio ("Pulse, reinvented"; founder 2026-11-29: "make sure AI is here to help everywhere in
 * the process"). Today's composer has the card (`compose/pulse/PulseComposeAssist.kt`, unchanged); with the switch on,
 * + opens the Studio, which had none. The same request as today's card (`POST /api/ai/draft/post-suggestion`) with
 * `studio: true`: a Moment gets a caption (`postType: "moment"`), a "+ Ask / Kind" post its words and details. Only
 * while the person's own Pantopus AI is on (CONTRACT 7d; the server answers `403 PANTOPUS_AI_OFF` too). The words go
 * into the Studio's own fields for the person to change; Undo puts them back; Post asks "Post this?" once when Pantopus
 * AI wrote parts of what goes out (today's composer's rule). Mirrors iOS `MomentsStudioWriteAI.swift` and the web's
 * `StudioWriteWithAI.tsx`.
 */

/** Where "Write it with AI" is for the picture open now. */
sealed interface StudioWritePhase {
    data object Idle : StudioWritePhase

    data object Writing : StudioWritePhase

    /** The words are in; [note] is Pantopus AI's one sentence for the person. */
    data class Suggested(val note: String?) : StudioWritePhase

    data class Failed(val message: String) : StudioWritePhase
}

/** The Studio's own setters "Write it with AI" fills. */
class StudioWriteTargets(
    val caption: (String) -> Unit,
    val text: (String) -> Unit,
)

@HiltViewModel
class MomentsStudioWriteAIViewModel
    @Inject
    constructor(
        private val uploads: UploadRepository,
        private val fieldCards: MomentFieldCardRepository,
        private val network: NetworkMonitor,
        private val feature: PulseReinventedFeature,
    ) : ViewModel() {
        val on: StateFlow<Boolean> = feature.on

        private val _ai = MutableStateFlow<Boolean?>(null)

        /** The person's own Pantopus AI choice: on, off, or not known yet (no chip until it is known to be on). */
        val ai: StateFlow<Boolean?> = _ai.asStateFlow()

        private val _phase = MutableStateFlow<StudioWritePhase>(StudioWritePhase.Idle)
        val phase: StateFlow<StudioWritePhase> = _phase.asStateFlow()

        /** The words "Post this?" shows while it asks; null while it doesn't. */
        private val _asking = MutableStateFlow<String?>(null)
        val asking: StateFlow<String?> = _asking.asStateFlow()

        private val _canUndo = MutableStateFlow(false)
        val canUndo: StateFlow<Boolean> = _canUndo.asStateFlow()

        private data class Before(
            val caption: String,
            val text: String,
            val post: StudioPostDraft,
        )

        /** The picture (or the text card) these are for: another starts afresh. */
        private var forKey: Any? = null
        private var before: Before? = null

        /** The words Pantopus AI put in, to tell when the person has changed them. */
        private var wrote: String? = null

        /** Pantopus AI wrote parts of this picture's words (it stays after the person edits them). */
        private var touched = false
        private var confirmed: String? = null
        private var thenPost: (() -> Unit)? = null

        fun readAi() {
            if (_ai.value != null) return
            viewModelScope.launch { (fieldCards.pantopusAi() as? NetworkResult.Success)?.let { _ai.value = it.data } }
        }

        /** Follows the Studio: a new picture starts afresh; Undo stays while the words are what Pantopus AI wrote. */
        fun follow(state: MomentsComposeUiState) {
            val key: Any = state.media?.file ?: TEXT_CARD
            if (key != forKey) {
                forKey = key
                before = null
                wrote = null
                touched = false
                confirmed = null
                thenPost = null
                _asking.value = null
                _phase.value = StudioWritePhase.Idle
            }
            _canUndo.value = before != null && wrote != null && wordsOf(state) == wrote
        }

        /** Asks for the words from the photo, the place and what the person wrote, and puts them in. */
        fun write(
            state: MomentsComposeUiState,
            set: StudioWriteTargets,
        ) {
            follow(state)
            if (_phase.value == StudioWritePhase.Writing || state.posting) return
            // "Try again" right after a suggestion starts over from what the person wrote, not from the suggestion.
            val written = if (_canUndo.value) before?.let { wordsOf(state, it.caption, it.text, it.post) } else null
            val words = (written ?: wordsOf(state)).trim()
            val photo = (state.media as? MomentMediaFile.Photo)?.file
            val blocker =
                when {
                    !network.isOnline.value -> "You're offline. Try again when you're back online."
                    photo == null && words.isEmpty() -> "Add a photo or a few words first."
                    else -> null
                }
            if (blocker != null) {
                _phase.value = StudioWritePhase.Failed(blocker)
                return
            }
            val request = requestOf(state, words)
            val key = forKey
            _phase.value = StudioWritePhase.Writing
            viewModelScope.launch {
                val files = jpegOf(photo)
                if (photo != null && files.isEmpty() && words.isEmpty()) {
                    _phase.value = StudioWritePhase.Failed("Couldn't read that photo. Try another one, or write a few words.")
                    return@launch
                }
                val result = uploads.suggestPost(files, request)
                // The person moved on to another picture: the words are not theirs to fill now.
                if (key != forKey) return@launch
                when (result) {
                    is NetworkResult.Success -> took(state, result.data, set)
                    is NetworkResult.Failure -> failed(result.error)
                }
            }
        }

        /** No suggestion: why, for the person. */
        private fun failed(error: NetworkError) {
            // The switch is off for this person now (CONTRACT 1): today's screens take over, as on a refused post.
            if (error.serverCode == OFF_CODE) feature.refusedOff()
            _phase.value = StudioWritePhase.Failed(messageOf(error))
        }

        /** The suggestion came: into the Studio's fields, with Undo and its note. */
        private fun took(
            state: MomentsComposeUiState,
            answer: AIPostSuggestionResponse,
            set: StudioWriteTargets,
        ) {
            val now = StudioPostState.draft.value
            if (before == null || !_canUndo.value) before = Before(state.caption, state.text, now)
            wrote = apply(state, now, answer.suggestion, set)
            touched = true
            _canUndo.value = true
            // A post's words with a photo are kept in its Details, not in the caption on the picture: say where they went.
            val inDetails = if (state.media != null && state.studioPostKind(now) != null) IN_DETAILS else null
            val note = answer.note?.trim()?.ifEmpty { null }
            _phase.value = StudioWritePhase.Suggested(listOfNotNull(inDetails, note).joinToString(" ").ifEmpty { null })
        }

        /** Puts the words back as they were before the suggestion. */
        fun undo(set: StudioWriteTargets) {
            val was = before ?: return
            if (!_canUndo.value) return
            set.caption(was.caption)
            set.text(was.text)
            StudioPostState.draft.value = was.post
            before = null
            wrote = null
            touched = false
            _canUndo.value = false
            _phase.value = StudioWritePhase.Idle
        }

        /**
         * Post: when Pantopus AI wrote parts of what goes out and the person hasn't said "Post" to these words yet, asks
         * "Post this?" first and posts on yes; else posts at once.
         */
        fun post(
            state: MomentsComposeUiState,
            go: () -> Unit,
        ) {
            follow(state)
            val words = wordsOf(state)
            if (!touched || words.isBlank() || words == confirmed) return go()
            thenPost = go
            _asking.value = words
        }

        fun confirm() {
            confirmed = _asking.value
            _asking.value = null
            val go = thenPost
            thenPost = null
            go?.invoke()
        }

        fun keepEditing() {
            _asking.value = null
            thenPost = null
        }

        /** Puts the suggestion in the Studio's own fields: the words are replaced; a venue or a time already set stays. */
        private fun apply(
            state: MomentsComposeUiState,
            draft: StudioPostDraft,
            suggestion: AIPostSuggestionDto,
            set: StudioWriteTargets,
        ): String {
            val kind = state.studioPostKind(draft)
            val limit =
                when {
                    state.media == null -> TEXT_LIMIT
                    kind == null -> CAPTION_LIMIT
                    else -> StudioPostDraft.WORDS_LIMIT
                }
            val words = suggestion.body.trim().take(limit)
            if (words.isEmpty()) return wordsOf(state)
            when {
                state.media == null -> set.text(words)
                kind == null -> set.caption(words)
            }
            val post = withDetails(if (state.media != null && kind != null) draft.copy(words = words) else draft, kind, suggestion)
            if (post != draft) StudioPostState.draft.value = post
            return words
        }

        companion object {
            private const val TEXT_CARD = "text-card"
            private const val FORBIDDEN = 403
            private const val OFF_CODE = "PULSE_REINVENTED_OFF"
            private const val VENUE_LIMIT = 200
            private const val FALLBACK = "Couldn't write it. Try again, or write it yourself."
            private const val IN_DETAILS = "The words are in Details."

            /** A text card's and a caption's lengths (`MomentsComposeViewModel`'s MAX_TEXT and MAX_CAPTION). */
            private const val TEXT_LIMIT = 200
            private const val CAPTION_LIMIT = 100

            /** It goes to friends only: Friends picked, or no location (a made-up name always goes to people nearby). */
            internal fun toFriends(state: MomentsComposeUiState): Boolean =
                !state.madeUp && (state.audience == "connections" || state.noLocationOn)

            /** The words Pantopus AI writes: a text card's, a post's, or the caption. */
            internal fun wordsOf(
                state: MomentsComposeUiState,
                caption: String = state.caption,
                text: String = state.text,
                post: StudioPostDraft = StudioPostState.draft.value,
            ): String =
                when {
                    state.media == null -> text
                    state.studioPostKind(post) != null -> post.words ?: caption
                    else -> caption
                }

            /**
             * The place, for the words: a venue picked, or the name of where it was taken; at home only the town. A name
             * with a number in it could be an address and never goes.
             */
            private fun placeOf(state: MomentsComposeUiState): String? {
                if (state.noLocationOn) return null
                val place = state.place ?: return null
                val name =
                    when {
                        state.pickedVenue != null -> state.pickedVenue?.name
                        place.atHome || state.showArea || state.madeUp -> place.areaLabel
                        else -> state.pickedPlace?.label ?: place.placeLabel
                    }
                return name?.trim()?.takeIf { it.isNotEmpty() && it.none(Char::isDigit) }
            }

            /** The request, with the words: the kind (a Moment unless one is picked), who it goes to and the place. */
            private fun requestOf(
                state: MomentsComposeUiState,
                words: String,
            ): Map<String, String> {
                val draft = StudioPostState.draft.value
                val kind = state.studioPostKind(draft)
                return buildMap {
                    put("postType", kind?.wire ?: "moment")
                    put("studio", "true")
                    put("audience", if (toFriends(state)) "connections" else "nearby")
                    if (words.isNotEmpty()) put("body", words)
                    if (kind == StudioPostKind.EVENT && draft.venue.isNotBlank()) put("eventVenue", draft.venue.trim())
                    placeOf(state)?.let { put("place", it) }
                }
            }

            /** The photo as a JPEG of at most 1600 px, re-encoded without its EXIF (where and when it was taken). */
            private suspend fun jpegOf(photo: File?): List<UploadFile> =
                withContext(Dispatchers.Default) {
                    listOfNotNull(
                        photo?.let { runCatching { it.readBytes() }.getOrNull() }
                            ?.let { ListingPhotoProcessor.uploadData(it) }
                            ?.let { UploadFile("photo-0.jpg", "image/jpeg", it) },
                    )
                }

            private fun messageOf(error: NetworkError): String =
                if (error.code == FORBIDDEN && error.serverCode != OFF_CODE) {
                    "Pantopus AI is off for you. Turn it on in Settings."
                } else {
                    error.readerMessage().ifBlank { FALLBACK }
                }

            /** A post's details from the suggestion: an event's times and venue, lost or found, a heads-up's kind. */
            private fun withDetails(
                post: StudioPostDraft,
                kind: StudioPostKind?,
                suggestion: AIPostSuggestionDto,
            ): StudioPostDraft =
                when (kind) {
                    StudioPostKind.EVENT -> {
                        val start = post.eventStart ?: wallClock(suggestion.eventDate)
                        val end = post.eventEnd ?: wallClock(suggestion.eventEndDate)?.takeIf { start == null || it.isAfter(start) }
                        val venue = post.venue.ifBlank { suggestion.eventVenue?.trim()?.take(VENUE_LIMIT).orEmpty() }
                        post.copy(eventStart = start, eventEnd = end, venue = venue)
                    }
                    StudioPostKind.LOST_FOUND -> suggestion.lostFoundType?.let { post.copy(found = it == "found") } ?: post
                    StudioPostKind.ALERT ->
                        suggestion.safetyAlertKind?.let(PulseSafetyAlertKind::fromKey)?.let { post.copy(alertKind = it) } ?: post
                    else -> post
                }

            /** `YYYY-MM-DDTHH:MM` on this phone's clock. */
            private fun wallClock(value: String?): LocalDateTime? = value?.let { runCatching { LocalDateTime.parse(it) }.getOrNull() }
        }
    }

/**
 * The chip over the caption: "Write it with AI" (a caption for a Moment), then Try again and Undo, with Pantopus AI's
 * note under it. Only while the switch and the person's Pantopus AI are on, and there is a photo or words.
 */
@Composable
fun MomentsStudioWriteChip(
    state: MomentsComposeUiState,
    set: StudioWriteTargets,
    viewModel: MomentsStudioWriteAIViewModel = hiltViewModel(),
) {
    val on by viewModel.on.collectAsStateWithLifecycle()
    val ai by viewModel.ai.collectAsStateWithLifecycle()
    val phase by viewModel.phase.collectAsStateWithLifecycle()
    val canUndo by viewModel.canUndo.collectAsStateWithLifecycle()
    val draft by StudioPostState.draft
    LaunchedEffect(on) { if (on) viewModel.readAi() }
    LaunchedEffect(state.media, state.caption, state.text, draft) { viewModel.follow(state) }
    if (!on || ai != true) return
    val words = MomentsStudioWriteAIViewModel.wordsOf(state, post = draft)
    if (state.media !is MomentMediaFile.Photo && words.isBlank()) return
    val moment = state.media != null && state.studioPostKind(draft) == null
    Column(
        modifier = Modifier.padding(start = Spacing.s4, end = Spacing.s4, bottom = Spacing.s3),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            modifier =
                Modifier
                    .clip(RoundedCornerShape(percent = PILL_PERCENT))
                    .background(PantopusColors.momentCaptionPill),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            WriteButton(writeTitle(phase, moment), phase == StudioWritePhase.Writing, enabled = !state.posting) {
                viewModel.write(state, set)
            }
            if (phase is StudioWritePhase.Suggested && canUndo) UndoButton { viewModel.undo(set) }
        }
        writeLine(phase)?.let { WriteNote(it) }
    }
}

private fun writeTitle(
    phase: StudioWritePhase,
    moment: Boolean,
): String =
    when (phase) {
        StudioWritePhase.Writing -> "Writing…"
        StudioWritePhase.Idle -> if (moment) "Write a caption with AI" else "Write it with AI"
        else -> "Try again"
    }

private fun writeLine(phase: StudioWritePhase): String? =
    when (phase) {
        is StudioWritePhase.Suggested -> phase.note
        is StudioWritePhase.Failed -> phase.message
        else -> null
    }

@Composable
private fun WriteButton(
    title: String,
    writing: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clickable(enabled = enabled && !writing, role = Role.Button, onClick = onClick)
                .padding(horizontal = Spacing.s3)
                .semantics { contentDescription = "$title. $HINT" }
                .testTag("moments.studio.writeAI"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.s2),
    ) {
        if (writing) {
            CircularProgressIndicator(modifier = Modifier.size(16.dp), color = Color.White, strokeWidth = 2.dp)
        } else {
            PantopusIconImage(
                icon = PantopusIcon.Sparkles,
                contentDescription = null,
                size = 16.dp,
                strokeWidth = 2.2f,
                tint = Color.White,
            )
        }
        Text(title, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun UndoButton(onClick: () -> Unit) {
    Box(
        contentAlignment = Alignment.Center,
        modifier =
            Modifier
                .heightIn(min = 44.dp)
                .clickable(role = Role.Button, onClick = onClick)
                .padding(start = Spacing.s2, end = Spacing.s3)
                .testTag("moments.studio.writeAI.undo"),
    ) {
        Text("Undo", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun WriteNote(text: String) {
    Text(
        text = text,
        color = Color.White,
        fontSize = 13.sp,
        modifier =
            Modifier
                .clip(RoundedCornerShape(12.dp))
                .background(PantopusColors.momentCaptionPill)
                .padding(horizontal = Spacing.s3, vertical = 6.dp)
                .testTag("moments.studio.writeAI.note"),
    )
}

/** The Studio's Post through "Post this?": [post] runs at once unless Pantopus AI wrote parts of the words. */
@Composable
fun rememberStudioWritePost(
    state: MomentsComposeUiState,
    post: () -> Unit,
    viewModel: MomentsStudioWriteAIViewModel = hiltViewModel(),
): () -> Unit {
    val now by rememberUpdatedState(state)
    val go by rememberUpdatedState(post)
    return remember(viewModel) { { viewModel.post(now) { go() } } }
}

/** "Post this?", with the words that go out, before words Pantopus AI wrote are posted. */
@Composable
fun StudioWritePostThis(
    state: MomentsComposeUiState,
    viewModel: MomentsStudioWriteAIViewModel = hiltViewModel(),
) {
    val words by viewModel.asking.collectAsStateWithLifecycle()
    val asking = words ?: return
    val who = if (MomentsStudioWriteAIViewModel.toFriends(state)) "your friends see it" else "others see it"
    AIPostConfirmDialog(
        message = "Pantopus AI wrote parts of this. Check that it's right before $who.\n\n“${asking.trim()}”",
        onPost = viewModel::confirm,
        onKeepEditing = viewModel::keepEditing,
    )
}

/** What TalkBack adds to the chip's words. */
private const val HINT = "Pantopus AI suggests the words from your photo and what you wrote. You check them before posting."

/** The chip's round ends. */
private const val PILL_PERCENT = 50
