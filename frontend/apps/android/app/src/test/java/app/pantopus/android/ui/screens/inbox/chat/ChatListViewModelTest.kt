@file:Suppress("MagicNumber", "PackageNaming", "LongMethod")

package app.pantopus.android.ui.screens.inbox.chat

import app.pantopus.android.data.api.models.chats.ChatHiddenBody
import app.pantopus.android.data.api.models.chats.ChatNotificationPreferencesResponse
import app.pantopus.android.data.api.models.chats.ChatOtherIdentity
import app.pantopus.android.data.api.models.chats.ChatTopic
import app.pantopus.android.data.api.models.chats.UnifiedConversationDto
import app.pantopus.android.data.api.models.chats.UnifiedConversationsResponse
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.chats.ChatBadgeCoordinator
import app.pantopus.android.data.chats.ChatConversationPreferences
import app.pantopus.android.data.chats.ChatRepository
import app.pantopus.android.data.chats.ChatUnreadBadgeMath
import app.pantopus.android.data.realtime.SocketManager
import app.pantopus.android.data.store.Stored
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ChatListViewModelTest {
    private val repo: ChatRepository = mockk()
    private val socket: SocketManager = mockk()
    private val preferences: ChatConversationPreferences = mockk(relaxed = true)
    private val badgeCoordinator = ChatBadgeCoordinator()
    private var hiddenKeys = mutableSetOf<String>()
    private var mutedKeys = mutableSetOf<String>()

    @Before fun setUp() {
        every { repo.conversationsCopy() } returns null
        Dispatchers.setMain(UnconfinedTestDispatcher())
        every { socket.eventsOf(any()) } returns emptyFlow()
        hiddenKeys = mutableSetOf()
        mutedKeys = mutableSetOf()
        every { preferences.hiddenKeys() } answers { hiddenKeys }
        every { preferences.mutedKeys() } answers { mutedKeys }
        every { preferences.hide(any(), any()) } answers {
            hiddenKeys.add(firstArg())
        }
        every { preferences.unhide(any()) } answers {
            hiddenKeys.removeAll(firstArg<List<String>>().toSet())
        }
        every { preferences.shouldAutoUnhide(any(), any()) } answers {
            val key = firstArg<String>()
            val unread = secondArg<Int>()
            key in hiddenKeys && unread > 2
        }
        // The phone mirrors the server's answer for each mute (ChatConversationPreferences.syncMuted).
        every { preferences.syncMuted(any()) } answers {
            firstArg<Map<String, Boolean>>().forEach { (key, muted) -> if (muted) mutedKeys.add(key) else mutedKeys.remove(key) }
        }
        every { preferences.toggleMute(any()) } answers {
            val key = firstArg<String>()
            if (mutedKeys.contains(key)) {
                mutedKeys.remove(key)
                false
            } else {
                mutedKeys.add(key)
                true
            }
        }
    }

    @After fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun direct(unread: Int = 2): UnifiedConversationDto =
        UnifiedConversationDto(
            type = "conversation",
            otherParticipantId = "u1",
            otherParticipantName = "Marcus R.",
            otherParticipantAvatar = null,
            otherParticipantIdentity =
                ChatOtherIdentity(
                    id = "u1",
                    displayName = "Marcus R.",
                    avatarUrl = null,
                    identityKind = "personal",
                    verified = true,
                ),
            roomIds = listOf("r1"),
            topics = listOf(ChatTopic(id = "t1", topicType = "gig", title = "Shelves")),
            totalUnread = unread,
            lastMessageAt = "2026-04-20T10:00:00Z",
            lastMessagePreview = "Can you start at 9?",
        )

    private fun business(): UnifiedConversationDto =
        UnifiedConversationDto(
            type = "conversation",
            otherParticipantId = "b1",
            otherParticipantName = "Dahlia's Petals",
            otherParticipantIdentity =
                ChatOtherIdentity(
                    id = "b1",
                    displayName = "Dahlia's Petals",
                    identityKind = "business",
                    verified = true,
                ),
            totalUnread = 1,
            lastMessageAt = "2026-04-20T09:00:00Z",
            lastMessagePreview = "On the porch.",
        )

    private fun group(): UnifiedConversationDto =
        UnifiedConversationDto(
            type = "room",
            id = "g1",
            roomType = "group",
            roomName = "Rose Court Block",
            totalUnread = 0,
            lastMessageAt = "2026-04-19T12:00:00Z",
            lastMessagePreview = "I'll grab the chairs",
        )

    @Test fun load_produces_loaded_with_ai_row_pinned() =
        runTest {
            coEvery { repo.conversationsStored(any()) } returns
                Stored(
                    UnifiedConversationsResponse(
                        conversations = listOf(direct(), business(), group()),
                        total = 3,
                        totalUnread = 3,
                    ),
                    fetchedAt = System.currentTimeMillis(),
                )
            val vm = ChatListViewModel(repo, socket, preferences, badgeCoordinator)
            vm.load()
            val loaded = vm.state.value as ChatListUiState.Loaded
            assertEquals("ai_assistant", loaded.rows.first().id)
            assertEquals(4, loaded.rows.size)
            val marcus = loaded.rows.first { it.id == "u1" }
            assertEquals(2, marcus.unread)
            assertTrue(marcus.verified)
            assertNull(marcus.identityChip)
            assertTrue(marcus.topicKinds.contains("gig"))
            // Per-row topic pills plumb title + type from the DTO.
            assertEquals(listOf(ConversationRowTopic(title = "Shelves", topicType = "gig")), marcus.topics)
            val biz = loaded.rows.first { it.id == "b1" }
            assertEquals(ConversationIdentityChip.Business, biz.identityChip)
        }

    @Test fun load_empty_transitions_empty() =
        runTest {
            coEvery { repo.conversationsStored(any()) } returns
                Stored(UnifiedConversationsResponse(emptyList(), 0, 0), fetchedAt = System.currentTimeMillis())
            val vm = ChatListViewModel(repo, socket, preferences, badgeCoordinator)
            vm.load()
            assertTrue(vm.state.value is ChatListUiState.Empty)
        }

    @Test fun load_failure_transitions_error() =
        runTest {
            coEvery { repo.conversationsStored(any()) } returns
                Stored(failure = NetworkError.Server(500, null))
            val vm = ChatListViewModel(repo, socket, preferences, badgeCoordinator)
            vm.load()
            assertTrue(vm.state.value is ChatListUiState.Error)
        }

    @Test fun select_filter_filters_without_refetch() =
        runTest {
            coEvery { repo.conversationsStored(any()) } returns
                Stored(
                    UnifiedConversationsResponse(listOf(direct(), business(), group()), 3, 3),
                    fetchedAt = System.currentTimeMillis(),
                )
            val vm = ChatListViewModel(repo, socket, preferences, badgeCoordinator)
            vm.load()
            vm.selectFilter(ChatFilter.Gigs)
            val loaded = vm.state.value as ChatListUiState.Loaded
            assertEquals(2, loaded.rows.size)
            assertTrue(loaded.rows.any { it.id == "u1" })
            assertTrue(loaded.rows.none { it.id == "b1" })
        }

    @Test fun hide_conversation_removes_row_from_list() =
        runTest {
            coEvery { repo.conversationsStored(any()) } returns
                Stored(
                    UnifiedConversationsResponse(listOf(direct(), business(), group()), 3, 3),
                    fetchedAt = System.currentTimeMillis(),
                )
            val vm = ChatListViewModel(repo, socket, preferences, badgeCoordinator)
            // The server keeps it out from here on (PUT /api/chat/conversations/:otherUserId/hidden).
            coEvery { repo.setConversationHidden("u1", true) } answers {
                coEvery { repo.conversationsStored(any()) } returns
                    Stored(UnifiedConversationsResponse(listOf(business(), group()), 2, 2), fetchedAt = System.currentTimeMillis())
                NetworkResult.Success(ChatHiddenBody(hidden = true))
            }
            vm.load()
            vm.hideConversation("person:u1")
            coVerify { repo.setConversationHidden("u1", true) }
            val loaded = vm.state.value as ChatListUiState.Loaded
            assertTrue(loaded.rows.none { it.id == "u1" })
        }

    @Test fun mute_conversation_excludes_unread_from_filter_badge() =
        runTest {
            coEvery { repo.conversationsStored(any()) } returns
                Stored(
                    UnifiedConversationsResponse(listOf(direct(), business(), group()), 3, 3),
                    fetchedAt = System.currentTimeMillis(),
                )
            // A mute is the server's: the request turns this person's notifications off and its answer is mirrored.
            coEvery { repo.setConversationNotifications("u1", false) } returns
                NetworkResult.Success(ChatNotificationPreferencesResponse(notificationsEnabled = false))
            val vm = ChatListViewModel(repo, socket, preferences, badgeCoordinator)
            vm.load()
            vm.toggleMute("person:u1")
            coVerify(exactly = 1) { repo.setConversationNotifications("u1", false) }
            verify(exactly = 0) { preferences.toggleMute(any()) }
            assertTrue((vm.state.value as ChatListUiState.Loaded).rows.first { it.id == "u1" }.isMuted)
            assertEquals(
                ChatUnreadBadgeMath.adjustedTotal(3, (vm.state.value as ChatListUiState.Loaded).rows, setOf("person:u1")),
                vm.unreadByFilter.value[ChatFilter.Unread],
            )
        }

    @Test fun hidden_conversation_auto_unhides_when_unread_arrives() =
        runTest {
            coEvery { repo.conversationsStored(any()) } returns
                Stored(
                    UnifiedConversationsResponse(listOf(group(), direct(), business()), 3, 3),
                    fetchedAt = System.currentTimeMillis(),
                )
            val vm = ChatListViewModel(repo, socket, preferences, badgeCoordinator)
            // The server couldn't be told: hidden on this phone alone, as a group's chat is.
            coEvery { repo.setConversationHidden("u1", true) } returns NetworkResult.Failure(NetworkError.Server(500, null))
            vm.load()
            vm.hideConversation("person:u1")
            coEvery { repo.conversationsStored(any()) } returns
                Stored(
                    UnifiedConversationsResponse(listOf(direct(unread = 4), business(), group()), 3, 7),
                    fetchedAt = System.currentTimeMillis(),
                )
            vm.refresh()
            val loaded = vm.state.value as ChatListUiState.Loaded
            assertTrue(loaded.rows.any { it.id == "u1" })
        }
}
