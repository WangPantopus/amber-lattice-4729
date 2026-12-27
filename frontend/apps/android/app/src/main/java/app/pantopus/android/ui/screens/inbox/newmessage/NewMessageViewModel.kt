@file:Suppress("MagicNumber", "PackageNaming", "TooManyFunctions", "LongMethod", "CyclomaticComplexMethod")

package app.pantopus.android.ui.screens.inbox.newmessage

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.pantopus.android.core.identity.MadeUpUsername
import app.pantopus.android.core.search.TypedWords
import app.pantopus.android.data.api.models.chats.UnifiedConversationDto
import app.pantopus.android.data.api.models.relationships.RelationshipDto
import app.pantopus.android.data.api.models.relationships.RelationshipUserDto
import app.pantopus.android.data.api.models.users.UserSearchResultDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.chats.ChatRepository
import app.pantopus.android.data.chats.GroupChatRepository
import app.pantopus.android.data.profile.ProfileRepository
import app.pantopus.android.data.relationships.RelationshipsRepository
import app.pantopus.android.ui.theme.PantopusIcon
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import timber.log.Timber
import java.time.Duration
import java.time.Instant
import javax.inject.Inject

/**
 * Backs the New Message contact picker (T6.6b P25). Three sections
 * surface separate data sources:
 *
 * - Connections — `GET /api/relationships?status=accepted` (same source
 *   as the Connections center).
 * - Recent — derived from `GET /api/chat/unified-conversations` (DM
 *   peers, top 10 by `lastMessageAt`).
 * - People — search-driven via `GET /api/users/search?q=…` when
 *   the search query reaches the backend's 2-character minimum. With
 *   no query the section is hidden; Connections + Recent stay visible.
 * - Groups — only for Today's "Send in a chat" ([includesGroups]):
 *   recent group and household chats from the same unified read.
 *
 * Tapping a row exposes the selection via [destination]; the host
 * collects it once, pops the picker, and pushes the chat-conversation
 * route in `person(otherUserId)` mode.
 */
@HiltViewModel
class NewMessageViewModel
    @Inject
    constructor(
        private val relationshipsRepo: RelationshipsRepository,
        private val chatRepo: ChatRepository,
        private val profileRepo: ProfileRepository,
        private val groupChats: GroupChatRepository,
    ) : ViewModel() {
        private val _state = MutableStateFlow<NewMessageUiState>(NewMessageUiState.Loading)
        val state: StateFlow<NewMessageUiState> = _state.asStateFlow()

        private val _searchText = MutableStateFlow("")
        val searchText: StateFlow<String> = _searchText.asStateFlow()

        /** Emits the routing payload when a row is tapped. The host
         *  consumes via [consumeDestination] after navigation. */
        private val _destination = MutableStateFlow<NewMessageDestination?>(null)
        val destination: StateFlow<NewMessageDestination?> = _destination.asStateFlow()

        val emptyHeadline: String = "Search for someone to message"
        val emptyBody: String =
            "Find people by name or username, " +
                "or invite someone who isn't on Pantopus yet."
        val emptySearchHints: List<String> = listOf("A person's name", "A username", "A local business")

        private var accepted: List<RelationshipDto> = emptyList()
        private var recents: List<UnifiedConversationDto> = emptyList()
        private var groups: List<UnifiedConversationDto> = emptyList()

        /** Today's "Send in a chat" can send to a group chat too; set before the first load. */
        var includesGroups: Boolean = false

        /**
         * Only the person's connections, filtered by the search text (no recent chats, no people search). A Support
         * Train invitation takes only someone the organizer knows; set before the first load.
         */
        var connectionsOnly: Boolean = false
        private var verifiedResults: List<UserSearchResultDto> = emptyList()
        private var loadedOnce: Boolean = false
        private var loading = false
        private var searchJob: Job? = null
        private var searchSequence: Int = 0
        private var searchFailed: Boolean = false
        private val _isSearching = MutableStateFlow(false)
        val isSearching: StateFlow<Boolean> = _isSearching.asStateFlow()

        private val _mayStartGroup = MutableStateFlow(false)

        /** Whether this person may start a group chat (`group_chats`). */
        val mayStartGroup: StateFlow<Boolean> = _mayStartGroup.asStateFlow()

        fun checkGroups() {
            viewModelScope.launch { _mayStartGroup.value = groupChats.mayStart() }
        }

        fun load() = read(force = false)

        fun refresh() = read(force = true)

        private fun read(force: Boolean) {
            if (loading) return
            if (!loadedOnce) {
                val connections = relationshipsRepo.acceptedCopy().data
                val chats = chatRepo.conversationsCopy()
                if (connections != null || chats != null) {
                    accepted = connections?.relationships.orEmpty()
                    recents = chats?.conversations.orEmpty().filter { (it.type ?: "conversation") == "conversation" }.take(10)
                    groups = groupChats(chats?.conversations.orEmpty())
                    loadedOnce = true
                    rebuild()
                } else {
                    _state.value = NewMessageUiState.Loading
                }
            }
            loading = true
            viewModelScope.launch {
                try {
                    fetchInitial(force)
                } finally {
                    loading = false
                }
            }
        }

        fun updateSearch(value: String) {
            val text = value.take(100)
            if (_searchText.value == text) return
            val previous = normalizedSearch()
            _searchText.value = text
            if (normalizedSearch() == previous) return
            scheduleSearch()
        }

        fun clearSearch() = updateSearch("")

        /** Runs the failed people search again for the same text. */
        fun retrySearch() {
            scheduleSearch()
        }

        fun tapRow(row: NewMessageContactRow) {
            _destination.value =
                NewMessageDestination(
                    userId = row.userId,
                    displayName = row.name,
                    initials = row.initials,
                    verified = row.verified,
                    locality = row.locality,
                    avatarUrl = row.avatarUrl,
                    roomId = row.roomId,
                )
        }

        fun consumeDestination() {
            _destination.value = null
        }

        // MARK: - Fetch

        private suspend fun fetchInitial(force: Boolean) {
            val connectionsDeferred =
                viewModelScope.async { relationshipsRepo.accepted(force = force) }
            val recentsDeferred =
                viewModelScope.async { chatRepo.unifiedConversations(limit = 50, force = force) }
            val connectionsRes = connectionsDeferred.await()
            val recentsRes = recentsDeferred.await()
            val connectionsOk =
                when (connectionsRes) {
                    is NetworkResult.Success -> {
                        accepted = connectionsRes.data.relationships
                        true
                    }
                    is NetworkResult.Failure -> {
                        if (accessEnded(connectionsRes.error)) accepted = emptyList()
                        Timber.w("NewMessage connections fetch failed: %s", connectionsRes.error)
                        false
                    }
                }
            val recentsOk =
                when (recentsRes) {
                    is NetworkResult.Success -> {
                        recents =
                            recentsRes.data.conversations
                                .filter { (it.type ?: "conversation") == "conversation" }
                                .take(10)
                        groups = groupChats(recentsRes.data.conversations)
                        true
                    }
                    is NetworkResult.Failure -> {
                        if (accessEnded(recentsRes.error)) {
                            recents = emptyList()
                            groups = emptyList()
                        }
                        Timber.w("NewMessage recents fetch failed: %s", recentsRes.error)
                        false
                    }
                }
            // An active search still has People results to show.
            val nothingToShow = accepted.isEmpty() && recents.isEmpty() && normalizedSearch().isEmpty()
            if (!connectionsOk && !recentsOk && nothingToShow) {
                _state.value = NewMessageUiState.Error("Couldn't load contacts. Try again.")
                return
            }
            loadedOnce = true
            rebuild()
        }

        private fun accessEnded(error: NetworkError): Boolean =
            error is NetworkError.Forbidden || error == NetworkError.NotFound || error == NetworkError.Unauthorized

        // MARK: - Search

        private fun scheduleSearch() {
            searchSequence += 1
            searchJob?.cancel()
            val trimmed = normalizedSearch()
            searchFailed = false
            _isSearching.value = trimmed.length >= 2 && !connectionsOnly
            // The people found for the letters before stay until the new answer comes, so the list doesn't blink.
            if (!_isSearching.value) verifiedResults = emptyList()
            rebuild()
            if (!_isSearching.value) return
            val seq = searchSequence
            searchJob =
                viewModelScope.launch {
                    delay(280)
                    runSearch(trimmed, seq)
                }
        }

        private suspend fun runSearch(
            query: String,
            sequence: Int,
        ) {
            val result = profileRepo.search(query = query, limit = 20)
            if (sequence != searchSequence) return
            _isSearching.value = false
            when (result) {
                is NetworkResult.Success -> {
                    verifiedResults = result.data.users
                    searchFailed = false
                    rebuild()
                }
                is NetworkResult.Failure -> {
                    Timber.w("User search failed: %s", result.error)
                    verifiedResults = emptyList()
                    searchFailed = true
                    rebuild()
                }
            }
        }

        // MARK: - Projection

        private fun rebuild() {
            val connectionsSection = makeConnectionsSection()
            if (connectionsOnly) {
                _state.value =
                    when {
                        connectionsSection.rows.isNotEmpty() -> NewMessageUiState.Loaded(listOf(connectionsSection))
                        normalizedSearch().isEmpty() -> NewMessageUiState.Empty
                        else -> NewMessageUiState.Loaded(emptyList())
                    }
                return
            }
            val recentSection = makeRecentSection(excluding = connectionsSection.rows.map { it.userId }.toSet())
            val groupsSection = makeGroupsSection()
            val allVerifiedSection =
                makeAllVerifiedSection(
                    excluding =
                        (connectionsSection.rows + recentSection.rows)
                            .map { it.userId }
                            .toSet(),
                )

            val sections =
                buildList {
                    if (connectionsSection.rows.isNotEmpty()) add(connectionsSection)
                    if (recentSection.rows.isNotEmpty()) add(recentSection)
                    if (groupsSection.rows.isNotEmpty()) add(groupsSection)
                    if (allVerifiedSection.rows.isNotEmpty()) add(allVerifiedSection)
                }

            val queryActive = _searchText.value.trim().isNotEmpty()
            if (sections.isEmpty()) {
                _state.value =
                    when {
                        !queryActive -> NewMessageUiState.Empty
                        searchFailed -> NewMessageUiState.SearchFailed
                        else -> NewMessageUiState.Loaded(emptyList())
                    }
                return
            }
            _state.value = NewMessageUiState.Loaded(sections, searchFailed = searchFailed)
        }

        private fun makeConnectionsSection(): NewMessageSection {
            val typed = TypedWords(normalizedSearch())
            val filtered = accepted.filter { rel -> typed.foundIn(searchable(rel.otherUser)) }
            val rows = filtered.map { rowForConnection(it) }
            return NewMessageSection(id = NewMessageSectionId.Connections, label = "Connections", rows = rows)
        }

        private fun makeRecentSection(excluding: Set<String>): NewMessageSection {
            val typed = TypedWords(normalizedSearch())
            val filtered =
                recents.filter { dto ->
                    val uid = dto.otherParticipantId ?: return@filter false
                    if (uid in excluding) return@filter false
                    typed.foundIn(dto.otherParticipantName ?: dto.otherParticipantIdentity?.displayName)
                }
            val rows = filtered.mapNotNull { rowForRecent(it) }
            return NewMessageSection(id = NewMessageSectionId.Recent, label = "Recent", rows = rows)
        }

        private fun makeGroupsSection(): NewMessageSection {
            val typed = TypedWords(normalizedSearch())
            val rows =
                groups
                    .filter { typed.foundIn(it.roomName) }
                    .mapNotNull { rowForGroup(it) }
            return NewMessageSection(id = NewMessageSectionId.Groups, label = "Groups", rows = rows)
        }

        /** The chats with several people: a group's and a household's (not a plan's or a Support Train's). */
        private fun groupChats(conversations: List<UnifiedConversationDto>): List<UnifiedConversationDto> =
            if (includesGroups) {
                conversations.filter { it.type == "room" && it.roomType in setOf("group", "home") && it.isActive != false }.take(10)
            } else {
                emptyList()
            }

        private fun makeAllVerifiedSection(excluding: Set<String>): NewMessageSection {
            if (normalizedSearch().isEmpty()) {
                return NewMessageSection(id = NewMessageSectionId.AllVerified, label = "People", rows = emptyList())
            }
            val filtered = verifiedResults.filter { it.id !in excluding }
            val rows = filtered.map { rowForVerified(it) }
            return NewMessageSection(id = NewMessageSectionId.AllVerified, label = "People", rows = rows)
        }

        private fun normalizedSearch(): String = _searchText.value.trim().trimStart('@').lowercase()

        // MARK: - Row mapping (pure projections, internal for tests)

        internal fun rowForConnection(rel: RelationshipDto): NewMessageContactRow {
            val user = rel.otherUser
            val displayName = displayName(user) ?: "Member"
            val initials = initialsFrom(displayName)
            val raw = rel.acceptedAt ?: rel.createdAt
            val sub = formatRelative(raw)?.let { "Connected $it" }
            val subIcon = if (sub != null) PantopusIcon.UserPlus else null
            return NewMessageContactRow(
                id = "connection_${rel.id}",
                userId = user?.id ?: rel.id,
                name = displayName,
                initials = initials,
                locality = localityText(user),
                sub = sub,
                subIcon = subIcon,
                // Relationship rows carry no verification, so no badge.
                verified = false,
                identity = NewMessageIdentityBadge.Personal,
                avatarUrl = user?.profilePictureUrl?.takeIf { it.isNotBlank() },
            )
        }

        internal fun rowForRecent(dto: UnifiedConversationDto): NewMessageContactRow? {
            val userId = dto.otherParticipantId ?: return null
            val displayName =
                (
                    dto.otherParticipantName?.takeIf { it.isNotEmpty() }
                        ?: dto.otherParticipantIdentity?.displayName?.takeIf { it.isNotEmpty() }
                )
                    ?: "Pantopus user"
            val initials = initialsFrom(displayName)
            val verified = dto.otherParticipantIdentity?.isVerified == true
            val identityKind = dto.otherParticipantIdentity?.identityKind
            val identity =
                when (identityKind) {
                    "business" -> NewMessageIdentityBadge.Business
                    "home" -> NewMessageIdentityBadge.Home
                    else -> NewMessageIdentityBadge.Personal
                }
            val locality = if (verified) "Verified home" else null
            val sub = formatRelative(dto.lastMessageAt)?.let { "Last chat $it" } ?: "Last chat recently"
            return NewMessageContactRow(
                id = "recent_$userId",
                userId = userId,
                name = displayName,
                initials = initials,
                locality = locality,
                sub = sub,
                subIcon = PantopusIcon.MessageCircle,
                verified = verified,
                identity = identity,
                avatarUrl = dto.otherParticipantAvatar?.takeIf { it.isNotBlank() },
            )
        }

        internal fun rowForGroup(dto: UnifiedConversationDto): NewMessageContactRow? {
            val roomId = dto.id ?: return null
            val name = dto.roomName?.takeIf { it.isNotEmpty() } ?: "Group chat"
            return NewMessageContactRow(
                id = "group_$roomId",
                userId = roomId,
                name = name,
                initials = initialsFrom(name),
                locality = null,
                sub = formatRelative(dto.lastMessageAt)?.let { "Last chat $it" } ?: "Last chat recently",
                subIcon = PantopusIcon.Users,
                verified = false,
                identity = NewMessageIdentityBadge.Personal,
                roomId = roomId,
            )
        }

        internal fun rowForVerified(dto: UserSearchResultDto): NewMessageContactRow {
            val displayName =
                (dto.name?.takeIf { it.isNotEmpty() } ?: MadeUpUsername.chosen(dto.username))
                    ?: "Member"
            val initials = initialsFrom(displayName)
            val identity =
                if (dto.accountType == "business") NewMessageIdentityBadge.Business else NewMessageIdentityBadge.Personal
            return NewMessageContactRow(
                id = "verified_${dto.id}",
                userId = dto.id,
                name = displayName,
                initials = initials,
                locality = searchLocality(dto),
                sub = null,
                subIcon = null,
                // Search results carry no verification, so no badge.
                verified = false,
                identity = identity,
                avatarUrl = dto.profilePicture?.takeIf { it.isNotBlank() },
            )
        }

        // MARK: - Helpers

        private fun displayName(user: RelationshipUserDto?): String? {
            if (user == null) return null
            user.name?.takeIf { it.isNotEmpty() }?.let { return it }
            val first = user.firstName?.takeIf { it.isNotEmpty() }
            val last = user.lastName?.takeIf { it.isNotEmpty() }
            return when {
                first != null && last != null -> "$first $last"
                first != null -> first
                else -> user.username?.takeIf { it.isNotEmpty() }
            }
        }

        private fun localityText(user: RelationshipUserDto?): String? {
            if (user == null) return null
            val city = (user.city ?: "").trim()
            val state = (user.state ?: "").trim()
            return when {
                city.isNotEmpty() && state.isNotEmpty() -> "$city, $state"
                city.isNotEmpty() -> city
                state.isNotEmpty() -> state
                else -> null
            }
        }

        private fun searchLocality(dto: UserSearchResultDto): String? {
            val city = (dto.city ?: "").trim()
            val state = (dto.state ?: "").trim()
            return when {
                city.isNotEmpty() && state.isNotEmpty() -> "$city, $state"
                city.isNotEmpty() -> city
                state.isNotEmpty() -> state
                else -> null
            }
        }

        private fun initialsFrom(name: String): String {
            val parts = name.split(" ").take(2)
            val result = parts.mapNotNull { it.firstOrNull()?.toString() }.joinToString("").uppercase()
            return result.ifEmpty { "?" }
        }

        private fun searchable(user: RelationshipUserDto?): String {
            if (user == null) return ""
            return listOfNotNull(displayName(user), user.username, user.city, user.state).joinToString(" ")
        }

        private fun formatRelative(raw: String?): String? {
            if (raw.isNullOrEmpty()) return null
            val instant =
                runCatching { Instant.parse(raw) }
                    .getOrNull()
                    ?: return null
            val seconds = Duration.between(instant, Instant.now()).seconds
            return when {
                seconds < 60 -> "just now"
                seconds < 3600 -> "${seconds / 60}m ago"
                seconds < 86_400 -> "${seconds / 3600}h ago"
                seconds < 7 * 86_400 -> "${seconds / 86_400}d ago"
                seconds < 30 * 86_400 -> "${seconds / (7 * 86_400)}w ago"
                else -> "${seconds / (30 * 86_400)}mo ago"
            }
        }
    }
