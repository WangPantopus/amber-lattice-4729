@file:Suppress("PackageNaming", "MagicNumber")

package app.pantopus.android.ui.screens.audience_profile.compose_broadcast

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.audience.BroadcastHistoryMessageDto
import app.pantopus.android.data.api.models.audience.BroadcastMediaPayload
import app.pantopus.android.data.api.models.audience.MembershipStatsCountsDto
import app.pantopus.android.data.api.models.audience.PersonaSummaryDto
import app.pantopus.android.data.api.models.audience.PublishUpdateBody
import app.pantopus.android.data.api.models.posts.PostMediaUploadResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.audience.AudienceProfileRepository
import app.pantopus.android.data.upload.UploadFile
import app.pantopus.android.data.upload.UploadRepository
import app.pantopus.android.ui.screens.compose.placepicker.MediaCaptureLocation
import app.pantopus.android.ui.screens.compose.placepicker.PostPlaceTag
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.time.Duration
import java.time.Instant
import java.util.Date
import java.util.Locale
import javax.inject.Inject
import kotlin.math.roundToInt

/** Nav-arg key for the persona id read off the back-stack handle. */
const val COMPOSE_BROADCAST_PERSONA_ID_KEY = "personaId"

/**
 * A.7 (A22.2) — Backs the full-screen Compose Broadcast surface. The editor
 * fields (body / audience / media / schedule) plus the send [ComposePhase]
 * live in a single [ComposeBroadcastUiState]; the prompt's five-case contract
 * is derived via [ComposeBroadcastUiState.composeState].
 *
 * Wiring: [load] resolves the owner's persona + broadcast channel from
 * `GET /api/personas/me`, the per-tier reach from
 * `GET /api/personas/:id/membership-stats`, and the recent broadcasts from
 * `GET /api/broadcast/channels/:id/messages`. It also swaps [performSend] in
 * for the real publish (`POST .../messages`). The default [performSend] stays
 * a no-op success so unit tests drive the state machine without a network
 * (they never call [load]); [ComposeBroadcastSampleData] remains the
 * preview/snapshot seam.
 */
@HiltViewModel
class ComposeBroadcastViewModel
    @Inject
    constructor(
        savedStateHandle: SavedStateHandle,
        private val repository: AudienceProfileRepository,
        private val uploadRepository: UploadRepository,
    ) : ViewModel() {
        private val personaId: String =
            savedStateHandle.get<String>(COMPOSE_BROADCAST_PERSONA_ID_KEY)
                ?.takeIf { it.isNotBlank() }
                ?: ComposeBroadcastSampleData.persona.id

        private var lastSavedDraft = ComposeBroadcastDraft()
        private var channelId: String? = null

        private val _state =
            MutableStateFlow(
                ComposeBroadcastUiState(
                    persona =
                        BroadcastPersona(
                            id = personaId,
                            handle = "",
                            displayName = "",
                            kind = ComposeBroadcastSampleData.persona.kind,
                            avatarInitial = "",
                        ),
                    recentBroadcasts = emptyList(),
                    draft = ComposeBroadcastDraft(),
                    scheduledAtMillis = null,
                    scheduledLabel = null,
                    phase = ComposePhase.Idle,
                    isDirty = false,
                    // No counts until membership-stats answers; the chip then shows
                    // just the audience name rather than sample numbers.
                    audienceReach = emptyMap(),
                ),
            )
        val state: StateFlow<ComposeBroadcastUiState> = _state.asStateFlow()

        private val _recentsLoading = MutableStateFlow(false)
        val recentsLoading: StateFlow<Boolean> = _recentsLoading.asStateFlow()

        private val _recentsError = MutableStateFlow<String?>(null)
        val recentsError: StateFlow<String?> = _recentsError.asStateFlow()

        /** Stubbed network call. Default no-op success; [load] swaps in the
         *  real publish; tests override directly. */
        var performSend: suspend (ComposeBroadcastDraft, Long?) -> Unit = { _, _ -> }

        /** Resolve persona + channel, per-tier reach, and recent broadcasts,
         *  and wire the real publish. Best-effort: a failure on any leg leaves
         *  the composer usable; only the recents surface shows an error. */
        fun load() {
            performSend = { draft, _ -> realPublish(draft) }
            // The words saved earlier for this Beacon, back in the page.
            BroadcastDraftStore.draft(personaId)?.takeIf { _state.value.draft.isEmpty }?.let { kept ->
                lastSavedDraft = kept
                _state.update { it.copy(draft = kept, isDirty = false) }
            }
            _recentsLoading.value = true
            _recentsError.value = null
            viewModelScope.launch {
                var resolvedPersonaId = personaId
                when (val meResult = repository.me()) {
                    is NetworkResult.Success -> {
                        meResult.data.persona?.let { summary ->
                            resolvedPersonaId = summary.id
                            _state.update { it.copy(persona = personaFrom(summary, it.persona)) }
                        }
                        channelId = meResult.data.channel?.id
                    }
                    is NetworkResult.Failure -> Unit // composer still works
                }

                when (val statsResult = repository.membershipStats(resolvedPersonaId)) {
                    is NetworkResult.Success ->
                        _state.update { it.copy(audienceReach = reachFrom(statsResult.data.counts)) }
                    is NetworkResult.Failure -> Unit
                }

                val channel = channelId
                if (channel != null) {
                    when (val historyResult = repository.broadcastHistory(channel)) {
                        is NetworkResult.Success ->
                            _state.update {
                                it.copy(recentBroadcasts = historyResult.data.messages.mapNotNull(::recentBroadcast))
                            }
                        is NetworkResult.Failure -> _recentsError.value = "Couldn't load recent broadcasts."
                    }
                }
                _recentsLoading.value = false
            }
        }

        /**
         * Two legs, mirroring RN `broadcast.tsx:118-145`:
         *  1. `POST /api/broadcast/channels/:id/messages` creates the
         *     broadcast — which is a `Post` row.
         *  2. `POST /api/upload/post-media/:messageId` attaches the picked
         *     files (part name `files`, max 9) to that row. The upload route
         *     is the only way regular media reaches a post, and it needs the
         *     id the first leg returns.
         *
         * A failed upload does **not** unpublish the broadcast; it raises
         * RN's "your update was posted, but some media failed" warning.
         */
        private suspend fun realPublish(draft: ComposeBroadcastDraft) {
            val channel = channelId ?: error("Your broadcast channel isn't ready yet. Try again in a moment.")
            val (visibility, rank) = wireFor(draft.audience)
            val hosted = preUploadedMedia(draft)
            val files = draft.media.mapNotNull(::uploadFileFor)
            // `createBroadcastMessageSchema` rejects a payload with neither
            // text nor already-hosted media, and locally-picked files can only
            // be attached after the post exists — so text is required when the
            // only media is local.
            if (draft.body.isBlank() && hosted.isEmpty()) {
                error("Add a message to go with your media.")
            }
            // An explicitly picked venue is intentional public disclosure
            // (Instagram-style); auto GPS/home context is never attached to
            // a Beacon post — the backend strips identity-linking fields.
            val tag = draft.placeTag
            val body =
                PublishUpdateBody(
                    body = draft.body.trim(),
                    visibility = visibility,
                    targetTierRank = rank,
                    media = hosted.ifEmpty { null },
                    latitude = tag?.latitude,
                    longitude = tag?.longitude,
                    locationName = tag?.name,
                    locationAddress = tag?.address,
                    placeId = tag?.placeId,
                )
            val messageId =
                when (val result = repository.publishUpdate(channel, body)) {
                    is NetworkResult.Success -> result.data.message?.id
                    is NetworkResult.Failure -> throw result.error
                }

            if (files.isEmpty()) return
            // The echo is the post's reconciled slot table, so a transport
            // success is not the same as every attachment landing — see
            // [mediaUploadIsComplete].
            val upload = messageId?.let { uploadRepository.uploadPostMediaFiles(it, files) } as? NetworkResult.Success
            if (upload == null || !mediaUploadIsComplete(upload.data, hosted.size + files.size)) {
                throw BroadcastPostedWithoutMedia()
            }
        }

        fun updateBody(text: String) = mutateDraft { it.copy(body = text) }

        fun setAudience(audience: BroadcastAudience) = mutateDraft { it.copy(audience = audience) }

        /** Append one attachment, respecting the nine-item cap. */
        fun attachMedia(media: ComposeMediaPreview) = attachMedia(listOf(media))

        /**
         * Append a multi-select batch, truncated to the remaining slots — RN
         * parity (`broadcast.tsx:92` `appendMediaFiles`).
         */
        fun attachMedia(items: List<ComposeMediaPreview>) {
            if (items.isEmpty()) return
            mutateDraft { it.copy(media = (it.media + items).take(ComposeBroadcastDraft.MEDIA_LIMIT)) }
        }

        fun removeMedia(id: String) = mutateDraft { draft -> draft.copy(media = draft.media.filterNot { it.id == id }) }

        /**
         * ADDENDUM 2 — the draft's media capture anchor (first geotagged
         * attachment, stills then videos), recomputed on every media
         * add/remove. Seeds the PlacePickerSheet's "Photo location"
         * chip; never part of the publish body.
         */
        val mediaCaptureLocation: MediaCaptureLocation?
            get() = _state.value.draft.mediaCaptureLocation

        /** Instagram-style venue tag picked in the shared PlacePickerSheet. */
        fun selectPlaceTag(tag: PostPlaceTag) = mutateDraft { it.copy(placeTag = tag) }

        fun clearPlaceTag() = mutateDraft { it.copy(placeTag = null) }

        /** Clear every attachment. */
        fun removeMedia() = mutateDraft { it.copy(media = emptyList()) }

        fun schedule(atMillis: Long) {
            update {
                it.copy(scheduledAtMillis = atMillis, scheduledLabel = formatSchedule(atMillis))
            }
        }

        fun sendNow() {
            update { it.copy(scheduledAtMillis = null, scheduledLabel = null) }
        }

        /** Keeps the words and who they are for on this phone ([BroadcastDraftStore]), to go on with later. */
        fun saveDraft() {
            lastSavedDraft = _state.value.draft
            BroadcastDraftStore.save(personaId, lastSavedDraft)
            _state.update { it.copy(isDirty = false) }
        }

        fun retry() {
            if (_state.value.phase is ComposePhase.Error) {
                _state.update { it.copy(phase = ComposePhase.Idle) }
            }
        }

        @Suppress("TooGenericExceptionCaught")
        fun send(onSent: () -> Unit = {}) {
            val current = _state.value
            if (!current.canSend) return
            val snapshot = current.draft
            val at = current.scheduledAtMillis
            _state.update { it.copy(phase = ComposePhase.Sending) }
            viewModelScope.launch {
                try {
                    performSend(snapshot, at)
                    emptied(snapshot.audience, ComposePhase.Idle)
                    onSent()
                } catch (posted: BroadcastPostedWithoutMedia) {
                    // It is posted: with the words still here, a second tap on Send would post them again.
                    emptied(snapshot.audience, ComposePhase.Error(posted.message.orEmpty()))
                    load()
                } catch (error: Throwable) {
                    _state.update {
                        it.copy(phase = ComposePhase.Error(error.message ?: "Couldn't send broadcast. Try again."))
                    }
                }
            }
        }

        private fun emptied(
            audience: BroadcastAudience,
            phase: ComposePhase,
        ) {
            BroadcastDraftStore.clear(personaId)
            lastSavedDraft = ComposeBroadcastDraft(audience = audience)
            _state.update {
                it.copy(draft = lastSavedDraft, scheduledAtMillis = null, scheduledLabel = null, phase = phase, isDirty = false)
            }
        }

        private fun mutateDraft(transform: (ComposeBroadcastDraft) -> ComposeBroadcastDraft) {
            update { it.copy(draft = transform(it.draft)) }
        }

        /** Apply a state change, clearing any prior send error and recomputing dirty. */
        private fun update(transform: (ComposeBroadcastUiState) -> ComposeBroadcastUiState) {
            _state.update { current ->
                val next = transform(current)
                val phase = if (next.phase is ComposePhase.Error) ComposePhase.Idle else next.phase
                next.copy(
                    phase = phase,
                    isDirty = !next.draft.isEmpty && next.draft != lastSavedDraft,
                )
            }
        }

        private fun formatSchedule(millis: Long): String = SimpleDateFormat("MMM d, h:mm a", Locale.US).format(Date(millis))
    }

// MARK: - Pure mappers (mirror iOS `ComposeBroadcastViewModel` statics)

/** RN's partial-success copy when the post lands but its media doesn't. */
internal const val MEDIA_PARTIAL_FAILURE = "Your update was posted, but some media failed to upload."

/** The broadcast is out, and its photos or videos aren't: there is nothing left to send again. */
internal class BroadcastPostedWithoutMedia : Exception(MEDIA_PARTIAL_FAILURE)

/**
 * Attachments that are already hosted — they ride the publish body's
 * `media[]` field (`backend/routes/broadcastChannels.js:113`) rather than
 * the post-media upload leg.
 *
 * `broadcastMediaItemsFromPayload` reads `thumbnailUrl` and `liveVideoUrl`
 * off each item and writes them into the post's `media_thumbnails` /
 * `media_live_urls` columns (`backend/routes/broadcastChannels.js:169-183`);
 * dropping them here — as this mapper used to — stored an all-empty
 * thumbnails array and lost every Live Photo clip on the write, so the read
 * side could only ever show the still.
 *
 * A `live_photo` with no clip is now a hard 400
 * (`broadcastMediaItemSchema`, `backend/routes/broadcastChannels.js:50-56`),
 * and a rejected item fails the whole publish — so a clip-less Live Photo is
 * downgraded to a plain image here, matching what `buildPostMediaItems`
 * would have rendered anyway.
 */
internal fun preUploadedMedia(draft: ComposeBroadcastDraft): List<BroadcastMediaPayload> =
    draft.media.mapNotNull { item ->
        val url = item.remoteUrl
        if (url.isNullOrEmpty()) {
            null
        } else {
            val clip = item.liveVideoUrl?.takeIf { it.isNotBlank() }
            val kind =
                if (item.kind == ComposeMediaPreview.Kind.LivePhoto && clip == null) {
                    ComposeMediaPreview.Kind.Image
                } else {
                    item.kind
                }
            BroadcastMediaPayload(
                url = url,
                type = kind.wire,
                thumbnailUrl = item.thumbnailUrl?.takeIf { it.isNotBlank() },
                liveVideoUrl = if (kind == ComposeMediaPreview.Kind.LivePhoto) clip else null,
            )
        }
    }

/**
 * Did the post-media upload leg land every slot intact?
 *
 * `POST /api/upload/post-media/:postId` appends the multipart files to the
 * post's existing media columns and echoes the *whole* post's parallel
 * arrays back (`backend/routes/upload.js:1029-1035`). The composer used to
 * throw that echo away, so a 200 that silently dropped an attachment — or
 * that came back with a `media_live_urls` no longer aligned to its
 * `media_urls` — read as a clean success and the draft was cleared.
 *
 * Two checks, both mirroring the read-side contract in
 * `buildPostMediaItems`:
 *  1. the echo carries at least [expectedSlots] urls (hosted + uploaded);
 *  2. every `live_photo` slot still has a non-blank clip — without one the
 *     viewer silently downgrades it to a still, which is exactly the loss
 *     the author needs to hear about.
 */
internal fun mediaUploadIsComplete(
    response: PostMediaUploadResponse,
    expectedSlots: Int,
): Boolean {
    if (response.mediaUrls.size < expectedSlots) return false
    return response.mediaTypes.withIndex().none { (index, type) ->
        type == ComposeMediaPreview.Kind.LivePhoto.wire &&
            response.mediaLiveUrls.getOrNull(index).isNullOrBlank()
    }
}

/** Locally-picked bytes, ready for the `files` multipart part. */
internal fun uploadFileFor(item: ComposeMediaPreview): UploadFile? {
    val bytes = item.bytes ?: return null
    return UploadFile(
        filename = item.resolvedFileName,
        mimeType = item.resolvedMimeType,
        bytes = bytes,
    )
}

/** Targeting chip → broadcast `visibility` + `target_tier_rank`. */
internal fun wireFor(audience: BroadcastAudience): Pair<String, Int?> =
    when (audience) {
        BroadcastAudience.AllBeacons -> "public" to null
        BroadcastAudience.FollowersOnly -> "followers" to null
        BroadcastAudience.BronzePlus -> "tier_or_above" to 2
        BroadcastAudience.SilverPlus -> "tier_or_above" to 3
        BroadcastAudience.GoldOnly -> "tier_or_above" to 4
    }

/** Broadcast `visibility` + rank → targeting chip (inverse of [wireFor]). */
internal fun audienceFor(
    visibility: String?,
    rank: Int?,
): BroadcastAudience =
    when (visibility) {
        "public" -> BroadcastAudience.AllBeacons
        "followers" -> BroadcastAudience.FollowersOnly
        "tier_or_above", "subscribers" ->
            when (rank ?: 2) {
                in Int.MIN_VALUE..2 -> BroadcastAudience.BronzePlus
                3 -> BroadcastAudience.SilverPlus
                else -> BroadcastAudience.GoldOnly
            }
        else -> BroadcastAudience.AllBeacons
    }

@Suppress("MagicNumber")
internal fun reachFrom(counts: MembershipStatsCountsDto): Map<BroadcastAudience, Int> =
    mapOf(
        BroadcastAudience.AllBeacons to (counts.followers ?: 0),
        BroadcastAudience.FollowersOnly to (counts.followers ?: 0),
        BroadcastAudience.BronzePlus to (counts.members ?: 0),
        BroadcastAudience.SilverPlus to (counts.insiders ?: 0),
        BroadcastAudience.GoldOnly to (counts.direct ?: 0),
    )

internal fun personaFrom(
    summary: PersonaSummaryDto,
    fallback: BroadcastPersona,
): BroadcastPersona {
    val name = summary.displayName ?: summary.handle ?: fallback.displayName
    val handle = summary.handle?.let { "@$it" } ?: fallback.handle
    return fallback.copy(
        id = summary.id,
        handle = handle,
        displayName = name,
        avatarInitial = name.firstOrNull()?.uppercase() ?: fallback.avatarInitial,
    )
}

@Suppress("MagicNumber", "ReturnCount")
internal fun recentBroadcast(dto: BroadcastHistoryMessageDto): RecentBroadcastContent? {
    if (dto.locked == true) return null
    val id = dto.id ?: return null
    val delivered = dto.deliveredCount ?: 0
    val read = dto.readCount ?: 0
    val readPct = if (delivered > 0) "${(read.toDouble() / delivered * 100).roundToInt()}%" else "—"
    return RecentBroadcastContent(
        id = id,
        timeLabel = relativeTime(dto.publishedAt ?: dto.createdAt),
        audience = audienceFor(dto.visibility, dto.targetTierRank),
        body = dto.body ?: "",
        reach = shortCount(delivered),
        read = shortCount(read),
        readPct = readPct,
        // The broadcast serializer carries no reaction / reply counts.
        reactions = "—",
        replies = "—",
        hasMedia = !dto.media.isNullOrEmpty(),
    )
}

@Suppress("MagicNumber")
internal fun shortCount(count: Int): String =
    when {
        count < 1000 -> "$count"
        count < 10000 -> String.format(Locale.US, "%.1fK", count / 1000.0)
        else -> "${(count / 1000.0).roundToInt()}K"
    }

@Suppress("MagicNumber")
internal fun relativeTime(iso: String?): String {
    val instant = iso?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return ""
    val minutes = Duration.between(instant, Instant.now()).toMinutes()
    return when {
        minutes < 1 -> "Just now"
        minutes < 60 -> "${minutes}m ago"
        minutes < 1440 -> "${minutes / 60}h ago"
        minutes < 2880 -> "Yesterday"
        minutes < 10080 -> "${minutes / 1440}d ago"
        else -> "${minutes / 10080}w ago"
    }
}
