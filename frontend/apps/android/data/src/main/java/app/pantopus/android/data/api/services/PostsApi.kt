@file:Suppress("LongParameterList")

package app.pantopus.android.data.api.services

import app.pantopus.android.data.api.models.feed.FeedResponse
import app.pantopus.android.data.api.models.feed.ProfilePinResponse
import app.pantopus.android.data.api.models.posts.BusinessReplyOptionsResponse
import app.pantopus.android.data.api.models.posts.CommentLikeResponse
import app.pantopus.android.data.api.models.posts.MyPostsResponse
import app.pantopus.android.data.api.models.posts.PlaceEligibilityResponse
import app.pantopus.android.data.api.models.posts.PostActionAckResponse
import app.pantopus.android.data.api.models.posts.PostArchiveResponse
import app.pantopus.android.data.api.models.posts.PostCommentCreateResponse
import app.pantopus.android.data.api.models.posts.PostCommentRequest
import app.pantopus.android.data.api.models.posts.PostCommentsResponse
import app.pantopus.android.data.api.models.posts.PostCreateRequest
import app.pantopus.android.data.api.models.posts.PostCreateResponse
import app.pantopus.android.data.api.models.posts.PostDetailResponse
import app.pantopus.android.data.api.models.posts.PostLikeResponse
import app.pantopus.android.data.api.models.posts.PostLikeStateRequest
import app.pantopus.android.data.api.models.posts.PostReportRequest
import app.pantopus.android.data.api.models.posts.PostSaveResponse
import app.pantopus.android.data.api.models.posts.PostSaveStateRequest
import app.pantopus.android.data.api.models.posts.PostShareRequest
import app.pantopus.android.data.api.models.posts.PostShareResponse
import app.pantopus.android.data.api.models.posts.PostUpdateRequest
import app.pantopus.android.data.api.models.posts.PostUpdateResponse
import app.pantopus.android.data.api.models.posts.SavedPostsResponse
import okhttp3.RequestBody
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** Feed / detail / reaction / comment routes from `backend/routes/posts.js`. */
@Suppress("TooManyFunctions")
interface PostsApi {
    /**
     * `GET /api/posts/feed` — paged feed for the Pulse tab. Route
     * `backend/routes/posts.js:1449`. `surface` is required; `place`
     * also requires `latitude`/`longitude`.
     */
    @GET("api/posts/feed")
    suspend fun feed(
        @Query("surface") surface: String = "place",
        @Query("latitude") latitude: Double? = null,
        @Query("longitude") longitude: Double? = null,
        @Query("radiusMiles") radiusMiles: Double? = null,
        @Query("postType") postType: String? = null,
        @Query("limit") limit: Int = 20,
        @Query("cursorCreatedAt") cursorCreatedAt: String? = null,
        @Query("cursorId") cursorId: String? = null,
        // The Sports lane's cursor also names its rank bucket (`pagination.nextCursor.rankBucket`).
        @Query("cursorRankBucket") cursorRankBucket: Int? = null,
        // Topic lane params — validated at
        // `backend/routes/posts.js:1478-1489`. `topic` is Place-only and
        // `sportsMode` must be one of for_you|local|event|watch.
        @Query("topic") topic: String? = null,
        @Query("sportsMode") sportsMode: String? = null,
        @Query("eventKey") eventKey: String? = null,
    ): FeedResponse

    /** `GET /api/posts/feed`'s first page through the screens' store (Instant Screens): a 304 keeps the copy. */
    @GET("api/posts/feed")
    suspend fun feedConditional(
        @Query("surface") surface: String,
        @Query("latitude") latitude: Double?,
        @Query("longitude") longitude: Double?,
        @Query("radiusMiles") radiusMiles: Double?,
        @Query("postType") postType: String?,
        @Query("limit") limit: Int,
        @Query("topic") topic: String?,
        @Query("sportsMode") sportsMode: String?,
        @Query("eventKey") eventKey: String?,
        @Header("If-None-Match") etag: String?,
    ): Response<FeedResponse>

    /**
     * `POST /api/posts/feed/seen` (no body) — moves the person's Nearby marker to now, the "since you last looked" the
     * assistant catches them up from (AI assistant phase 2 contract §6.1).
     */
    @POST("api/posts/feed/seen")
    suspend fun markFeedSeen(): Response<Unit>

    /**
     * `POST /api/posts` — create a new post. Body keys are validated
     * by `createPostSchema` at `backend/routes/posts.js:196-300`.
     * Route `backend/routes/posts.js:862`.
     */
    @POST("api/posts")
    suspend fun createPost(
        @Body body: PostCreateRequest,
    ): PostCreateResponse

    /**
     * `PATCH /api/posts/:id` — author-only edit. Body keys are validated
     * by `updatePostSchema` at `backend/routes/posts.js:298-328`. Route
     * `backend/routes/posts.js:2428`.
     */
    @PATCH("api/posts/{id}")
    suspend fun updatePost(
        @Path("id") id: String,
        @Body body: PostUpdateRequest,
    ): PostUpdateResponse

    /** `GET /api/posts/:id` — route `backend/routes/posts.js:2354`. */
    @GET("api/posts/{id}")
    suspend fun detail(
        @Path("id") id: String,
    ): PostDetailResponse

    /** `GET /api/posts/:id` through the screens' store (Instant Screens): a 304 keeps the copy. */
    @GET("api/posts/{id}")
    suspend fun detailConditional(
        @Path("id") id: String,
        @Header("If-None-Match") etag: String?,
    ): Response<PostDetailResponse>

    /** `POST /api/posts/:id/like` — route `backend/routes/posts.js:2375`. */
    @POST("api/posts/{id}/like")
    suspend fun toggleLike(
        @Path("id") id: String,
        @Body body: PostLikeStateRequest,
    ): PostLikeResponse

    /**
     * `POST /api/posts/:id/like` with `{"reaction": "❤️"}` (sets the viewer's emoji) or `{"reaction": null}` (takes it
     * away), as built by `postReactionRequestBody`. Route `backend/routes/posts.js` (`router.post('/:id/like'`).
     */
    @POST("api/posts/{id}/like")
    suspend fun setReaction(
        @Path("id") id: String,
        @Body body: RequestBody,
    ): PostLikeResponse

    /** `GET /api/posts/:id/comments` — route `backend/routes/posts.js:2520`. */
    @GET("api/posts/{id}/comments")
    suspend fun comments(
        @Path("id") id: String,
        @Query("limit") limit: Int = 50,
        @Query("offset") offset: Int = 0,
    ): PostCommentsResponse

    /** `POST /api/posts/:id/comments` — route `backend/routes/posts.js:2431`. */
    @POST("api/posts/{id}/comments")
    suspend fun createComment(
        @Path("id") id: String,
        @Body body: PostCommentRequest,
    ): PostCommentCreateResponse

    /** Wave B: verified businesses eligible to reply on this post with weekly quota & attachment choices. */
    @GET("api/posts/{id}/business-reply-options")
    suspend fun businessReplyOptions(
        @Path("id") id: String,
    ): BusinessReplyOptionsResponse

    /**
     * `GET /api/posts/user/:userId` — paged list of posts authored by a
     * user. Active posts only, unless the signed-in user asks for their own
     * list with `include_archived=true` (My posts). Route
     * `backend/routes/posts.js`, `/user/:userId`.
     */
    @GET("api/posts/user/{userId}")
    suspend fun userPosts(
        @Path("userId") userId: String,
        @Query("limit") limit: Int = 50,
        @Query("cursorCreatedAt") cursorCreatedAt: String? = null,
        @Query("cursorId") cursorId: String? = null,
        @Query("include_archived") includeArchived: Boolean? = null,
    ): MyPostsResponse

    @GET("api/posts/user/{userId}")
    suspend fun userPostsConditional(
        @Path("userId") userId: String,
        @Query("limit") limit: Int,
        @Query("include_archived") includeArchived: Boolean?,
        @Header("If-None-Match") etag: String?,
    ): Response<MyPostsResponse>

    /**
     * The same list read as feed rows (the route uses the feed's serializer), for a person's
     * profile, which draws each post with the Pulse card. Route `backend/routes/posts.js`,
     * `/user/:userId`. [includeReposts] (`include_reposts=true`, profiles only, never My posts) also lists the
     * posts that person reposted, each at its repost time, for the owner and their connections.
     */
    @GET("api/posts/user/{userId}")
    suspend fun profilePostsConditional(
        @Path("userId") userId: String,
        @Query("limit") limit: Int,
        @Header("If-None-Match") etag: String?,
        @Query("include_reposts") includeReposts: Boolean? = null,
    ): Response<FeedResponse>

    /** Preview as: your posts as `anyone` (none, `sign_in_required`), `neighbors` or `connections` see them. */
    @GET("api/posts/user/{userId}")
    suspend fun profilePostsAs(
        @Path("userId") userId: String,
        @Query("limit") limit: Int,
        @Query("as") audience: String,
    ): FeedResponse

    /** PRF SRV-3: a person's pinned posts (newest pin first, at most 3). Route `backend/routes/posts.js:3952`. */
    @GET("api/posts/user/{userId}/pinned")
    suspend fun pinnedPosts(
        @Path("userId") userId: String,
    ): FeedResponse

    /** Preview as: your pinned posts as one audience sees them (`anyone` gets none, `sign_in_required`). */
    @GET("api/posts/user/{userId}/pinned")
    suspend fun pinnedPostsAs(
        @Path("userId") userId: String,
        @Query("as") audience: String,
    ): FeedResponse

    /** Pin your own post to your profile; a 4th answers 409 `PROFILE_PIN_LIMIT`. Route `backend/routes/posts.js:3090`. */
    @POST("api/posts/{id}/profile-pin")
    suspend fun pinToProfile(
        @Path("id") id: String,
    ): ProfilePinResponse

    /** Route `backend/routes/posts.js:3121`. */
    @DELETE("api/posts/{id}/profile-pin")
    suspend fun unpinFromProfile(
        @Path("id") id: String,
    ): ProfilePinResponse

    /** `GET /api/posts/saved` — the viewer's saved posts they can still open (offset paging over saves). */
    @GET("api/posts/saved")
    suspend fun savedPosts(
        @Query("limit") limit: Int = 50,
        @Query("offset") offset: Int = 0,
    ): SavedPostsResponse

    @GET("api/posts/saved")
    suspend fun savedPostsConditional(
        @Query("limit") limit: Int,
        @Header("If-None-Match") etag: String?,
    ): Response<SavedPostsResponse>

    /**
     * `GET /api/posts/reposts` — the viewer's reposts they can still open, newest repost first; mirrors
     * [savedPosts] exactly (offset paging over reposts). Route `backend/routes/posts.js`, `/reposts`.
     */
    @GET("api/posts/reposts")
    suspend fun repostedPosts(
        @Query("limit") limit: Int = 50,
        @Query("offset") offset: Int = 0,
    ): SavedPostsResponse

    @GET("api/posts/reposts")
    suspend fun repostedPostsConditional(
        @Query("limit") limit: Int,
        @Header("If-None-Match") etag: String?,
    ): Response<SavedPostsResponse>

    /** `DELETE /api/posts/:id` — author-only. Route `backend/routes/posts.js:2483`. */
    @DELETE("api/posts/{id}")
    suspend fun deletePost(
        @Path("id") id: String,
    )

    /** `POST /api/posts/:id/archive` — author-only archive. */
    @POST("api/posts/{id}/archive")
    suspend fun archivePost(
        @Path("id") id: String,
    ): PostArchiveResponse

    /** `POST /api/posts/:id/unarchive` — author-only restore. */
    @POST("api/posts/{id}/unarchive")
    suspend fun unarchivePost(
        @Path("id") id: String,
    ): PostArchiveResponse

    /**
     * `POST /api/posts/:postId/comments/:commentId/like` — toggles the
     * signed-in user's like on a comment. Route `backend/routes/posts.js:2554`.
     */
    @POST("api/posts/{postId}/comments/{commentId}/like")
    suspend fun toggleCommentLike(
        @Path("postId") postId: String,
        @Path("commentId") commentId: String,
        @Body body: PostLikeStateRequest,
    ): CommentLikeResponse

    /**
     * `DELETE /api/posts/:postId/comments/:commentId` — author-only
     * comment delete. Route `backend/routes/posts.js:2520`.
     */
    @DELETE("api/posts/{postId}/comments/{commentId}")
    suspend fun deleteComment(
        @Path("postId") postId: String,
        @Path("commentId") commentId: String,
    ): PostActionAckResponse

    /** `POST /api/posts/:id/share` — records a share/repost. Route `backend/routes/posts.js:3210`. */
    @POST("api/posts/{id}/share")
    suspend fun share(
        @Path("id") id: String,
        @Body body: PostShareRequest,
    ): PostShareResponse

    /** `POST /api/posts/:id/report` — flags the post. Route `backend/routes/posts.js:3258`. */
    @POST("api/posts/{id}/report")
    suspend fun report(
        @Path("id") id: String,
        @Body body: PostReportRequest,
    ): PostActionAckResponse

    /**
     * `POST /api/posts/:postId/comments/:commentId/report` — reports someone else's reply with a post's reasons; one
     * report per person per reply, a retry answers the same.
     */
    @POST("api/posts/{postId}/comments/{commentId}/report")
    suspend fun reportComment(
        @Path("postId") postId: String,
        @Path("commentId") commentId: String,
        @Body body: PostReportRequest,
    ): PostActionAckResponse

    /** `POST /api/posts/:id/save` — toggles the bookmark. Route `backend/routes/posts.js:3294`. */
    @POST("api/posts/{id}/save")
    suspend fun toggleSave(
        @Path("id") id: String,
        @Body body: PostSaveStateRequest,
    ): PostSaveResponse

    /**
     * `GET /api/posts/place-eligibility` — can the signed-in user post to
     * the Place feed at these coordinates? `media*` is the draft's
     * attachment taken nearest the place. With `homeId` the answer is for a
     * post as that Home. Route `backend/routes/posts.js:2264`.
     */
    @GET("api/posts/place-eligibility")
    suspend fun placeEligibility(
        @Query("latitude") latitude: Double,
        @Query("longitude") longitude: Double,
        @Query("gpsTimestamp") gpsTimestamp: String? = null,
        @Query("gpsLatitude") gpsLatitude: Double? = null,
        @Query("gpsLongitude") gpsLongitude: Double? = null,
        @Query("mediaLatitude") mediaLatitude: Double? = null,
        @Query("mediaLongitude") mediaLongitude: Double? = null,
        @Query("mediaCapturedAt") mediaCapturedAt: String? = null,
        @Query("postType") postType: String? = null,
        @Query("homeId") homeId: String? = null,
    ): PlaceEligibilityResponse
}
