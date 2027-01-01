@file:Suppress("MagicNumber", "LongMethod", "PackageNaming", "TooManyFunctions")

package app.pantopus.android.ui.screens.posts

import androidx.lifecycle.SavedStateHandle
import app.pantopus.android.data.api.models.posts.PostCommentCreateResponse
import app.pantopus.android.data.api.models.posts.PostCommentDto
import app.pantopus.android.data.api.models.posts.PostCreatorDto
import app.pantopus.android.data.api.models.posts.PostDetailDto
import app.pantopus.android.data.api.models.posts.PostDetailResponse
import app.pantopus.android.data.api.models.posts.PostLikeResponse
import app.pantopus.android.data.api.models.posts.PostReactionCountDto
import app.pantopus.android.data.api.models.posts.PostReactionEmoji
import app.pantopus.android.data.api.models.posts.PostReactionKind
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.auth.AuthRepository
import app.pantopus.android.data.posts.MatchedBusinessesRepository
import app.pantopus.android.data.posts.PostsRepository
import app.pantopus.android.data.posts.PulsePostsRefreshNotifier
import app.pantopus.android.data.store.Stored
import app.pantopus.android.ui.screens.shared.content_detail.headers.PostIntent
import app.pantopus.android.ui.screens.shared.media.PostMediaKind
import com.squareup.moshi.Moshi
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class PulsePostDetailViewModelTest {
    private val repo: PostsRepository = mockk()
    private val authRepo: AuthRepository = mockk()

    // "Nearby Providers" degrades to a hidden card, so a relaxed mock is
    // enough — these tests assert post/comment behaviour only.
    private val matchedBusinessesRepo: MatchedBusinessesRepository = mockk(relaxed = true)
    private val authState = MutableStateFlow<AuthRepository.State>(AuthRepository.State.SignedOut)

    @Before fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        every { authRepo.state } returns authState
        authState.value = AuthRepository.State.SignedOut
        // The post reads through the screens' store (Instant Screens); no copy and no feed card here.
        every { repo.detailCopy("p1") } returns Stored()
    }

    private fun stored(response: PostDetailResponse) = Stored(response, fetchedAt = System.currentTimeMillis())

    @After fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun makeVm(): PulsePostDetailViewModel =
        PulsePostDetailViewModel(
            repo = repo,
            authRepo = authRepo,
            postsRefresh = PulsePostsRefreshNotifier(),
            matchedBusinessesRepo = matchedBusinessesRepo,
            savedStateHandle = SavedStateHandle(mapOf(PULSE_POST_DETAIL_ID_KEY to "p1")),
            pulseRepo = mockk(relaxed = true),
            businessesRepo = mockk(relaxed = true),
        )

    private fun creator(
        id: String = "u1",
        name: String = "Alex Rivera",
    ): PostCreatorDto =
        PostCreatorDto(
            id = id,
            username = name.lowercase().split(" ").first(),
            name = name,
            firstName = name.split(" ").first(),
            lastName = name.split(" ").getOrNull(1),
            profilePictureUrl = null,
            city = "Cambridge",
            state = "MA",
            accountType = "personal",
        )

    private fun samplePost(
        likeCount: Int = 3,
        userHasLiked: Boolean = false,
        comments: List<PostCommentDto> = emptyList(),
    ): PostDetailDto =
        PostDetailDto(
            id = "p1",
            userId = "u1",
            title = null,
            content = "Anyone know a good handyman?",
            postType = "ask_local",
            postFormat = "standard",
            purpose = "ask",
            mediaUrls = emptyList(),
            mediaTypes = emptyList(),
            mediaLiveUrls = emptyList(),
            createdAt = "2026-04-30T12:00:00.000Z",
            updatedAt = null,
            isEdited = false,
            likeCount = likeCount,
            commentCount = comments.size,
            shareCount = 0,
            viewCount = 12,
            creator = creator(),
            home = null,
            userHasLiked = userHasLiked,
            userHasSaved = false,
            userHasReposted = false,
            comments = comments,
        )

    private fun sampleResponse(): PostDetailResponse = PostDetailResponse(post = samplePost())

    @Test fun load_happy_path() =
        runTest {
            coEvery { repo.detailStored("p1", any()) } returns stored(sampleResponse())
            val vm = makeVm()
            vm.load()
            val loaded = vm.state.value as PulsePostDetailUiState.Loaded
            assertEquals("Alex Rivera", loaded.content.authorDisplayName)
            assertEquals(PostIntent.Ask, loaded.content.intent)
            assertEquals(PostReactionKind.Emoji, loaded.content.reactions.kind)
            assertEquals(3, loaded.content.reactions.likeCount)
            assertFalse(loaded.content.reactions.isOn)
        }

    @Test fun beacon_author_decodes_the_public_projection_for_exact_post_return() =
        runTest {
            val author =
                Moshi.Builder().build().adapter(PostCreatorDto::class.java).fromJson(
                    """{
                        "id":"persona-1",
                        "displayName":"Beacon Journey Test",
                        "handle":"beacon-test",
                        "avatarUrl":"https://example.com/beacon.png"
                    }""",
                )!!
            coEvery { repo.detailStored("p1", any()) } returns
                stored(PostDetailResponse(post = samplePost().copy(creator = author)))
            val vm = makeVm()
            vm.load()

            val loaded = vm.state.value as PulsePostDetailUiState.Loaded
            assertEquals("Beacon Journey Test", loaded.content.authorDisplayName)
            assertEquals("https://example.com/beacon.png", loaded.content.authorAvatarUrl)
            assertEquals("@beacon-test", author.copy(projectedDisplayName = null).displayName)
            assertNull(author.firstName)
            assertNull(author.city)
        }

    @Test fun lost_found_purpose_maps_to_lost_found_intent() {
        assertEquals(PostIntent.LostFound, PostIntent.from(purpose = "lost_found", postType = null))
    }

    @Test fun reaction_optimistic_then_reconcile() =
        runTest {
            // A reaction tells lists showing the post to refetch, this screen included: the refetch then
            // returns the post with the reaction.
            val reacted =
                samplePost(likeCount = 4, userHasLiked = true).copy(
                    reactions = listOf(PostReactionCountDto(PostReactionEmoji.Like.emoji, 4)),
                    userReaction = PostReactionEmoji.Like.emoji,
                )
            coEvery { repo.detailStored("p1", any()) } returnsMany
                listOf(
                    stored(sampleResponse()),
                    stored(PostDetailResponse(post = reacted)),
                )
            coEvery { repo.setReaction("p1", PostReactionEmoji.Like) } returns
                NetworkResult.Success(
                    PostLikeResponse(
                        liked = true,
                        likeCount = 4,
                        reaction = PostReactionEmoji.Like.emoji,
                        reactions = listOf(PostReactionCountDto(PostReactionEmoji.Like.emoji, 4)),
                    ),
                )
            val vm = makeVm()
            vm.load()
            vm.chooseReaction(PostReactionEmoji.Like)
            val loaded = vm.state.value as PulsePostDetailUiState.Loaded
            assertEquals(4, loaded.content.reactions.likeCount)
            assertTrue(loaded.content.reactions.isOn)
            assertEquals(PostReactionEmoji.Like, loaded.content.reactions.emoji.mine)
        }

    @Test fun reaction_rollback_on_failure() =
        runTest {
            coEvery { repo.detailStored("p1", any()) } returns stored(sampleResponse())
            coEvery { repo.setReaction("p1", any()) } returns
                NetworkResult.Failure(NetworkError.Server(500, "boom"))
            val vm = makeVm()
            vm.load()
            vm.chooseReaction(PostReactionEmoji.Love)
            val loaded = vm.state.value as PulsePostDetailUiState.Loaded
            assertEquals(3, loaded.content.reactions.likeCount)
            assertFalse(loaded.content.reactions.isOn)
            assertNotNull(vm.toastMessage.value)
        }

    @Test fun send_comment_refetches_and_clears_composer() =
        runTest {
            val reply =
                PostCommentDto(
                    id = "c-new",
                    postId = "p1",
                    userId = "u1",
                    parentCommentId = null,
                    comment = "hi",
                    createdAt = "2026-04-30T12:07:00.000Z",
                    isDeleted = false,
                    author = creator(),
                )
            coEvery { repo.detailStored("p1", any()) } returns stored(sampleResponse())
            coEvery { repo.createComment("p1", any()) } returns
                NetworkResult.Success(PostCommentCreateResponse(comment = reply))
            val vm = makeVm()
            vm.load()
            vm.setComposerText("hi")
            vm.sendComment()
            assertEquals("", vm.composerText.value)
            assertTrue(!vm.isSendingComment.value)
        }

    @Test fun not_found_emits_friendly_error() =
        runTest {
            coEvery { repo.detailStored("p1", any()) } returns Stored(failure = NetworkError.NotFound)
            val vm = makeVm()
            vm.load()
            val errorState = vm.state.value as PulsePostDetailUiState.Error
            assertTrue(errorState.message.contains("post"))
        }

    @Test fun live_photo_slots_survive_the_detail_projection() =
        runTest {
            // Every other fixture here passes `mediaTypes = emptyList`, so the
            // `live_photo` branch of `buildPostMediaItems` never ran in CI on
            // this surface. Slot 0 is a Live Photo with a clip, slot 1 claims
            // to be one but has none and must downgrade to a still.
            val withMedia =
                samplePost().copy(
                    mediaUrls = listOf("https://cdn/still.jpg", "https://cdn/orphan.jpg"),
                    mediaTypes = listOf("live_photo", "live_photo"),
                    mediaThumbnails = listOf("https://cdn/thumb.jpg", ""),
                    mediaLiveUrls = listOf("https://cdn/clip.mov", ""),
                )
            coEvery { repo.detailStored("p1", any()) } returns stored(PostDetailResponse(withMedia))
            val vm = makeVm()
            vm.load()
            val media = (vm.state.value as PulsePostDetailUiState.Loaded).content.media
            assertEquals(2, media.size)
            assertEquals(PostMediaKind.LivePhoto, media[0].kind)
            assertEquals("https://cdn/clip.mov", media[0].liveVideoUrl)
            assertEquals("https://cdn/thumb.jpg", media[0].thumbnailUrl)
            assertEquals(PostMediaKind.Image, media[1].kind)
            assertNull(media[1].liveVideoUrl)
        }

    @Test fun comments_flatten_to_depth_one() =
        runTest {
            val top =
                PostCommentDto(
                    id = "c1",
                    postId = "p1",
                    userId = "u2",
                    parentCommentId = null,
                    comment = "Top",
                    createdAt = "2026-04-30T12:05:00.000Z",
                    isDeleted = false,
                    author = creator("u2", "Maria Chen"),
                )
            val reply =
                top.copy(
                    id = "c2",
                    userId = "u3",
                    parentCommentId = "c1",
                    comment = "Reply",
                    createdAt = "2026-04-30T12:06:00.000Z",
                    author = creator("u3", "Sam Lee"),
                )
            coEvery { repo.detailStored("p1", any()) } returns
                stored(PostDetailResponse(samplePost(comments = listOf(top, reply))))
            val vm = makeVm()
            vm.load()
            val loaded = vm.state.value as PulsePostDetailUiState.Loaded
            assertEquals(2, loaded.content.comments.size)
            assertEquals(0, loaded.content.comments[0].indentLevel)
            assertEquals(1, loaded.content.comments[1].indentLevel)
        }
}
