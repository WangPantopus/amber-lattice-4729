package app.pantopus.android.ui.screens.profile.sources

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.data.api.models.profile.ProfileLinkPieceDto
import app.pantopus.android.data.api.models.profile.ProfileShareDto
import app.pantopus.android.data.api.models.profile.ProfileShareLinkCreateBody
import app.pantopus.android.data.api.models.profile.ProfileShareLinkDto
import app.pantopus.android.data.api.models.profile.ProfileShareUpdateBody
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.profile.ProfilePageRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.LocalDate
import javax.inject.Inject

/** A part of the main link (board 21): on means anyone with the link; off, people signed in to Pantopus. */
data class SharePart(
    val key: String,
    val setting: String,
    val hasContent: Boolean,
    /** Phase 5: the settings this part may take, closest first (board 15); null from a server without distances. */
    val choices: List<String>? = null,
) {
    val on: Boolean get() = setting == ANYONE

    /** The stop on board 15's track: `members` is `world`. */
    val reach: String get() = if (setting == MEMBERS) WORLD else setting

    /** Whether a switch can send it to anyone with the link (with distances, the city can't). */
    val linkable: Boolean get() = choices == null || ANYONE in choices

    companion object {
        const val ANYONE = "anyone"
        const val MEMBERS = "members"
        const val WORLD = "world"
    }
}

/** A link for one purpose (contract v1.3). [key] opens it; the app builds its own link from it, never logs it. */
data class ShareLink(
    val id: String,
    val name: String,
    val key: String?,
    val parts: Map<String, Boolean>,
    /** P6.1: the Work pieces chosen for it; null, every piece it may show. */
    val pieces: List<String>?,
    val endsOn: LocalDate?,
    val switchedOff: Boolean,
    val live: Boolean,
    val opens: Int,
    val lastOpenedOn: LocalDate?,
)

/** A piece a link can be given. [canShow] false: drawn with its [note], but it can't be picked. */
data class LinkPiece(
    val id: String,
    val title: String,
    val kind: String?,
    val year: String?,
    val coverUrl: String?,
    /** The piece's own "who sees it" isn't anyone with the link. */
    val narrower: Boolean,
    /** Whose work it is, for a piece they signed. */
    val with: String?,
    val canShow: Boolean,
    val note: String?,
)

/** The share sheet's state: the link, its parts, the page a visitor gets, and the links for one purpose. */
data class ProfileShareState(
    val url: String,
    val username: String,
    val usernameIsMadeUp: Boolean,
    val parts: List<SharePart>,
    val searchEngines: Boolean,
    /** anyone | connections | none: how far "Who sees your city" lets the city go. */
    val cityLimit: String,
    val visitor: ProfilePage?,
    /** Null while the server's `PROFILE_LINKS` is off: no "Links for one purpose" section at all. */
    val linksEnabled: Boolean?,
    val links: List<ShareLink>,
    /** P6.2: the Work pieces a link can be given, and the line said before one kept narrower is saved. */
    val linkPieces: List<LinkPiece> = emptyList(),
    val linkPiecesNote: String? = null,
    /** v1.4: false while the profile is private: no link opens, and [linksNote] says why in Copy and Send's place. */
    val linksOpen: Boolean = true,
    val linksNote: String? = null,
    /** P2.5: the pieces a link shows, of the pieces on Work ("12 of your 18 pieces"); null before phase 2. */
    val workPieces: Pair<Int, Int>? = null,
    /** P2.5: "Let people name me on their work"; null where credits aren't served (no row). */
    val tiesEnabled: Boolean? = null,
    /** P3.2: "Let people write lines about me"; null where Known for isn't served (no row). */
    val knownForEnabled: Boolean? = null,
    /** P3.3: "Let people leave me a card"; null from a server without cards (no row). */
    val cardsEnabled: Boolean? = null,
    /** P4.5: "Let people shake hands with me"; null from a server without handshakes (no row). */
    val handshakesEnabled: Boolean? = null,
    /** P5.3: "Let people ask about my record"; null from a server without Ask the record (no row). */
    val askEnabled: Boolean? = null,
)

/** A link's page as its visitor gets it, or why it isn't there. */
sealed interface LinkPreviewState {
    data object Loading : LinkPreviewState

    data class Ready(
        val page: ProfilePage,
    ) : LinkPreviewState

    data object Failed : LinkPreviewState
}

sealed interface ProfileShareUiState {
    data object Loading : ProfileShareUiState

    data class Loaded(
        val share: ProfileShareState,
        /** A part being saved, so its switch waits. */
        val saving: Set<String> = emptySet(),
    ) : ProfileShareUiState

    data class Error(
        val message: String,
    ) : ProfileShareUiState
}

/**
 * The owner's share sheet (board 21, contract §6): reads `GET /api/profile-page/me/share`, saves each switch as it is
 * flipped (`PUT`, only that part), and keeps the page a visitor would see from the answer. A failed save puts back
 * what the server last said and says so in [saveError], as the web's `ShareSheet.tsx` `save()` does.
 */
@HiltViewModel
@Suppress("TooManyFunctions") // Each switch, part, distance and link of the sheet saves on its own.
class ProfileShareViewModel
    @Inject
    constructor(
        private val pages: ProfilePageRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<ProfileShareUiState>(ProfileShareUiState.Loading)
        val state: StateFlow<ProfileShareUiState> = _state.asStateFlow()

        private val _linkPreview = MutableStateFlow<LinkPreviewState?>(null)

        /** "See it as a visitor" for one link for one purpose. */
        val linkPreview: StateFlow<LinkPreviewState?> = _linkPreview.asStateFlow()

        private val _linkSaving = MutableStateFlow(false)

        /** A link is being made or changed: its sheet's buttons wait. */
        val linkSaving: StateFlow<Boolean> = _linkSaving.asStateFlow()

        /** Each part's setting when the sheet read it: switching a part off goes back there (never wider than it was). */
        private var openedWith: Map<String, String> = emptyMap()

        private val _notice = MutableStateFlow<String?>(null)

        /** A short line for the toast ("Link copied."). */
        val notice: StateFlow<String?> = _notice.asStateFlow()

        private val _saveError = MutableStateFlow<String?>(null)

        /**
         * The last save that failed, in the server's words or "Your change wasn't saved. Try again.": a red line in
         * place (the share sheet, and over Who sees what's tracks), cleared when the next save starts.
         */
        val saveError: StateFlow<String?> = _saveError.asStateFlow()

        /** What the server last said the sheet is: a failed save goes back to it, as on the web. */
        private var confirmed: ProfileShareState? = null

        fun load() {
            if (_state.value !is ProfileShareUiState.Loaded) _state.value = ProfileShareUiState.Loading
            _saveError.value = null
            viewModelScope.launch {
                when (val result = pages.share()) {
                    is NetworkResult.Success -> {
                        val share = map(result.data)
                        confirmed = share
                        openedWith = share.parts.associate { it.key to it.setting }
                        _state.value = ProfileShareUiState.Loaded(share)
                    }
                    is NetworkResult.Failure ->
                        if (_state.value !is ProfileShareUiState.Loaded) {
                            _state.value = ProfileShareUiState.Error("Couldn't load your link. Check your connection and try again.")
                        }
                }
            }
        }

        /**
         * Flips one part: on is anyone with the link; off goes back to the setting it had when the sheet opened, or to
         * people on Pantopus, so a switch never widens a part (as on iPhone).
         */
        fun setPart(
            key: String,
            on: Boolean,
        ) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            if (key in loaded.saving) return
            val setting = if (on) SharePart.ANYONE else openedWith[key]?.takeIf { it != SharePart.ANYONE } ?: SharePart.MEMBERS
            val before = loaded.share
            val after = before.copy(parts = before.parts.map { if (it.key == key) it.copy(setting = setting) else it })
            _state.value = loaded.copy(share = after, saving = loaded.saving + key)
            save(ProfileShareUpdateBody(parts = mapOf(key to setting)), key, before)
        }

        /** Picks waiting to be saved together (board 15: a quick run of picks along a track saves once). */
        private val pendingReach = linkedMapOf<String, String>()
        private var reachSave: Job? = null

        /**
         * Who sees what (board 15): [key] goes to [setting] (connections, a distance, or anyone). Picks save together
         * 450 ms after the last; a failed save goes back to what the server last said and says so.
         */
        fun setReach(
            key: String,
            setting: String,
        ) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            pendingReach[key] = setting
            _state.value = loaded.copy(share = loaded.share.withWaiting())
            reachSave?.cancel()
            reachSave =
                viewModelScope.launch {
                    delay(REACH_PAUSE_MS)
                    val parts = pendingReach.toMap()
                    pendingReach.clear()
                    (_state.value as? ProfileShareUiState.Loaded)?.let { _state.value = it.copy(saving = it.saving + REACH) }
                    _saveError.value = null
                    val result = pages.saveShare(ProfileShareUpdateBody(parts = parts))
                    val current = _state.value as? ProfileShareUiState.Loaded ?: return@launch
                    when (result) {
                        is NetworkResult.Success -> {
                            val saved = map(result.data)
                            confirmed = saved
                            // Switching a part off later goes back to its saved pick, a distance included; one the
                            // server refused never widens a part later.
                            openedWith = openedWith + parts.filterValues { it != SharePart.ANYONE }
                            _state.value = current.copy(share = saved.withWaiting(), saving = current.saving - REACH)
                        }
                        is NetworkResult.Failure -> {
                            _saveError.value = notSaved(result.error)
                            val back = confirmed ?: current.share
                            _state.value = current.copy(share = back.withWaiting(), saving = current.saving - REACH)
                        }
                    }
                }
        }

        /** The sheet with the picks still waiting to be saved laid over it, so a pick made meanwhile doesn't jump back. */
        private fun ProfileShareState.withWaiting(): ProfileShareState =
            if (pendingReach.isEmpty()) this else copy(parts = parts.map { p -> pendingReach[p.key]?.let { p.copy(setting = it) } ?: p })

        fun setSearchEngines(on: Boolean) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            if (SEARCH in loaded.saving) return
            val before = loaded.share
            _state.value = loaded.copy(share = before.copy(searchEngines = on), saving = loaded.saving + SEARCH)
            save(ProfileShareUpdateBody(searchEngines = on), SEARCH, before)
        }

        private fun save(
            body: ProfileShareUpdateBody,
            key: String,
            before: ProfileShareState,
        ) {
            _saveError.value = null
            viewModelScope.launch {
                val result = pages.saveShare(body)
                val current = _state.value as? ProfileShareUiState.Loaded ?: return@launch
                _state.value =
                    when (result) {
                        is NetworkResult.Success -> {
                            val saved = map(result.data)
                            confirmed = saved
                            current.copy(share = saved.withWaiting(), saving = current.saving - key)
                        }
                        is NetworkResult.Failure -> {
                            _saveError.value = notSaved(result.error)
                            current.copy(share = (confirmed ?: before).withWaiting(), saving = current.saving - key)
                        }
                    }
            }
        }

        /** Links for one purpose on or off for this person: off, none of their links open and none can be made. */

        /** "Let people name me on their work": off, nobody can ask this person and credits they signed stop showing. */
        fun setTiesEnabled(on: Boolean) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            if (TIES in loaded.saving) return
            val before = loaded.share
            _state.value = loaded.copy(share = before.copy(tiesEnabled = on), saving = loaded.saving + TIES)
            save(ProfileShareUpdateBody(tiesEnabled = on), TIES, before)
        }

        /** "Let people write lines about me": off, nobody can write, and shown lines stop showing. */
        fun setKnownForEnabled(on: Boolean) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            if (KNOWN_FOR in loaded.saving) return
            val before = loaded.share
            _state.value = loaded.copy(share = before.copy(knownForEnabled = on), saving = loaded.saving + KNOWN_FOR)
            save(ProfileShareUpdateBody(knownForEnabled = on), KNOWN_FOR, before)
        }

        /** "Let people leave me a card": off, nobody can leave one (the cards already left stay the person's). */
        fun setCardsEnabled(on: Boolean) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            if (CARDS in loaded.saving) return
            val before = loaded.share
            _state.value = loaded.copy(share = before.copy(cardsEnabled = on), saving = loaded.saving + CARDS)
            save(ProfileShareUpdateBody(cardsEnabled = on), CARDS, before)
        }

        /** "Let people shake hands with me": off, nobody can shake hands with this person and their handshakes stop showing. */
        fun setHandshakesEnabled(on: Boolean) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            if (HANDSHAKES in loaded.saving) return
            val before = loaded.share
            _state.value = loaded.copy(share = before.copy(handshakesEnabled = on), saving = loaded.saving + HANDSHAKES)
            save(ProfileShareUpdateBody(handshakesEnabled = on), HANDSHAKES, before)
        }

        /** "Let people ask about my record": off, nobody can ask Pantopus AI about this person's record. */
        fun setAskEnabled(on: Boolean) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            if (ASK in loaded.saving) return
            val before = loaded.share
            _state.value = loaded.copy(share = before.copy(askEnabled = on), saving = loaded.saving + ASK)
            save(ProfileShareUpdateBody(askEnabled = on), ASK, before)
        }

        fun setLinksEnabled(on: Boolean) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            if (LINKS in loaded.saving) return
            val before = loaded.share
            _state.value = loaded.copy(share = before.copy(linksEnabled = on), saving = loaded.saving + LINKS)
            save(ProfileShareUpdateBody(linksEnabled = on), LINKS, before)
        }

        /** Makes a link for one purpose; [onMade] gets it so its sheet can offer Copy link at once. */
        fun createLink(
            name: String,
            parts: Map<String, Boolean>,
            pieces: List<String>?,
            endsOn: LocalDate?,
            onMade: (ShareLink) -> Unit,
        ) {
            if (_linkSaving.value) return
            _linkSaving.value = true
            viewModelScope.launch {
                val result = pages.createLink(ProfileShareLinkCreateBody(name.trim(), parts, endsOn?.toString(), pieces))
                _linkSaving.value = false
                when (result) {
                    is NetworkResult.Success ->
                        mapLink(result.data)?.let { link ->
                            replaceLink(link, first = true)
                            onMade(link)
                        }
                    is NetworkResult.Failure -> _notice.value = result.error.message.ifBlank { "Your link wasn't made. Try again." }
                }
            }
        }

        /** Changes one link: its name, a part, its end, or switches it off or on. */
        fun updateLink(
            id: String,
            name: String? = null,
            parts: Map<String, Boolean>? = null,
            endsOn: LocalDate? = null,
            clearEnd: Boolean = false,
            switchedOff: Boolean? = null,
        ) {
            if (_linkSaving.value) return
            _linkSaving.value = true
            viewModelScope.launch {
                val result = pages.updateLink(id, name, parts, endsOn?.toString(), clearEnd, switchedOff)
                _linkSaving.value = false
                when (result) {
                    is NetworkResult.Success -> mapLink(result.data)?.let { replaceLink(it, first = false) }
                    is NetworkResult.Failure -> _notice.value = result.error.message.ifBlank { "Not saved. Try again." }
                }
            }
        }

        /** P6.1: the Work pieces a link shows; null, every piece it may show. */
        fun setLinkPieces(
            id: String,
            pieces: List<String>?,
        ) {
            if (_linkSaving.value) return
            _linkSaving.value = true
            viewModelScope.launch {
                val result = pages.setLinkPieces(id, pieces)
                _linkSaving.value = false
                when (result) {
                    is NetworkResult.Success -> {
                        mapLink(result.data)?.let { replaceLink(it, first = false) }
                        _notice.value = "Pieces saved."
                    }
                    is NetworkResult.Failure -> _notice.value = result.error.message.ifBlank { "Not saved. Try again." }
                }
            }
        }

        fun deleteLink(
            id: String,
            onDeleted: () -> Unit,
        ) {
            if (_linkSaving.value) return
            _linkSaving.value = true
            viewModelScope.launch {
                val result = pages.deleteLink(id)
                _linkSaving.value = false
                when (result) {
                    is NetworkResult.Success -> {
                        val loaded = _state.value as? ProfileShareUiState.Loaded
                        if (loaded != null) {
                            _state.value = loaded.copy(share = loaded.share.copy(links = loaded.share.links.filterNot { it.id == id }))
                        }
                        _notice.value = "Link deleted."
                        onDeleted()
                    }
                    is NetworkResult.Failure -> _notice.value = "Not deleted. Try again."
                }
            }
        }

        /** The page this link opens, as its visitor gets it. */
        fun previewLink(link: ShareLink) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            val key = link.key ?: return
            _linkPreview.value = LinkPreviewState.Loading
            viewModelScope.launch {
                _linkPreview.value =
                    when (val result = pages.pageByKey(loaded.share.username, key)) {
                        is NetworkResult.Success -> LinkPreviewState.Ready(result.data)
                        is NetworkResult.Failure -> LinkPreviewState.Failed
                    }
            }
        }

        fun endLinkPreview() {
            _linkPreview.value = null
        }

        private fun replaceLink(
            link: ShareLink,
            first: Boolean,
        ) {
            val loaded = _state.value as? ProfileShareUiState.Loaded ?: return
            val others = loaded.share.links.filterNot { it.id == link.id }
            val links =
                if (first) {
                    listOf(link) + others
                } else {
                    loaded.share.links.map { if (it.id == link.id) link else it }
                }
            _state.value = loaded.copy(share = loaded.share.copy(links = links))
        }

        fun say(message: String) {
            _notice.value = message
        }

        fun clearNotice() {
            _notice.value = null
        }

        private fun map(dto: ProfileShareDto): ProfileShareState =
            ProfileShareState(
                url = dto.url.orEmpty(),
                username = dto.username.orEmpty(),
                usernameIsMadeUp = dto.usernameIsMadeUp == true,
                parts =
                    dto.parts.orEmpty().mapNotNull { part ->
                        val key = part.key?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                        SharePart(
                            key = key,
                            setting = part.setting ?: SharePart.MEMBERS,
                            hasContent = part.hasContent != false,
                            choices = part.choices?.takeIf { it.isNotEmpty() },
                        )
                    },
                searchEngines = dto.searchEngines == true,
                cityLimit = dto.cityLimit ?: "connections",
                visitor = pages.visitorPage(dto),
                linksEnabled = dto.linksEnabled,
                linksOpen = dto.linksOpen != false,
                linksNote = dto.linksNote?.takeIf { it.isNotBlank() },
                links = dto.links.orEmpty().mapNotNull(::mapLink),
                linkPieces = dto.linkPieces.orEmpty().mapNotNull(::mapLinkPiece),
                linkPiecesNote = dto.linkPiecesNote?.takeIf { it.isNotBlank() },
                tiesEnabled = dto.tiesEnabled,
                knownForEnabled = dto.knownForEnabled,
                cardsEnabled = dto.cardsEnabled,
                handshakesEnabled = dto.handshakesEnabled,
                askEnabled = dto.askEnabled,
                workPieces =
                    dto.workPieces?.let { counts ->
                        val total = counts.total ?: return@let null
                        (counts.shown ?: 0) to total
                    }?.takeIf { it.second > 0 },
            )

        private fun mapLinkPiece(dto: ProfileLinkPieceDto): LinkPiece? {
            val id = dto.id?.takeIf { it.isNotBlank() } ?: return null
            return LinkPiece(
                id = id,
                title = dto.title?.takeIf { it.isNotBlank() } ?: return null,
                kind = dto.kind,
                year = dto.year,
                coverUrl = dto.coverUrl,
                narrower = dto.audience != null && dto.audience != SharePart.ANYONE,
                with = dto.with,
                canShow = dto.canShow == true,
                note = dto.note?.takeIf { it.isNotBlank() },
            )
        }

        private fun mapLink(dto: ProfileShareLinkDto): ShareLink? {
            val id = dto.id?.takeIf { it.isNotBlank() } ?: return null
            return ShareLink(
                id = id,
                name = dto.name?.takeIf { it.isNotBlank() } ?: "A link",
                key = dto.url?.substringAfter("/v/", "")?.substringBefore('?')?.takeIf { it.isNotBlank() },
                parts = dto.parts.orEmpty(),
                pieces = dto.pieces,
                endsOn = dto.endsOn?.let { runCatching { LocalDate.parse(it.take(DAY_CHARS)) }.getOrNull() },
                switchedOff = dto.switchedOff == true,
                live = dto.live != false,
                opens = dto.opens ?: 0,
                lastOpenedOn = dto.lastOpenedOn?.let { runCatching { LocalDate.parse(it.take(DAY_CHARS)) }.getOrNull() },
            )
        }

        private companion object {
            const val SEARCH = "search_engines"
            const val LINKS = "links_enabled"
            const val TIES = "ties_enabled"
            const val KNOWN_FOR = "known_for_enabled"
            const val CARDS = "cards_enabled"
            const val HANDSHAKES = "handshakes_enabled"
            const val ASK = "ask_enabled"

            /** Who sees what's picks, saved together. */
            const val REACH = "reach"
            const val REACH_PAUSE_MS = 450L
            const val DAY_CHARS = 10
        }
    }

/** The web's words for a save that failed: the server's own reason when it gave one a person can read. */
private fun notSaved(error: NetworkError): String =
    when (error) {
        is NetworkError.ClientError -> NetworkError.ClientError.friendlyClientMessage(error.body)
        is NetworkError.Forbidden -> error.reason
        else -> null
    } ?: "Your change wasn't saved. Try again."
