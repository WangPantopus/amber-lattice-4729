@file:Suppress("PackageNaming")

package app.pantopus.android.data.saved_places

import app.pantopus.android.data.api.models.aroundyou.AroundTopicId
import app.pantopus.android.data.api.models.aroundyou.AroundYouMagazineDto
import app.pantopus.android.data.api.models.aroundyou.AroundYouOkDto
import app.pantopus.android.data.api.models.aroundyou.AroundYouPreferencesBody
import app.pantopus.android.data.api.models.aroundyou.AroundYouPreferencesDto
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.aroundyou.StoryDetailDto
import app.pantopus.android.data.api.models.aroundyou.StorySourceFeedbackBody
import app.pantopus.android.data.api.models.saved_places.AreaAroundListBody
import app.pantopus.android.data.api.models.saved_places.AreaTodayBody
import app.pantopus.android.data.api.models.saved_places.AroundYouDto
import app.pantopus.android.data.api.models.saved_places.AroundYouListPageDto
import app.pantopus.android.data.api.net.NetworkError
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.conditionalApiCall
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.AroundYouApi
import app.pantopus.android.data.store.ScreenStore
import app.pantopus.android.data.store.StoreKey
import app.pantopus.android.data.store.StoreKeys
import app.pantopus.android.data.store.asResult
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import retrofit2.Response
import javax.inject.Inject
import javax.inject.Singleton

/** The place Today shows, as Around you asks about it. */
sealed interface AroundYouPlace {
    data class Home(val id: String) : AroundYouPlace

    data class Saved(val id: String) : AroundYouPlace

    data class Area(val latitude: Double, val longitude: Double) : AroundYouPlace
}

/**
 * Around you (Today's second half) for the place Today shows: a Home (a claimed one included), a saved address, or the
 * city around a point already rounded on the phone. A Home's and a saved address's answers go through the screen store,
 * which keeps the last one (saved on the phone) for Today's first frame.
 */
@Singleton
class AroundYouRepository
    @Inject
    constructor(
        private val api: AroundYouApi,
        private val store: ScreenStore,
    ) {
        /** The answer kept for [place], without a request; none for an area, whose read is never kept. */
        fun copy(place: AroundYouPlace): AroundYouDto? =
            when (place) {
                is AroundYouPlace.Home -> store.peek(StoreKeys.homeAround(place.id)).data
                is AroundYouPlace.Saved -> store.peek(StoreKeys.savedPlaceAround(place.id)).data
                is AroundYouPlace.Area -> null
            }.also { it?.magazine?.let(::learn) }

        /** Asks the server every time, as before; the store keeps the answer for the next first look. */
        suspend fun read(place: AroundYouPlace): NetworkResult<AroundYouDto> =
            when (place) {
                is AroundYouPlace.Home -> stored(StoreKeys.homeAround(place.id)) { etag -> api.homeAround(place.id, etag) }
                is AroundYouPlace.Saved -> stored(StoreKeys.savedPlaceAround(place.id)) { etag -> api.savedPlaceAround(place.id, etag) }
                // The point stays out of the URL (a POST body), so the store can't key it and nothing is kept.
                is AroundYouPlace.Area -> safeApiCall { api.areaAround(AreaTodayBody(place.latitude, place.longitude)) }
            }.also { result -> (result as? NetworkResult.Success)?.data?.magazine?.let(::learn) }

        /**
         * A page of one of Around you's lists for [place]: [list] is `all` (the earlier stories), `talked` or a topic,
         * [before] the last page's `next` (null: the list's first page). Never kept: a list is read as it is scrolled.
         */
        suspend fun readList(
            place: AroundYouPlace,
            list: String,
            before: String?,
        ): NetworkResult<AroundYouListPageDto> =
            safeApiCall {
                when (place) {
                    is AroundYouPlace.Home -> api.homeAroundList(place.id, list, before)
                    is AroundYouPlace.Saved -> api.savedPlaceAroundList(place.id, list, before)
                    is AroundYouPlace.Area -> api.areaAroundList(AreaAroundListBody(place.latitude, place.longitude, list, before))
                }
            }.also { result -> (result as? NetworkResult.Success)?.data?.stories?.let(::index) }

        /**
         * A story for the Story Reader (`GET /api/around-you/stories/:key`): [key] is its id, its post's id or its slug.
         * With [wait] the server holds the answer up to 20 seconds while the brief is still being written. A ready
         * answer is kept in memory, so moving back and forth through the edition draws it at once.
         */
        suspend fun story(
            key: String,
            wait: Boolean = false,
        ): NetworkResult<StoryDetailDto> {
            val result = safeApiCall { api.story(key, if (wait) 1 else null) }
            if (result is NetworkResult.Success) keep(key, result.data)
            return result
        }

        /** The story last read for [key] (its id, post id or slug), without a request; null when none was. */
        fun storyCopy(key: String): StoryDetailDto? =
            synchronized(details) { details[key] ?: details.values.firstOrNull { it.story.matches(key) } }

        /**
         * The story a post link names, when the app has seen that post as a story's (a magazine, a list, a story read),
         * without a request; null when it hasn't.
         */
        fun knownStoryForPost(postId: String): String? =
            synchronized(storiesByPost) { storiesByPost[postId] } ?: editionCard(postId)?.id ?: storyCopy(postId)?.story?.id

        /** The post was asked about and isn't a story's (the server said 404): its link opens the post page at once. */
        fun isKnownNonStory(postId: String): Boolean = synchronized(nonStoryPosts) { postId in nonStoryPosts }

        /**
         * One read for a post link (no wait for a brief, no retry): the story's id, or null. A 404 is remembered, so the
         * same post opens its page at once next time; any other failure is not.
         */
        suspend fun storyForPost(postId: String): String? =
            when (val result = story(postId)) {
                is NetworkResult.Success -> result.data.story.id
                is NetworkResult.Failure -> {
                    if (result.error == NetworkError.NotFound) {
                        synchronized(nonStoryPosts) {
                            nonStoryPosts.remove(postId)
                            nonStoryPosts.add(postId)
                            while (nonStoryPosts.size > KEPT_POST_LINKS) nonStoryPosts.remove(nonStoryPosts.first())
                        }
                    }
                    null
                }
            }

        /**
         * The topics a person may mute, as the last edition read said (`mutable`); null before any edition was read
         * (then the reader asks the server's preferences).
         */
        @Volatile
        var mutableTopicIds: Set<AroundTopicId>? = null
            private set

        /** The muted topics, and which topics can be muted. */
        suspend fun preferences(): NetworkResult<AroundYouPreferencesDto> = safeApiCall { api.preferences() }

        /** Mutes exactly [topics] (Around you and the Morning and Evening Briefings). */
        suspend fun setMutedTopics(topics: List<AroundTopicId>): NetworkResult<AroundYouPreferencesDto> =
            safeApiCall { api.updatePreferences(AroundYouPreferencesBody(topics.distinct())) }

        /** "Not local", "Low quality" or "Broken link" on one of a story's sources. */
        suspend fun sourceFeedback(
            storySourceId: String,
            reason: String,
        ): NetworkResult<AroundYouOkDto> = safeApiCall { api.sourceFeedback(storySourceId, StorySourceFeedbackBody(reason)) }

        /**
         * The stories the Story Reader moves through (swipe, Prev and Next), in the order of the list the person opened
         * it from (`CONTRACT.md` §3.3), and their cards, so the reader's first frame draws before its read returns.
         */
        @Volatile
        var edition: List<StoryCardDto> = emptyList()
            private set

        fun rememberEdition(cards: List<StoryCardDto>) {
            edition = cards.distinctBy { it.id }
            index(edition)
        }

        /** The card the edition holds for [key] (a story id, post id or slug); null when it isn't there. */
        fun editionCard(key: String): StoryCardDto? = edition.firstOrNull { it.matches(key) }

        private val _openAround = MutableStateFlow(false)

        /**
         * Today should show its Around you half: a story link opened the Story Reader over Today (so Back lands on the
         * magazine, `CONTRACT.md` §3.6), or a reader handed its story to the 2-pane split. Today clears it.
         */
        val openAround: StateFlow<Boolean> = _openAround.asStateFlow()

        fun requestAroundHalf() {
            _openAround.value = true
        }

        fun aroundHalfShown() {
            _openAround.value = false
        }

        private val details = LinkedHashMap<String, StoryDetailDto>()

        private fun keep(
            key: String,
            detail: StoryDetailDto,
        ) {
            synchronized(details) {
                details.remove(key)
                details[key] = detail
                if (detail.story.id != key) details[detail.story.id] = detail
                while (details.size > KEPT_STORIES) details.remove(details.keys.first())
            }
            index(listOf(detail.story))
        }

        /** Story ids by their posts' ids, from every edition, list page and story read (the newest [KEPT_POST_LINKS]). */
        private val storiesByPost = LinkedHashMap<String, String>()

        /** Posts the server said are no story's (newest [KEPT_POST_LINKS]). */
        private val nonStoryPosts = LinkedHashSet<String>()

        /** Notes which posts are which stories', so a link to one opens the reader without asking. */
        private fun index(cards: Iterable<StoryCardDto>) {
            synchronized(storiesByPost) {
                for (card in cards) {
                    val postId = card.postId ?: card.post?.id ?: continue
                    storiesByPost.remove(postId)
                    storiesByPost[postId] = card.id
                }
                while (storiesByPost.size > KEPT_POST_LINKS) storiesByPost.remove(storiesByPost.keys.first())
            }
            synchronized(nonStoryPosts) { cards.forEach { card -> (card.postId ?: card.post?.id)?.let(nonStoryPosts::remove) } }
        }

        /** What an edition teaches: its stories' posts, and which topics may be muted. */
        private fun learn(magazine: AroundYouMagazineDto) {
            index(magazine.allStories)
            if (magazine.topics.isNotEmpty()) mutableTopicIds = magazine.mutableTopics.map { it.id }.toSet()
        }

        private suspend fun stored(
            key: StoreKey<AroundYouDto>,
            fetch: suspend (etag: String?) -> Response<AroundYouDto>,
        ): NetworkResult<AroundYouDto> = store.read(key, force = true) { etag -> conditionalApiCall { fetch(etag) } }.asResult()
    }

/** How many stories the Story Reader keeps in memory. */
private const val KEPT_STORIES = 40

/** How many post → story answers (and "not a story" answers) link opening remembers. */
private const val KEPT_POST_LINKS = 500

/** True when [key] names this story: its id, its post's id or its slug. */
fun StoryCardDto.matches(key: String): Boolean = id == key || postId == key || slug == key
