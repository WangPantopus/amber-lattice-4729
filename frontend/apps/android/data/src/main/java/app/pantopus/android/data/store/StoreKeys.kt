package app.pantopus.android.data.store

import app.pantopus.android.data.api.models.ai.AINeedsTodayResponse
import app.pantopus.android.data.api.models.ai.AINeedsYouResponse
import app.pantopus.android.data.api.models.ai.AITakenCareResponse
import app.pantopus.android.data.api.models.businesses.MyBusinessesResponse
import app.pantopus.android.data.api.models.chats.ChatMessagesResponse
import app.pantopus.android.data.api.models.chats.ConversationTopicsResponse
import app.pantopus.android.data.api.models.chats.UnifiedConversationsResponse
import app.pantopus.android.data.api.models.connections.BlockedRelationshipsResponse
import app.pantopus.android.data.api.models.connections.SentRequestsResponse
import app.pantopus.android.data.api.models.feed.FeedPreferencesResponse
import app.pantopus.android.data.api.models.feed.FeedResponse
import app.pantopus.android.data.api.models.homedashboard.HomeDashboardResponse
import app.pantopus.android.data.api.models.homes.MyHomesResponse
import app.pantopus.android.data.api.models.homes.MyOwnershipClaimsResponse
import app.pantopus.android.data.api.models.homes.showsInListBeforeRecheck
import app.pantopus.android.data.api.models.hub.NotificationPreferences
import app.pantopus.android.data.api.models.location.SavedViewingArea
import app.pantopus.android.data.api.models.location.ViewingLocationPayload
import app.pantopus.android.data.api.models.neighborhood.NeighborhoodCells
import app.pantopus.android.data.api.models.neighborhood.NeighborhoodMeter
import app.pantopus.android.data.api.models.notifications.NotificationUnreadCountResponse
import app.pantopus.android.data.api.models.notifications.NotificationsListResponse
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlacePreview
import app.pantopus.android.data.api.models.place.PlaceSectionId
import app.pantopus.android.data.api.models.posts.MyPostsResponse
import app.pantopus.android.data.api.models.posts.PostDetailResponse
import app.pantopus.android.data.api.models.posts.SavedPostsResponse
import app.pantopus.android.data.api.models.postsmap.PostsMapResponse
import app.pantopus.android.data.api.models.profile.PublicProfileDto
import app.pantopus.android.data.api.models.relationships.PendingRequestsResponse
import app.pantopus.android.data.api.models.relationships.RelationshipsListResponse
import app.pantopus.android.data.api.models.saved_places.AroundYouDto
import app.pantopus.android.data.api.models.saved_places.SavedPlacesListResponse
import app.pantopus.android.data.api.models.settings.PrivacySettingsResponse
import app.pantopus.android.data.api.models.support_trains.SupportTrainDetailDto
import app.pantopus.android.data.api.models.support_trains.SupportTrainsListResponse
import app.pantopus.android.data.api.models.support_trains.SupportTrainsNearbyResponse
import app.pantopus.android.data.api.models.users.InviteCodeDto
import app.pantopus.android.data.api.models.users.InviteProgressDto
import app.pantopus.android.data.api.models.users.ProfileResponse
import app.pantopus.android.data.api.models.week.WeekDto
import app.pantopus.android.data.posts.FeedQuery

/** Change topics (contract §8) that more than one key or repository names. */
object StoreTopics {
    /** The viewer's notifications: one created, read or deleted. */
    const val NOTIFICATIONS = "notifications"

    /** The viewer's own profile and settings (a name, username or photo saved, here or on another device). */
    const val PROFILE_ME = "profile:me"

    /**
     * Client-only: the viewer's connection lists (accepted, requests in and out, blocked). The server sends no topic for
     * them, so a connection request or acceptance arriving as an alert or a push marks them ([isConnectionNotice]).
     */
    const val CONNECTIONS = "connections"

    /** The viewer's conversation list: a chat created or left, a message sent or read. */
    const val CHATS = "chats"
    const val CHAT_LIST = "chat-list"

    /** Client-only: the viewer posted, edited or deleted a post, so the feeds' first pages go out of date. */
    const val POSTS = "posts"

    /** The viewer's list of homes: a home added, claimed, verified, left or deleted. */
    const val HOMES = "homes"

    /** Today: a task, pickup day, calendar or briefing change (contract §8). */
    const val TODAY = "today"

    /**
     * Client-only, as the server sends no topic for them: an order, a booking or a "What do you need?" request moved on;
     * a bill, a quote or a payment did; a letter was opened or put away. Marked by the live order events ([StoreSync]) and
     * by the person's own writes ([app.pantopus.android.data.api.net.OwnChangesInterceptor]).
     */
    const val ORDERS = "orders"
    const val MONEY = "money"
    const val MAIL = "mail"

    /** Client-only: something Pantopus does for the person was turned on, paused, changed or deleted. */
    const val TAKEN_CARE = "taken-care"
}

/** The store's keys, one per endpoint and parameters it caches, with their kind and change topics (contract §4, §8). */
@Suppress("TooManyFunctions") // Declarative endpoint keys form the single audited cache allowlist.
object StoreKeys {
    fun relationships(
        status: String?,
        limit: Int = 50,
        offset: Int = 0,
    ) = StoreKey<RelationshipsListResponse>(
        "api/relationships",
        mapOf("status" to status, "limit" to limit.toString(), "offset" to offset.toString()),
        kind = StoreKind.PEOPLE,
        topics = setOf(StoreTopics.PROFILE_ME, StoreTopics.CONNECTIONS),
    )

    val pendingConnections =
        StoreKey<PendingRequestsResponse>(
            "api/relationships/requests/pending",
            kind = StoreKind.PEOPLE,
            topics = setOf(StoreTopics.PROFILE_ME, StoreTopics.CONNECTIONS),
        )
    val sentConnections =
        StoreKey<SentRequestsResponse>(
            "api/relationships/requests/sent",
            kind = StoreKind.PEOPLE,
            topics = setOf(StoreTopics.PROFILE_ME, StoreTopics.CONNECTIONS),
        )
    val blockedConnections =
        StoreKey<BlockedRelationshipsResponse>(
            "api/relationships/blocked",
            kind = StoreKind.PEOPLE,
            topics = setOf(StoreTopics.PROFILE_ME, StoreTopics.CONNECTIONS),
        )

    /** Search privacy preferences are copied in memory and removed after a PATCH. */
    val privacySettings =
        StoreKey<PrivacySettingsResponse>(
            "api/privacy/settings",
            kind = StoreKind.YOU,
            topics = setOf(StoreTopics.PROFILE_ME),
        )

    /** Private bookmarks use the account-scoped phone copy so saved-place Today can open offline. */
    val savedPlaces =
        StoreKey<SavedPlacesListResponse>(
            "api/saved-places",
            kind = StoreKind.YOU,
            topics = setOf(StoreTopics.HOMES, StoreTopics.TODAY),
            type = SavedPlacesListResponse::class.java,
        )

    /** Public Today facts for the viewer's saved place; a deleted bookmark refuses the copy. */
    fun savedPlaceToday(id: String) =
        StoreKey<PlaceIntelligence>(
            "api/saved-places/$id/today",
            kind = StoreKind.TODAY,
            topics = setOf(StoreTopics.TODAY, "place:$id"),
            type = PlaceIntelligence::class.java,
        )

    /**
     * Around you (Today's second half) for a Home: kept, saved on the phone, so Today opens with its At home | Around
     * you switch instead of growing it once the read answers. Every look still reads it again.
     */
    fun homeAround(homeId: String) =
        StoreKey<AroundYouDto>(
            "api/homes/$homeId/around",
            kind = StoreKind.TODAY,
            type = AroundYouDto::class.java,
        )

    /** Around you for the viewer's saved place, kept the same way. */
    fun savedPlaceAround(id: String) =
        StoreKey<AroundYouDto>(
            "api/saved-places/$id/around",
            kind = StoreKind.TODAY,
            type = AroundYouDto::class.java,
        )

    /** Public preview shared by the saved-address root and its details. */
    fun savedPlacePreview(id: String) =
        StoreKey<PlacePreview>(
            "api/saved-places/$id/preview",
            kind = StoreKind.TODAY,
            topics = setOf(StoreTopics.HOMES, StoreTopics.TODAY, "place:$id"),
            type = PlacePreview::class.java,
        )

    /** My Homes: one source for every screen that lists the viewer's homes. */
    val myHomes =
        StoreKey<MyHomesResponse>(
            "api/homes/my-homes",
            kind = StoreKind.HOMES,
            topics = setOf(StoreTopics.HOMES),
            type = MyHomesResponse::class.java,
            saveWhen = { reply -> reply.homes.all { it.showsInListBeforeRecheck } },
        )

    /**
     * The viewer's own claims: a claim makes its Home theirs only once it's approved, so until then My homes, the Place
     * root and Today name the ones in review. Saved on the phone like My Homes, so a cold start lands on them at once.
     */
    val myClaims =
        StoreKey<MyOwnershipClaimsResponse>(
            "api/homes/my-ownership-claims",
            kind = StoreKind.HOMES,
            topics = setOf(StoreTopics.HOMES),
            type = MyOwnershipClaimsResponse::class.java,
        )

    /**
     * The sections the Today tab renders (contract §8 "Today on the phones"): weather and its sky, air, alerts, the
     * sun, "Good day to…", radon, the address calendar, the home and block for the sky drawing, and the ballot card.
     */
    val TODAY_SECTIONS: List<PlaceSectionId> =
        listOf(
            PlaceSectionId.WEATHER,
            PlaceSectionId.AIR_QUALITY,
            PlaceSectionId.ALERTS,
            PlaceSectionId.SUNRISE_SUNSET,
            PlaceSectionId.GOOD_DAY_TO,
            PlaceSectionId.LEAD_RADON,
            PlaceSectionId.ADDRESS_CALENDAR,
            PlaceSectionId.YOUR_HOME,
            PlaceSectionId.BLOCK_DENSITY,
            PlaceSectionId.CIVIC_ELECTION,
        )

    /** `?sections=` as the server reads it. */
    val todaySectionsQuery: String = TODAY_SECTIONS.joinToString(",") { it.raw }

    /** The viewer's notification and briefing preferences (their own settings). */
    val notificationPreferences =
        StoreKey<NotificationPreferences>(
            "api/hub/preferences",
            kind = StoreKind.YOU,
            topics = setOf("profile:me"),
            type = NotificationPreferences::class.java,
        )

    /** All Support Trains the viewer participates in, for My trains and Invitations. */
    val mySupportTrains =
        StoreKey<SupportTrainsListResponse>(
            "api/activities/support-trains/me/support-trains",
            mapOf("pages" to "all"),
            kind = StoreKind.SUPPORT_TRAINS,
            topics = setOf("supporttrain:*"),
        )

    /** Memory-only title and slots; the mixed detail reply's sensitive fields never enter this key. */
    fun supportTrain(id: String) =
        StoreKey<SupportTrainDetailDto>(
            "api/activities/support-trains/$id",
            kind = StoreKind.SUPPORT_TRAINS,
            topics = setOf("supporttrain:$id"),
        )

    /** Support Trains near [latitude], [longitude] (rounded with [roundCoordinate] before they get here). */
    fun nearbySupportTrains(
        latitude: Double,
        longitude: Double,
    ) = StoreKey<SupportTrainsNearbyResponse>(
        "api/activities/support-trains/nearby",
        mapOf("latitude" to latitude.toString(), "longitude" to longitude.toString(), "limit" to "40"),
        kind = StoreKind.SUPPORT_TRAINS,
        topics = setOf("supporttrain:*"),
    )

    /** Three decimals (about 110 m): a key, and the request it names, for a nearby search. */
    fun roundCoordinate(value: Double): Double = kotlin.math.round(value * COORDINATE_SCALE) / COORDINATE_SCALE

    private const val COORDINATE_SCALE = 1000.0

    /** The area the viewer chose in the Nearby context bar (`GET /api/location`; kind You: fresh 10 minutes). */
    val viewingLocation = StoreKey<ViewingLocationPayload>("api/location", kind = StoreKind.YOU, topics = setOf(StoreTopics.PROFILE_ME))

    /** Client-only: the chosen area (or none) outlives the process, so saved Pulse and map pages open cold and offline. */
    val viewingArea =
        StoreKey<SavedViewingArea>("client/viewing-area", kind = StoreKind.YOU, type = SavedViewingArea::class.java)

    /** Post pins only; household pins must always pass their own current access check. */
    @Suppress("LongParameterList")
    fun mapPosts(
        south: Double,
        west: Double,
        north: Double,
        east: Double,
        postType: String?,
        surface: String?,
    ) = StoreKey<PostsMapResponse>(
        "api/posts/map",
        mapOf(
            "south" to south.toString(),
            "west" to west.toString(),
            "north" to north.toString(),
            "east" to east.toString(),
            "layers" to "posts",
            "limit" to "200",
            "postType" to postType?.takeIf(String::isNotBlank),
            "surface" to surface?.takeIf(String::isNotBlank),
        ),
        kind = StoreKind.NEARBY,
        topics = setOf(StoreTopics.POSTS, StoreTopics.PROFILE_ME),
        type = PostsMapResponse::class.java,
        saveWhen = { reply -> reply.markers.all { it.layerType == "post" } },
    )

    /** The first page of one feed query (contract §4 "Nearby": fresh 2 minutes); later pages are never stored. */
    fun feedFirstPage(query: FeedQuery) =
        StoreKey<FeedResponse>(
            "api/posts/feed",
            mapOf(
                "surface" to query.surface,
                "latitude" to query.latitude?.toString(),
                "longitude" to query.longitude?.toString(),
                "radiusMiles" to query.radiusMiles?.toString(),
                "postType" to query.postType,
                "topic" to query.topic,
                "sportsMode" to query.sportsMode,
                "eventKey" to query.eventKey,
                "limit" to FeedQuery.PAGE_SIZE.toString(),
            ),
            kind = StoreKind.NEARBY,
            topics = setOf(StoreTopics.POSTS),
            type = FeedResponse::class.java,
        )

    fun publicProfile(
        identifier: String,
        byUsername: Boolean = false,
    ) = StoreKey<PublicProfileDto>(
        "api/users/${if (byUsername) "username" else "id"}/$identifier",
        kind = StoreKind.PEOPLE,
        topics = setOf("profile:$identifier", StoreTopics.PROFILE_ME, StoreTopics.CHATS),
    )

    fun userPosts(
        userId: String,
        limit: Int,
        includeArchived: Boolean,
    ) = StoreKey<MyPostsResponse>(
        "api/posts/user/$userId",
        mapOf("limit" to limit.toString(), "include_archived" to includeArchived.takeIf { it }?.toString()),
        kind = StoreKind.POST,
        topics = setOf(StoreTopics.POSTS, "profile:$userId"),
    )

    /**
     * A person's posts on their profile, read as feed rows for the Pulse card, with the posts they reposted
     * (`include_reposts`). Its own entry (`shape`, never sent) so it can't meet a [userPosts] reply of another type.
     */
    fun profilePosts(userId: String) =
        StoreKey<FeedResponse>(
            "api/posts/user/$userId",
            mapOf("limit" to PROFILE_POSTS_LIMIT.toString(), "include_reposts" to "true", "shape" to "feed"),
            kind = StoreKind.POST,
            topics = setOf(StoreTopics.POSTS, "profile:$userId"),
        )

    /** How many of a person's latest posts their profile shows. */
    const val PROFILE_POSTS_LIMIT = 50

    fun savedPosts(limit: Int) =
        StoreKey<SavedPostsResponse>(
            "api/posts/saved",
            mapOf("limit" to limit.toString()),
            kind = StoreKind.POST,
            topics = setOf(StoreTopics.POSTS, StoreTopics.PROFILE_ME),
        )

    /** My posts' Reposts tab: the first page of `GET /api/posts/reposts`, kept as the Saved tab's is. */
    fun repostedPosts(limit: Int) =
        StoreKey<SavedPostsResponse>(
            "api/posts/reposts",
            mapOf("limit" to limit.toString()),
            kind = StoreKind.POST,
            topics = setOf(StoreTopics.POSTS, StoreTopics.PROFILE_ME),
        )

    val feedPreferences =
        StoreKey<FeedPreferencesResponse>(
            "api/posts/feed-preferences",
            kind = StoreKind.YOU,
            topics = setOf(StoreTopics.PROFILE_ME),
            type = FeedPreferencesResponse::class.java,
        )

    /** One post and its comments (contract §4 "A post": fresh 1 minute, never saved on the phone). */
    fun post(postId: String) =
        StoreKey<PostDetailResponse>("api/posts/$postId", kind = StoreKind.POST, topics = setOf("post:$postId", StoreTopics.POSTS))

    /** The recent message window is saved only through the encrypted, account-scoped chat cache. */
    fun roomMessages(
        roomId: String,
        limit: Int,
        asBusinessUserId: String? = null,
    ) = StoreKey<ChatMessagesResponse>(
        "api/chat/rooms/$roomId/messages",
        mapOf("limit" to limit.toString(), "asBusinessUserId" to asBusinessUserId),
        kind = StoreKind.CONVERSATION,
        topics = setOf("chat:$roomId", StoreTopics.CHATS),
        type = ChatMessagesResponse::class.java,
    )

    fun conversationMessages(
        otherId: String,
        topicId: String?,
        limit: Int,
    ) = StoreKey<ChatMessagesResponse>(
        "api/chat/conversations/$otherId/messages",
        mapOf("limit" to limit.toString(), "topicId" to topicId),
        kind = StoreKind.CONVERSATION,
        topics = setOf("chat:*", StoreTopics.CHATS),
        type = ChatMessagesResponse::class.java,
    )

    /** Topic navigation shares the encrypted history budget and the same account/access lifetime. */
    fun conversationTopics(otherId: String) =
        StoreKey<ConversationTopicsResponse>(
            "api/chat/conversations/$otherId/topics",
            kind = StoreKind.CONVERSATION,
            topics = setOf("chat:*", StoreTopics.CHATS),
            type = ConversationTopicsResponse::class.java,
        )

    /**
     * The Messages list (contract §4 "Messages list"): names, last-message previews and unread counts, fresh for 30
     * seconds, shared by the Messages tab and its badge. Recent message history has a separate encrypted budget.
     */
    val conversations =
        StoreKey<UnifiedConversationsResponse>(
            "api/chat/unified-conversations",
            mapOf("limit" to "100"),
            kind = StoreKind.MESSAGES_LIST,
            topics = setOf(StoreTopics.CHATS, StoreTopics.CHAT_LIST),
            type = UnifiedConversationsResponse::class.java,
        )

    /**
     * A home's Place for the viewer's role (the Place dashboard): every section, kind Place. A claim, verification or
     * household change marks it through `homes`, `home:` and `place:`.
     */
    fun place(homeId: String) =
        StoreKey<PlaceIntelligence>(
            "api/homes/$homeId/intelligence",
            mapOf("ballot" to "1"),
            kind = StoreKind.PLACE,
            topics = setOf("place:$homeId", "home:$homeId", StoreTopics.HOMES),
            type = PlaceIntelligence::class.java,
        )

    /**
     * The Nearby tab's density meter and map cells (contract §4 "Nearby": fresh 2 minutes, saved on the phone). They
     * follow the viewer's place, so a home added, left or verified marks them through `homes`.
     */
    val neighborhoodMeter =
        StoreKey<NeighborhoodMeter>(
            "api/neighborhood/meter",
            kind = StoreKind.NEARBY,
            topics = setOf(StoreTopics.HOMES),
            type = NeighborhoodMeter::class.java,
        )
    val neighborhoodCells =
        StoreKey<NeighborhoodCells>(
            "api/neighborhood/cells",
            kind = StoreKind.NEARBY,
            topics = setOf(StoreTopics.HOMES),
            type = NeighborhoodCells::class.java,
        )

    /** The bell's unread count (kind Notifications: fresh 30 seconds, never saved on the phone). */
    val notificationsUnreadCount =
        StoreKey<NotificationUnreadCountResponse>(
            "api/notifications/unread-count",
            kind = StoreKind.NOTIFICATIONS,
            topics = setOf(StoreTopics.NOTIFICATIONS),
        )

    /** The first page of one notifications list (a zone's context, all or unread); later pages are never stored. */
    fun notificationsFirstPage(
        limit: Int,
        unreadOnly: Boolean?,
        context: String?,
    ) = StoreKey<NotificationsListResponse>(
        "api/notifications",
        mapOf("limit" to "$limit", "offset" to "0", "unread" to unreadOnly?.toString(), "context" to context),
        kind = StoreKind.NOTIFICATIONS,
        topics = setOf(StoreTopics.NOTIFICATIONS),
    )

    /**
     * Today's Needs you card (AI assistant phase 3 contract §6.4): what waits on the viewer. Kept in memory only, as the
     * notifications list is, since it names other people; marked by the changes that move it.
     */
    val needsYou =
        StoreKey<AINeedsYouResponse>(
            "api/ai/needs-you",
            kind = StoreKind.NOTIFICATIONS,
            topics = setOf(StoreTopics.NOTIFICATIONS, StoreTopics.TODAY, StoreTopics.CONNECTIONS, StoreTopics.HOMES),
        )

    /**
     * The simpler Today's Needs you (`taken_care_of`) for the home Today shows, limited to what the app can open. In memory
     * only, as [needsYou]; read again whenever an order, bill, booking, letter, plan or task changes.
     */
    fun needsToday(
        homeId: String?,
        opens: String,
    ) = StoreKey<AINeedsTodayResponse>(
        "api/ai/needs-you",
        mapOf("view" to "today", "home_id" to homeId, "opens" to opens),
        kind = StoreKind.NOTIFICATIONS,
        topics =
            setOf(
                StoreTopics.NOTIFICATIONS, StoreTopics.TODAY, StoreTopics.CONNECTIONS, StoreTopics.HOMES, StoreTopics.ORDERS,
                StoreTopics.MONEY, StoreTopics.MAIL, StoreTopics.TAKEN_CARE, PlanStoreKeys.TOPIC,
            ),
    )

    /** The Taken care of page, in memory only: it names other people. */
    val takenCareOf =
        StoreKey<AITakenCareResponse>(
            "api/ai/taken-care-of",
            kind = StoreKind.NOTIFICATIONS,
            topics =
                setOf(
                    StoreTopics.NOTIFICATIONS,
                    StoreTopics.TODAY,
                    StoreTopics.HOMES,
                    StoreTopics.TAKEN_CARE,
                    StoreTopics.ORDERS,
                    PlanStoreKeys.TOPIC,
                ),
        )

    /** Your week for one home (null: the server's own choice), in memory only: it names other people. */
    fun yourWeek(homeId: String?) =
        StoreKey<WeekDto>(
            "api/ai/week",
            mapOf("home_id" to homeId),
            kind = StoreKind.NOTIFICATIONS,
            topics = setOf(StoreTopics.TODAY, StoreTopics.HOMES, StoreTopics.TAKEN_CARE, PlanStoreKeys.TOPIC),
        )

    /** The viewer's own profile (contract §4 "You": fresh 10 minutes). */
    val ownProfile =
        StoreKey<ProfileResponse>(
            "api/users/profile",
            kind = StoreKind.YOU,
            topics = setOf(StoreTopics.PROFILE_ME),
            type = ProfileResponse::class.java,
        )

    /** The businesses the viewer belongs to (the You tab's Business card). */
    val myBusinesses =
        StoreKey<MyBusinessesResponse>(
            "api/businesses/my-businesses",
            kind = StoreKind.YOU,
            topics = setOf(StoreTopics.PROFILE_ME),
            type = MyBusinessesResponse::class.java,
        )

    /** The viewer's invite progress and invite code (the You tab's invite card). */
    val inviteProgress =
        StoreKey<InviteProgressDto>(
            "api/users/me/invite-progress",
            kind = StoreKind.YOU,
            topics = setOf(StoreTopics.PROFILE_ME),
            type = InviteProgressDto::class.java,
        )
    val inviteCode =
        StoreKey<InviteCodeDto>(
            "api/users/me/invite-code",
            kind = StoreKind.YOU,
            topics = setOf(StoreTopics.PROFILE_ME),
            type = InviteCodeDto::class.java,
        )

    /**
     * A home's dashboard (household data: counts, members, recent activity), kind Homes. Shown from a copy only to
     * owners and household roles (founder decision 3); callers check `MyHome.showsCopyBeforeRecheck` first.
     */
    fun homeDashboard(homeId: String) =
        StoreKey<HomeDashboardResponse>(
            "api/homes/$homeId/dashboard",
            kind = StoreKind.HOMES,
            topics = setOf("home:$homeId", StoreTopics.HOMES),
        )

    /** A home's Today: [TODAY_SECTIONS] of its Place intelligence. */
    fun today(homeId: String) =
        StoreKey<PlaceIntelligence>(
            "api/homes/$homeId/intelligence",
            mapOf("ballot" to "1", "sections" to todaySectionsQuery),
            kind = StoreKind.TODAY,
            topics = setOf("today", "home:$homeId", "place:$homeId"),
            type = PlaceIntelligence::class.java,
        )
}
