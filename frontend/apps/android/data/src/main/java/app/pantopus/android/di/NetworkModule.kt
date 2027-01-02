package app.pantopus.android.di

import app.pantopus.android.data.BuildConfig
import app.pantopus.android.data.ai.AiNotice
import app.pantopus.android.data.ai.AiNoticeInterceptor
import app.pantopus.android.data.api.ApiService
import app.pantopus.android.data.api.models.aroundyou.AroundYouMagazineDto
import app.pantopus.android.data.api.models.aroundyou.LocalBriefDto
import app.pantopus.android.data.api.models.aroundyou.MagazineAlertDto
import app.pantopus.android.data.api.models.aroundyou.MagazineCoverageDto
import app.pantopus.android.data.api.models.aroundyou.MagazineTopicDto
import app.pantopus.android.data.api.models.aroundyou.MagazineUpcomingDto
import app.pantopus.android.data.api.models.aroundyou.StoryActionItemDto
import app.pantopus.android.data.api.models.aroundyou.StoryBriefDto
import app.pantopus.android.data.api.models.aroundyou.StoryBriefSectionDto
import app.pantopus.android.data.api.models.aroundyou.StoryCardDto
import app.pantopus.android.data.api.models.aroundyou.StoryDetailDto
import app.pantopus.android.data.api.models.aroundyou.StoryHeroDto
import app.pantopus.android.data.api.models.aroundyou.StoryKeyFactDto
import app.pantopus.android.data.api.models.aroundyou.StoryLinkDto
import app.pantopus.android.data.api.models.aroundyou.StoryMediaItemDto
import app.pantopus.android.data.api.models.aroundyou.StoryReactionDto
import app.pantopus.android.data.api.models.aroundyou.StorySourceDto
import app.pantopus.android.data.api.models.aroundyou.StorySourcePreviewDto
import app.pantopus.android.data.api.models.aroundyou.StoryThumbnailDto
import app.pantopus.android.data.api.models.aroundyou.StoryTimelineEntryDto
import app.pantopus.android.data.api.models.common.TolerantJsonAdapterFactory
import app.pantopus.android.data.api.models.deals.TolerantDeals
import app.pantopus.android.data.api.models.feed.AroundYouStoryFacts
import app.pantopus.android.data.api.models.feed.FeedConversation
import app.pantopus.android.data.api.models.feed.FeedPost
import app.pantopus.android.data.api.models.feed.FeedQuotedPost
import app.pantopus.android.data.api.models.feed.FeedRepostedBy
import app.pantopus.android.data.api.models.homes.UploadEvidenceRequestJsonAdapter
import app.pantopus.android.data.api.models.notifications.NotificationDto
import app.pantopus.android.data.api.models.place.PlaceMoneyFigure
import app.pantopus.android.data.api.models.place.PlaceMoneyLead
import app.pantopus.android.data.api.models.place.PlaceMoneyTrend
import app.pantopus.android.data.api.models.place.PlacePreviewGlanceRow
import app.pantopus.android.data.api.models.place.PlacePreviewLayout
import app.pantopus.android.data.api.models.place.PlacePreviewMoney
import app.pantopus.android.data.api.models.place.PlacePreviewNotChecked
import app.pantopus.android.data.api.models.posts.MyPostDto
import app.pantopus.android.data.api.models.posts.PostCommentDto
import app.pantopus.android.data.api.models.posts.PostDetailDto
import app.pantopus.android.data.api.net.ApiOrigin
import app.pantopus.android.data.api.net.ApiOriginHeaderGuard
import app.pantopus.android.data.api.net.OwnChangesInterceptor
import app.pantopus.android.data.api.net.PlansBizInterceptor
import app.pantopus.android.data.api.net.ProfilePartsInterceptor
import app.pantopus.android.data.api.net.RetryInterceptor
import app.pantopus.android.data.api.net.SafeHttpLoggingInterceptor
import app.pantopus.android.data.api.net.ShownMarksInterceptor
import app.pantopus.android.data.api.net.UtcTimestampInterceptor
import app.pantopus.android.data.api.net.WriteResendGuard
import app.pantopus.android.data.api.services.AccountDeletionApi
import app.pantopus.android.data.api.services.AdminApi
import app.pantopus.android.data.api.services.AroundYouApi
import app.pantopus.android.data.api.services.AudienceProfileApi
import app.pantopus.android.data.api.services.AuthApi
import app.pantopus.android.data.api.services.AwayApi
import app.pantopus.android.data.api.services.BeaconProfileApi
import app.pantopus.android.data.api.services.BlockFoundersApi
import app.pantopus.android.data.api.services.BlocksApi
import app.pantopus.android.data.api.services.BroadcastReadApi
import app.pantopus.android.data.api.services.BusinessCatalogApi
import app.pantopus.android.data.api.services.BusinessClaimApi
import app.pantopus.android.data.api.services.BusinessDiscoveryApi
import app.pantopus.android.data.api.services.BusinessFinanceApi
import app.pantopus.android.data.api.services.BusinessFoundingApi
import app.pantopus.android.data.api.services.BusinessInvoicesApi
import app.pantopus.android.data.api.services.BusinessMoneyApi
import app.pantopus.android.data.api.services.BusinessPagesApi
import app.pantopus.android.data.api.services.BusinessPosApi
import app.pantopus.android.data.api.services.BusinessPostsApi
import app.pantopus.android.data.api.services.BusinessQuotesApi
import app.pantopus.android.data.api.services.BusinessTeamApi
import app.pantopus.android.data.api.services.BusinessesApi
import app.pantopus.android.data.api.services.CardCountApi
import app.pantopus.android.data.api.services.CatalogImportApi
import app.pantopus.android.data.api.services.ConnectApi
import app.pantopus.android.data.api.services.ConnectionsApi
import app.pantopus.android.data.api.services.DispatchApi
import app.pantopus.android.data.api.services.EarnOffersApi
import app.pantopus.android.data.api.services.FeedActionsApi
import app.pantopus.android.data.api.services.FilesApi
import app.pantopus.android.data.api.services.FollowingApi
import app.pantopus.android.data.api.services.FridgeCardsApi
import app.pantopus.android.data.api.services.GeoApi
import app.pantopus.android.data.api.services.GigReassignmentApi
import app.pantopus.android.data.api.services.GigSavedSearchesApi
import app.pantopus.android.data.api.services.GigViewerBidApi
import app.pantopus.android.data.api.services.GigsApi
import app.pantopus.android.data.api.services.GoodsApi
import app.pantopus.android.data.api.services.GuestClaimApi
import app.pantopus.android.data.api.services.HolidayCardsApi
import app.pantopus.android.data.api.services.HomeAdminApi
import app.pantopus.android.data.api.services.HomeClaimReviewApi
import app.pantopus.android.data.api.services.HomeDashboardApi
import app.pantopus.android.data.api.services.HomeDiscoveryApi
import app.pantopus.android.data.api.services.HomeFastVerifyApi
import app.pantopus.android.data.api.services.HomeGuestPassesApi
import app.pantopus.android.data.api.services.HomeIssuesApi
import app.pantopus.android.data.api.services.HomeMembersApi
import app.pantopus.android.data.api.services.HomeOwnershipClaimApi
import app.pantopus.android.data.api.services.HomeOwnershipSecurityApi
import app.pantopus.android.data.api.services.HomePetsApi
import app.pantopus.android.data.api.services.HomePrivacyApi
import app.pantopus.android.data.api.services.HomePrivateEvidenceApi
import app.pantopus.android.data.api.services.HomeRecordApi
import app.pantopus.android.data.api.services.HomeSettingsApi
import app.pantopus.android.data.api.services.HomeTaskMediaApi
import app.pantopus.android.data.api.services.HomeTasksApi
import app.pantopus.android.data.api.services.HomesApi
import app.pantopus.android.data.api.services.HubApi
import app.pantopus.android.data.api.services.IdeasApi
import app.pantopus.android.data.api.services.IdentityCenterApi
import app.pantopus.android.data.api.services.ListingOffersApi
import app.pantopus.android.data.api.services.ListingTradesApi
import app.pantopus.android.data.api.services.ListingsMutationApi
import app.pantopus.android.data.api.services.ListingsReadApi
import app.pantopus.android.data.api.services.LocalProfilesApi
import app.pantopus.android.data.api.services.LocalRequestsApi
import app.pantopus.android.data.api.services.MailComposeApi
import app.pantopus.android.data.api.services.MailDayApi
import app.pantopus.android.data.api.services.MailOffersApi
import app.pantopus.android.data.api.services.MailboxApi
import app.pantopus.android.data.api.services.MailboxCheckApi
import app.pantopus.android.data.api.services.MailboxCommunityApi
import app.pantopus.android.data.api.services.MailboxDocumentApi
import app.pantopus.android.data.api.services.MailboxKeepsakeApi
import app.pantopus.android.data.api.services.MailboxPackageApi
import app.pantopus.android.data.api.services.MailboxPartyApi
import app.pantopus.android.data.api.services.MailboxRecordsApi
import app.pantopus.android.data.api.services.MailboxTasksApi
import app.pantopus.android.data.api.services.MailboxV2Api
import app.pantopus.android.data.api.services.MailboxVaultApi
import app.pantopus.android.data.api.services.MatchedBusinessesApi
import app.pantopus.android.data.api.services.MembershipApi
import app.pantopus.android.data.api.services.MomentsApi
import app.pantopus.android.data.api.services.MoneyApi
import app.pantopus.android.data.api.services.NeighborhoodApi
import app.pantopus.android.data.api.services.NotificationPreferencesApi
import app.pantopus.android.data.api.services.NotificationsApi
import app.pantopus.android.data.api.services.OffersApi
import app.pantopus.android.data.api.services.PayLinksApi
import app.pantopus.android.data.api.services.PaymentHistoryApi
import app.pantopus.android.data.api.services.PaymentsApi
import app.pantopus.android.data.api.services.PenNamesApi
import app.pantopus.android.data.api.services.PersonaEditApi
import app.pantopus.android.data.api.services.PhoneVerificationApi
import app.pantopus.android.data.api.services.PlaceApi
import app.pantopus.android.data.api.services.PlanExtrasApi
import app.pantopus.android.data.api.services.PlansApi
import app.pantopus.android.data.api.services.PostPrecheckApi
import app.pantopus.android.data.api.services.PostsApi
import app.pantopus.android.data.api.services.PostsMapApi
import app.pantopus.android.data.api.services.PrivacyApi
import app.pantopus.android.data.api.services.PrivacyHandshakeApi
import app.pantopus.android.data.api.services.ProfessionalApi
import app.pantopus.android.data.api.services.ProfileInsightsApi
import app.pantopus.android.data.api.services.ProfilePageApi
import app.pantopus.android.data.api.services.PulseApi
import app.pantopus.android.data.api.services.RealRentApi
import app.pantopus.android.data.api.services.ReceiptsApi
import app.pantopus.android.data.api.services.RecordWatchApi
import app.pantopus.android.data.api.services.RelationshipsApi
import app.pantopus.android.data.api.services.ResidencyClaimsApi
import app.pantopus.android.data.api.services.ResidencyLettersApi
import app.pantopus.android.data.api.services.ReviewsApi
import app.pantopus.android.data.api.services.RewardsApi
import app.pantopus.android.data.api.services.SavedApi
import app.pantopus.android.data.api.services.SavedPlacesApi
import app.pantopus.android.data.api.services.SchedulingApi
import app.pantopus.android.data.api.services.SchedulingPublicApi
import app.pantopus.android.data.api.services.ServiceBookingApi
import app.pantopus.android.data.api.services.SportsApi
import app.pantopus.android.data.api.services.StorefrontOrdersApi
import app.pantopus.android.data.api.services.StudioApi
import app.pantopus.android.data.api.services.SupportFeedbackApi
import app.pantopus.android.data.api.services.SupportTrainActionsApi
import app.pantopus.android.data.api.services.SupportTrainsApi
import app.pantopus.android.data.api.services.TableRequestsApi
import app.pantopus.android.data.api.services.TenantApi
import app.pantopus.android.data.api.services.TokenAcceptApi
import app.pantopus.android.data.api.services.TransactionReviewsApi
import app.pantopus.android.data.api.services.TransactionsApi
import app.pantopus.android.data.api.services.UniversalSearchApi
import app.pantopus.android.data.api.services.UnlistedApi
import app.pantopus.android.data.api.services.UploadApi
import app.pantopus.android.data.api.services.UserReportsApi
import app.pantopus.android.data.api.services.UserSocialApi
import app.pantopus.android.data.api.services.UsersApi
import app.pantopus.android.data.api.services.ViewingLocationApi
import app.pantopus.android.data.api.services.WalletApi
import app.pantopus.android.data.api.services.WeekApi
import app.pantopus.android.data.auth.AuthInterceptor
import app.pantopus.android.data.auth.DPoPReplayGuard
import app.pantopus.android.data.auth.DeviceIdentityInterceptor
import app.pantopus.android.data.auth.StepUpInterceptor
import app.pantopus.android.data.auth.TokenAuthenticator
import app.pantopus.android.data.chats.ChatMediaInterceptor
import app.pantopus.android.data.store.ScreenStore
import com.squareup.moshi.Moshi
import com.squareup.moshi.adapters.Rfc3339DateJsonAdapter
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import io.sentry.android.okhttp.SentryOkHttpInterceptor
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.moshi.MoshiConverterFactory
import java.time.Instant
import java.util.concurrent.TimeUnit
import javax.inject.Named
import javax.inject.Provider
import javax.inject.Singleton

private const val CONNECT_TIMEOUT_SECONDS = 15L
private const val READ_WRITE_TIMEOUT_SECONDS = 30L
private const val UPLOAD_ANSWER_SECONDS = 300

/** Qualifier for the unauthenticated client serving Calendarly `/api/public/…`. */
internal const val PUBLIC_SCHEDULING = "publicScheduling"

@Module
@InstallIn(SingletonComponent::class)
@Suppress("TooManyFunctions")
object NetworkModule {
    // One line for each adapter.
    @Suppress("LongMethod")
    @Provides
    @Singleton
    fun provideMoshi(): Moshi =
        Moshi
            .Builder()
            // Custom serializers must be registered ahead of the
            // generic Kotlin factory so they win the lookup. The
            // UploadEvidenceRequest one omits optional fields when
            // null instead of writing JSON `null`.
            .add(UploadEvidenceRequestJsonAdapter())
            // A chat message's Moment is read with its signed picture link and saved without it.
            .add(app.pantopus.android.data.api.models.moments.ChatMomentRefJsonAdapter())
            // T2 hub preferences: partial PUT body that must emit the
            // changed keys only, plus explicit JSON null when quiet
            // hours are cleared.
            .add(app.pantopus.android.data.api.models.hub.NotificationPreferencesPatchJsonAdapter())
            .add(app.pantopus.android.data.api.models.businesses.BusinessServiceAreaJsonAdapter())
            // Booking page `cancellation_policy`: a preset name, free text or an object (jsonb).
            .add(app.pantopus.android.data.api.models.scheduling.CancellationPolicyValueJsonAdapter())
            // C2 catalog item write: a full-form editor body whose cleared
            // fields must reach the backend as explicit JSON null.
            .add(app.pantopus.android.data.api.models.businesses.BusinessCatalogItemRequestJsonAdapter())
            .add(app.pantopus.android.data.api.models.localrequests.LocalRequestNullsJsonAdapter())
            .add(app.pantopus.android.data.api.models.homes.BillDecimalAdapter())
            .add(app.pantopus.android.data.api.models.homes.MaintenanceCostJsonAdapter())
            .add(app.pantopus.android.data.api.models.homes.UpdateMaintenanceRequestJsonAdapter())
            // A post edit's cleared event end goes out as explicit JSON null.
            .add(app.pantopus.android.data.api.models.posts.PostUpdateRequestJsonAdapter())
            // The booking a change was decided on: nobody having it goes out as explicit JSON null.
            .add(app.pantopus.android.data.api.models.scheduling.ReviewedBookingJsonAdapter())
            // My posts' replies: each post read as a row and as the feed's post its Pulse card draws.
            .add(app.pantopus.android.data.api.models.posts.FeedFormPostsAdapterFactory)
            // How neighbors see you: "no photo" goes out as explicit JSON null.
            .add(app.pantopus.android.data.api.models.identity.LocalProfileUpdateRequestJsonAdapter())
            .add(app.pantopus.android.data.api.models.homes.PollOptionAdapter())
            .add(app.pantopus.android.data.api.models.homes.RecordProvenanceAdapterFactory)
            .add(app.pantopus.android.data.api.models.gigs.GigStopJsonAdapterFactory)
            // `gig.items` stored as a JSON string by older writers reads as the list inside it.
            .add(app.pantopus.android.data.api.models.gigs.GigItemsJsonAdapterFactory)
            // Payments earnings/spending: the summary arrives both nested and
            // spread at the envelope root, in snake_case and camelCase.
            .add(app.pantopus.android.data.api.models.payments.PaymentsEarningsJsonAdapter())
            // Place Intelligence: the envelope's payload type depends on
            // the sibling `id` field (hand-written adapter), and the Place
            // display vocabularies decode unknown values to UNKNOWN.
            .add(app.pantopus.android.data.api.models.place.PlaceSectionEnvelopeAdapterFactory())
            .add(app.pantopus.android.data.api.models.place.PlaceEnumAdapterFactory)
            // The deal agent's answers: a null reads as missing, an odd line is left out (deals/TolerantDeals.kt).
            .add(TolerantDeals)
            // Pulse build S2: a newer backend may add post types, enum values and fields, or send null for a field.
            // Posts, one post, comments and notifications read around that instead of failing the whole reply.
            .add(
                TolerantJsonAdapterFactory(
                    setOf(
                        FeedPost::class.java,
                        MyPostDto::class.java,
                        PostCommentDto::class.java,
                        PostDetailDto::class.java,
                        NotificationDto::class.java,
                        // The lookup's glance lines and could-not-check names (LOOKUPORDER): an odd line is skipped.
                        PlacePreviewGlanceRow::class.java,
                        PlacePreviewNotChecked::class.java,
                        // Around you's magazine and Story Reader (CONTRACT §3): one story, source, chip or line that
                        // can't be read is left out; a field sent as null takes its default.
                        AroundYouMagazineDto::class.java,
                        MagazineTopicDto::class.java,
                        MagazineUpcomingDto::class.java,
                        MagazineCoverageDto::class.java,
                        StoryCardDto::class.java,
                        StorySourcePreviewDto::class.java,
                        StoryReactionDto::class.java,
                        StoryMediaItemDto::class.java,
                        MagazineAlertDto::class.java,
                        StoryHeroDto::class.java,
                        StoryActionItemDto::class.java,
                        StoryBriefDto::class.java,
                        StoryLinkDto::class.java,
                        StoryDetailDto::class.java,
                        StoryBriefSectionDto::class.java,
                        StoryKeyFactDto::class.java,
                        StoryTimelineEntryDto::class.java,
                        StorySourceDto::class.java,
                        LocalBriefDto::class.java,
                        StoryThumbnailDto::class.java,
                    ),
                    // A post's quoted post and its "reposted" line read as none when they can't be read (contract §9).
                    // The lookup's order and money parts likewise: the lookup still shows in the built-in order.
                    // So do the reply preview and the story facts Today's Around you sends.
                    optionalTypes =
                        setOf(
                            FeedQuotedPost::class.java,
                            FeedRepostedBy::class.java,
                            PlacePreviewLayout::class.java,
                            PlacePreviewMoney::class.java,
                            PlaceMoneyFigure::class.java,
                            PlaceMoneyTrend::class.java,
                            PlaceMoneyLead::class.java,
                            FeedConversation::class.java,
                            AroundYouStoryFacts::class.java,
                            // The magazine and its optional parts (also tolerant above): a magazine, story, alert, hero,
                            // action, brief or prev/next link that can't be read is none, and the page still shows.
                            AroundYouMagazineDto::class.java,
                            StoryCardDto::class.java,
                            MagazineAlertDto::class.java,
                            StoryHeroDto::class.java,
                            StoryActionItemDto::class.java,
                            StoryBriefDto::class.java,
                            StoryLinkDto::class.java,
                            // A story's picture (CONTRACT §7b): one that can't be read is none; the card keeps its tile.
                            StoryThumbnailDto::class.java,
                        ),
                ),
            )
            .add(Instant::class.java, Rfc3339DateJsonAdapter().nullSafe())
            // "Pulse, reinvented": the new Pulse tab's lists are read item by item (`@Lossy`), so one odd item never
            // costs the screen. Only those lists carry the mark; nothing of today's reads through it.
            .add(app.pantopus.android.data.api.models.reinvented.LossyListAdapterFactory)
            .addLast(KotlinJsonAdapterFactory())
            .build()

    @Provides
    @Singleton
    fun provideRetryInterceptor(): RetryInterceptor = RetryInterceptor()

    @Provides
    @Singleton
    @Suppress("LongParameterList") // one per interceptor
    fun provideOkHttpClient(
        authInterceptor: AuthInterceptor,
        deviceIdentityInterceptor: DeviceIdentityInterceptor,
        stepUpInterceptor: StepUpInterceptor,
        tokenAuthenticator: TokenAuthenticator,
        retryInterceptor: RetryInterceptor,
        dpopReplayGuard: DPoPReplayGuard,
        chatMediaInterceptor: ChatMediaInterceptor,
        screenStore: Provider<ScreenStore>,
        aiNotice: AiNotice,
    ): OkHttpClient {
        val logging = SafeHttpLoggingInterceptor(enabled = BuildConfig.DEBUG)
        val apiOrigin = ApiOrigin()
        // No HTTP cache: replies carry door codes, medical cards, the wallet and the profile, and OkHttp's disk
        // cache kept them while signed in. Coil keeps images in its own cache (PantopusApplication).
        return OkHttpClient
            .Builder()
            .addInterceptor(chatMediaInterceptor)
            // Who runs Pantopus AI is told, and agreed to, before anything goes to it.
            .addInterceptor(AiNoticeInterceptor(apiOrigin, aiNotice))
            // The server cleans and stores a chat's photos and videos before it answers. Giving up on a 100 MB video after
            // the usual wait meant sending all of it again.
            .addInterceptor { chain ->
                val upload = chain.request().url.encodedPath.startsWith("/api/upload/chat-media/")
                (if (upload) chain.withReadTimeout(UPLOAD_ANSWER_SECONDS, TimeUnit.SECONDS) else chain).proceed(chain.request())
            }
            // Outermost: UTC timestamps reach Moshi as "Z", which Android 8–13 can parse.
            .addInterceptor(UtcTimestampInterceptor())
            // `biz=1` and `more=1` on the Plans routes: this build can draw a business's plan (Plans with businesses),
            // an online plan and the four newer kinds (Plans steps 3 and 4).
            .addInterceptor(PlansBizInterceptor(apiOrigin))
            // X-Pantopus-Profile-Parts on the profile page: the parts this build draws (the rest come as `notice` rows).
            .addInterceptor(ProfilePartsInterceptor(apiOrigin))
            // An order, bill, booking or letter changed on this phone: the lists that name it are read again.
            .addInterceptor(OwnChangesInterceptor(apiOrigin, screenStore))
            // The server's word that it showed this person a shop, for an order there.
            .addInterceptor(ShownMarksInterceptor(apiOrigin))
            // X-Client-Platform + X-Device-Id on every API request (both clients).
            // This client also loads Coil images; other hosts get neither header nor the bearer.
            .addInterceptor(deviceIdentityInterceptor)
            // Per network attempt, first: a request (or redirect hop) for another host carries no API credential.
            .addNetworkInterceptor(ApiOriginHeaderGuard(apiOrigin))
            .addNetworkInterceptor(authInterceptor.dispatchGuardInterceptor())
            // Per network attempt: OkHttp's own re-send of a DPoP call gets a fresh proof.
            .addNetworkInterceptor(dpopReplayGuard)
            // Per network attempt: OkHttp never re-sends a write that may have arrived.
            .addNetworkInterceptor(WriteResendGuard())
            // Bearer (API origin only) + pre-flight refresh when the access token is about to expire.
            .addInterceptor(authInterceptor)
            // 403 STEP_UP_REQUIRED -> step-up UI -> retry once with X-Step-Up.
            .addInterceptor(stepUpInterceptor)
            // Silent token refresh + replay on 401 (OkHttp-driven retry).
            .authenticator(tokenAuthenticator)
            .addInterceptor(retryInterceptor)
            .addInterceptor(logging)
            .addInterceptor(SentryOkHttpInterceptor(app.pantopus.android.data.observability.scrubbedHttpSpan))
            // Images keep following http -> https redirects. Plain http goes nowhere but local dev hosts
            // (network_security_config), and a hop off the API's scheme, host or port carries no credential.
            .connectTimeout(CONNECT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .readTimeout(READ_WRITE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .writeTimeout(READ_WRITE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .build()
    }

    @Provides
    @Singleton
    fun provideRetrofit(
        client: OkHttpClient,
        moshi: Moshi,
    ): Retrofit =
        Retrofit
            .Builder()
            .baseUrl(BuildConfig.PANTOPUS_API_BASE_URL.trimEnd('/') + "/")
            .client(client)
            .addConverterFactory(MoshiConverterFactory.create(moshi))
            .build()

    // Dedicated refresh stack — a separate OkHttp client (its own dispatcher,
    // NO AuthInterceptor / TokenAuthenticator). TokenAuthenticator runs the
    // refresh from inside an OkHttp dispatcher thread; routing it through the
    // main client risks a deadlock when a burst of concurrent 401s pins every
    // per-host slot. A separate dispatcher always has a free slot, and omitting
    // the authenticator guarantees no refresh-of-the-refresh recursion.
    // It also carries the unauthenticated /api/auth/resume + /challenge and
    // the proof-carrying /logout. Only the identity headers ride along
    // (X-Client-Platform, X-Device-Id) — the DPoP proof is per call.
    @Provides
    @Singleton
    @Named("authRefresh")
    fun provideRefreshOkHttpClient(
        deviceIdentityInterceptor: DeviceIdentityInterceptor,
        dpopReplayGuard: DPoPReplayGuard,
    ): OkHttpClient =
        OkHttpClient
            .Builder()
            .addInterceptor(deviceIdentityInterceptor)
            // Per network attempt, first: a redirect hop for another host carries no proof, bearer or device id.
            .addNetworkInterceptor(ApiOriginHeaderGuard(ApiOrigin()))
            // Per network attempt: OkHttp's own re-send of a refresh gets a fresh proof. No [WriteResendGuard] here: asked
            // again at once, the server repeats a rotated token; asked later with the old one, it ends the session.
            .addNetworkInterceptor(dpopReplayGuard)
            .followSslRedirects(false)
            .connectTimeout(CONNECT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .readTimeout(READ_WRITE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .writeTimeout(READ_WRITE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .build()

    /**
     * Dedicated **unauthenticated** client for Calendarly's public booking
     * surface (`/api/public/…`). The default [provideOkHttpClient] always
     * installs [app.pantopus.android.data.auth.AuthInterceptor], which would
     * attach a stale/absent `Authorization` header (and trigger sign-out on a
     * 401) on the signed-out invitee flow. This client omits it entirely while
     * keeping retry/logging/Sentry; a platform header is added for parity.
     */
    @Provides
    @Singleton
    @Named(PUBLIC_SCHEDULING)
    fun providePublicSchedulingOkHttpClient(retryInterceptor: RetryInterceptor): OkHttpClient {
        val logging = SafeHttpLoggingInterceptor(enabled = BuildConfig.DEBUG)
        val platformHeader =
            Interceptor { chain ->
                chain.proceed(
                    chain
                        .request()
                        .newBuilder()
                        .header(DeviceIdentityInterceptor.HEADER_PLATFORM, DeviceIdentityInterceptor.CLIENT_PLATFORM)
                        .build(),
                )
            }
        return OkHttpClient
            .Builder()
            .addInterceptor(platformHeader)
            .addNetworkInterceptor(WriteResendGuard())
            .addInterceptor(retryInterceptor)
            .addInterceptor(logging)
            .addInterceptor(SentryOkHttpInterceptor(app.pantopus.android.data.observability.scrubbedHttpSpan))
            .connectTimeout(CONNECT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .readTimeout(READ_WRITE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .writeTimeout(READ_WRITE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .build()
    }

    @Provides
    @Singleton
    @Named("authRefresh")
    fun provideRefreshRetrofit(
        @Named("authRefresh") client: OkHttpClient,
        moshi: Moshi,
    ): Retrofit =
        Retrofit
            .Builder()
            .baseUrl(BuildConfig.PANTOPUS_API_BASE_URL.trimEnd('/') + "/")
            .client(client)
            .addConverterFactory(MoshiConverterFactory.create(moshi))
            .build()

    /**
     * Retrofit for the public client. Same backend origin as the authed one
     * (the `/api/public/…` paths live on `PANTOPUS_API_BASE_URL`) but a
     * SEPARATE, auth-free client.
     */
    @Provides
    @Singleton
    @Named(PUBLIC_SCHEDULING)
    fun providePublicSchedulingRetrofit(
        @Named(PUBLIC_SCHEDULING) client: OkHttpClient,
        moshi: Moshi,
    ): Retrofit =
        Retrofit
            .Builder()
            .baseUrl(BuildConfig.PANTOPUS_API_BASE_URL.trimEnd('/') + "/")
            .client(client)
            .addConverterFactory(MoshiConverterFactory.create(moshi))
            .build()

    @Provides
    @Singleton
    @Named("authRefresh")
    fun provideRefreshAuthApi(
        @Named("authRefresh") retrofit: Retrofit,
    ): AuthApi = retrofit.create(AuthApi::class.java)

    // Per-feature interfaces — new code should depend on these directly.

    @Provides @Singleton
    fun provideSchedulingApi(retrofit: Retrofit): SchedulingApi = retrofit.create(SchedulingApi::class.java)

    @Provides @Singleton
    fun provideSchedulingPublicApi(
        @Named(PUBLIC_SCHEDULING) retrofit: Retrofit,
    ): SchedulingPublicApi = retrofit.create(SchedulingPublicApi::class.java)

    @Provides @Singleton
    fun provideAuthApi(retrofit: Retrofit): AuthApi = retrofit.create(AuthApi::class.java)

    @Provides @Singleton
    fun provideUsersApi(retrofit: Retrofit): UsersApi = retrofit.create(UsersApi::class.java)

    @Provides @Singleton
    fun provideUserSocialApi(retrofit: Retrofit): UserSocialApi = retrofit.create(UserSocialApi::class.java)

    @Provides @Singleton
    fun provideHubApi(retrofit: Retrofit): HubApi = retrofit.create(HubApi::class.java)

    @Provides @Singleton
    fun provideNotificationPreferencesApi(retrofit: Retrofit): NotificationPreferencesApi =
        retrofit.create(NotificationPreferencesApi::class.java)

    @Provides @Singleton
    fun provideWalletApi(retrofit: Retrofit): WalletApi = retrofit.create(WalletApi::class.java)

    @Provides @Singleton
    fun providePaymentsApi(retrofit: Retrofit): PaymentsApi = retrofit.create(PaymentsApi::class.java)

    @Provides @Singleton
    fun providePaymentHistoryApi(retrofit: Retrofit): PaymentHistoryApi = retrofit.create(PaymentHistoryApi::class.java)

    @Provides @Singleton
    fun provideConnectApi(retrofit: Retrofit): ConnectApi = retrofit.create(ConnectApi::class.java)

    @Provides @Singleton
    fun provideBusinessDiscoveryApi(retrofit: Retrofit): BusinessDiscoveryApi = retrofit.create(BusinessDiscoveryApi::class.java)

    @Provides @Singleton
    fun provideBusinessesApi(retrofit: Retrofit): BusinessesApi = retrofit.create(BusinessesApi::class.java)

    /** Fast business onboarding: find, prove, business file (`business_claim` / `business_file`). */
    @Provides @Singleton
    fun provideBusinessClaimApi(retrofit: Retrofit): BusinessClaimApi = retrofit.create(BusinessClaimApi::class.java)

    /** First-50 founding-business offer (status + claim). */
    @Provides @Singleton
    fun provideBusinessFoundingApi(retrofit: Retrofit): BusinessFoundingApi = retrofit.create(BusinessFoundingApi::class.java)

    /** Broadcast read receipts fired from the public Beacon profile. */
    @Provides @Singleton
    fun provideBroadcastReadApi(retrofit: Retrofit): BroadcastReadApi = retrofit.create(BroadcastReadApi::class.java)

    @Provides @Singleton
    fun provideBusinessInvoicesApi(retrofit: Retrofit): BusinessInvoicesApi = retrofit.create(BusinessInvoicesApi::class.java)

    @Provides @Singleton
    fun provideBusinessFinanceApi(retrofit: Retrofit): BusinessFinanceApi = retrofit.create(BusinessFinanceApi::class.java)

    /** Wave A business money: the Money hub, pay-links, refunds, statement, people you know, businesses that know me. */
    @Provides @Singleton
    fun provideBusinessMoneyApi(retrofit: Retrofit): BusinessMoneyApi = retrofit.create(BusinessMoneyApi::class.java)

    /** Paying a business by link or at its counter. */
    @Provides @Singleton
    fun providePayLinksApi(retrofit: Retrofit): PayLinksApi = retrofit.create(PayLinksApi::class.java)

    /** Saving a receipt paid without an account to one. */
    @Provides @Singleton
    fun provideGuestClaimApi(retrofit: Retrofit): GuestClaimApi = retrofit.create(GuestClaimApi::class.java)

    /** Everything the person has with businesses, in one list. */
    @Provides @Singleton
    fun provideTransactionsApi(retrofit: Retrofit): TransactionsApi = retrofit.create(TransactionsApi::class.java)

    /** Receipts, invoices and quotes as PDFs. */
    @Provides @Singleton
    fun provideReceiptsApi(retrofit: Retrofit): ReceiptsApi = retrofit.create(ReceiptsApi::class.java)

    /** Wave E: a business's mail campaigns and coupon scanner, and a resident's Local Offers. */
    @Provides @Singleton
    fun provideMailOffersApi(retrofit: Retrofit): MailOffersApi = retrofit.create(MailOffersApi::class.java)

    @Provides @Singleton
    fun provideMoneyApi(retrofit: Retrofit): MoneyApi = retrofit.create(MoneyApi::class.java)

    /** Wave C: online booking on a business's service. */
    @Provides @Singleton
    fun provideServiceBookingApi(retrofit: Retrofit): ServiceBookingApi = retrofit.create(ServiceBookingApi::class.java)

    /** Wave C: a business's quotes in chat. */
    @Provides @Singleton
    fun provideBusinessQuotesApi(retrofit: Retrofit): BusinessQuotesApi = retrofit.create(BusinessQuotesApi::class.java)

    /** New public tasks shown to a business that asked for such work. */
    @Provides @Singleton
    fun provideLocalRequestsApi(retrofit: Retrofit): LocalRequestsApi = retrofit.create(LocalRequestsApi::class.java)

    /** "What do you need?" (Track A, Real-World Dispatch Stage 2): private quotes and rebooks. */
    @Provides @Singleton
    fun provideDispatchApi(retrofit: Retrofit): DispatchApi = retrofit.create(DispatchApi::class.java)

    /** Goods on the dispatch engine (Track A 2C): selling, renting, lending, giving away, Demand Watch. */
    @Provides @Singleton
    fun provideGoodsApi(retrofit: Retrofit): GoodsApi = retrofit.create(GoodsApi::class.java)

    @Provides @Singleton
    fun provideBusinessTeamApi(retrofit: Retrofit): BusinessTeamApi = retrofit.create(BusinessTeamApi::class.java)

    /** Wave D — storefront orders, the catalog importer and POS sync. */
    @Provides
    @Singleton
    fun provideStorefrontOrdersApi(retrofit: Retrofit): StorefrontOrdersApi = retrofit.create(StorefrontOrdersApi::class.java)

    /** Wave 1 — proving the account's own mobile number. */
    @Provides
    @Singleton
    fun providePhoneVerificationApi(retrofit: Retrofit): PhoneVerificationApi = retrofit.create(PhoneVerificationApi::class.java)

    /** Wave 1 — punch cards and gift cards. */
    @Provides
    @Singleton
    fun provideRewardsApi(retrofit: Retrofit): RewardsApi = retrofit.create(RewardsApi::class.java)

    @Provides
    @Singleton
    fun provideCatalogImportApi(retrofit: Retrofit): CatalogImportApi = retrofit.create(CatalogImportApi::class.java)

    @Provides
    @Singleton
    fun provideBusinessPosApi(retrofit: Retrofit): BusinessPosApi = retrofit.create(BusinessPosApi::class.java)

    /** C2 — owner catalog CRUD (categories + items + reorder). */
    @Provides @Singleton
    fun provideBusinessCatalogApi(retrofit: Retrofit): BusinessCatalogApi = retrofit.create(BusinessCatalogApi::class.java)

    /** C2 — "post as this business" from the owner dashboard. */
    @Provides @Singleton
    fun provideBusinessPostsApi(retrofit: Retrofit): BusinessPostsApi = retrofit.create(BusinessPostsApi::class.java)

    @Provides @Singleton
    fun provideBusinessPagesApi(retrofit: Retrofit): BusinessPagesApi = retrofit.create(BusinessPagesApi::class.java)

    @Provides @Singleton
    fun provideHomesApi(retrofit: Retrofit): HomesApi = retrofit.create(HomesApi::class.java)

    @Provides
    @Singleton
    fun provideHomePrivateEvidenceApi(retrofit: Retrofit): HomePrivateEvidenceApi = retrofit.create(HomePrivateEvidenceApi::class.java)

    /** H6 — per-home owner claim review (ownership + residency claims). */
    @Provides @Singleton
    fun provideHomeClaimReviewApi(retrofit: Retrofit): HomeClaimReviewApi = retrofit.create(HomeClaimReviewApi::class.java)

    /** H1 — dashboard aggregate + Home Intelligence reads. */
    @Provides @Singleton
    fun provideHomeDashboardApi(retrofit: Retrofit): HomeDashboardApi = retrofit.create(HomeDashboardApi::class.java)

    @Provides @Singleton
    fun provideHomePetsApi(retrofit: Retrofit): HomePetsApi = retrofit.create(HomePetsApi::class.java)

    @Provides @Singleton
    fun provideHomeTasksApi(retrofit: Retrofit): HomeTasksApi = retrofit.create(HomeTasksApi::class.java)

    @Provides
    @Singleton
    fun provideHomeTaskMediaApi(retrofit: Retrofit): HomeTaskMediaApi = retrofit.create(HomeTaskMediaApi::class.java)

    @Provides @Singleton
    fun provideHomeIssuesApi(retrofit: Retrofit): HomeIssuesApi = retrofit.create(HomeIssuesApi::class.java)

    @Provides @Singleton
    fun provideHomeMembersApi(retrofit: Retrofit): HomeMembersApi = retrofit.create(HomeMembersApi::class.java)

    @Provides @Singleton
    fun provideHomeAdminApi(retrofit: Retrofit): HomeAdminApi = retrofit.create(HomeAdminApi::class.java)

    @Provides @Singleton
    fun provideHomeOwnershipClaimApi(retrofit: Retrofit): HomeOwnershipClaimApi = retrofit.create(HomeOwnershipClaimApi::class.java)

    @Provides @Singleton
    fun provideHomeGuestPassesApi(retrofit: Retrofit): HomeGuestPassesApi = retrofit.create(HomeGuestPassesApi::class.java)

    @Provides @Singleton
    fun provideHomeFastVerifyApi(retrofit: Retrofit): HomeFastVerifyApi = retrofit.create(HomeFastVerifyApi::class.java)

    @Provides @Singleton
    fun provideHomePrivacyApi(retrofit: Retrofit): HomePrivacyApi = retrofit.create(HomePrivacyApi::class.java)

    /** A14.1 per-home settings mutations (inline rename). */
    @Provides @Singleton
    fun provideHomeSettingsApi(retrofit: Retrofit): HomeSettingsApi = retrofit.create(HomeSettingsApi::class.java)

    /** A12.1 Find-or-Add-Home discovery + join-an-existing-home routes. */
    @Provides @Singleton
    fun provideHomeDiscoveryApi(retrofit: Retrofit): HomeDiscoveryApi = retrofit.create(HomeDiscoveryApi::class.java)

    @Provides @Singleton
    fun provideHomeOwnershipSecurityApi(retrofit: Retrofit): HomeOwnershipSecurityApi =
        retrofit.create(HomeOwnershipSecurityApi::class.java)

    @Provides @Singleton
    fun provideTenantApi(retrofit: Retrofit): TenantApi = retrofit.create(TenantApi::class.java)

    @Provides @Singleton
    fun provideFilesApi(retrofit: Retrofit): FilesApi = retrofit.create(FilesApi::class.java)

    @Provides @Singleton
    fun provideMailboxApi(retrofit: Retrofit): MailboxApi = retrofit.create(MailboxApi::class.java)

    @Provides @Singleton
    fun provideHolidayCardsApi(retrofit: Retrofit): HolidayCardsApi = retrofit.create(HolidayCardsApi::class.java)

    /** Over the client with no account on it ([PUBLIC_SCHEDULING]). */
    @Provides @Singleton
    fun provideCardCountApi(
        @Named(PUBLIC_SCHEDULING) retrofit: Retrofit,
    ): CardCountApi = retrofit.create(CardCountApi::class.java)

    @Provides @Singleton
    fun provideMailboxV2Api(retrofit: Retrofit): MailboxV2Api = retrofit.create(MailboxV2Api::class.java)

    @Provides @Singleton
    fun provideMailboxTasksApi(retrofit: Retrofit): MailboxTasksApi = retrofit.create(MailboxTasksApi::class.java)

    @Provides @Singleton
    fun provideMailboxPackageApi(retrofit: Retrofit): MailboxPackageApi = retrofit.create(MailboxPackageApi::class.java)

    @Provides @Singleton
    fun provideMailboxCommunityApi(retrofit: Retrofit): MailboxCommunityApi = retrofit.create(MailboxCommunityApi::class.java)

    @Provides @Singleton
    fun provideMailboxRecordsApi(retrofit: Retrofit): MailboxRecordsApi = retrofit.create(MailboxRecordsApi::class.java)

    @Provides @Singleton
    fun provideMailboxKeepsakeApi(retrofit: Retrofit): MailboxKeepsakeApi = retrofit.create(MailboxKeepsakeApi::class.java)

    @Provides @Singleton
    fun provideMailboxPartyApi(retrofit: Retrofit): MailboxPartyApi = retrofit.create(MailboxPartyApi::class.java)

    @Provides @Singleton
    fun provideMailboxVaultApi(retrofit: Retrofit): MailboxVaultApi = retrofit.create(MailboxVaultApi::class.java)

    @Provides @Singleton
    fun provideMailboxDocumentApi(retrofit: Retrofit): MailboxDocumentApi = retrofit.create(MailboxDocumentApi::class.java)

    @Provides @Singleton
    fun provideMailDayApi(retrofit: Retrofit): MailDayApi = retrofit.create(MailDayApi::class.java)

    @Provides @Singleton
    fun provideEarnOffersApi(retrofit: Retrofit): EarnOffersApi = retrofit.create(EarnOffersApi::class.java)

    @Provides @Singleton
    fun providePostsApi(retrofit: Retrofit): PostsApi = retrofit.create(PostsApi::class.java)

    @Provides @Singleton
    fun providePostPrecheckApi(retrofit: Retrofit): PostPrecheckApi = retrofit.create(PostPrecheckApi::class.java)

    @Provides @Singleton
    fun provideSportsApi(retrofit: Retrofit): SportsApi = retrofit.create(SportsApi::class.java)

    @Provides @Singleton
    fun provideViewingLocationApi(retrofit: Retrofit): ViewingLocationApi = retrofit.create(ViewingLocationApi::class.java)

    @Provides @Singleton
    fun provideFeedActionsApi(retrofit: Retrofit): FeedActionsApi = retrofit.create(FeedActionsApi::class.java)

    @Provides
    @Singleton
    fun providePostsMapApi(retrofit: Retrofit): PostsMapApi = retrofit.create(PostsMapApi::class.java)

    @Provides @Singleton
    fun provideUploadApi(retrofit: Retrofit): UploadApi = retrofit.create(UploadApi::class.java)

    @Provides @Singleton
    fun provideRelationshipsApi(retrofit: Retrofit): RelationshipsApi = retrofit.create(RelationshipsApi::class.java)

    /** S5 — Connections Sent / Blocked / disconnect / unblock routes. */
    @Provides @Singleton
    fun provideConnectionsApi(retrofit: Retrofit): ConnectionsApi = retrofit.create(ConnectionsApi::class.java)

    @Provides @Singleton
    fun provideFollowingApi(retrofit: Retrofit): FollowingApi = retrofit.create(FollowingApi::class.java)

    @Provides @Singleton
    fun provideMatchedBusinessesApi(retrofit: Retrofit): MatchedBusinessesApi = retrofit.create(MatchedBusinessesApi::class.java)

    @Provides @Singleton
    fun provideProfileInsightsApi(retrofit: Retrofit): ProfileInsightsApi = retrofit.create(ProfileInsightsApi::class.java)

    @Provides @Singleton
    fun provideSavedApi(retrofit: Retrofit): SavedApi = retrofit.create(SavedApi::class.java)

    @Provides @Singleton
    fun provideSavedPlacesApi(retrofit: Retrofit): SavedPlacesApi = retrofit.create(SavedPlacesApi::class.java)

    @Provides @Singleton
    fun provideAroundYouApi(retrofit: Retrofit): AroundYouApi = retrofit.create(AroundYouApi::class.java)

    @Provides @Singleton
    fun provideBlocksApi(retrofit: Retrofit): BlocksApi = retrofit.create(BlocksApi::class.java)

    @Provides @Singleton
    fun provideUserReportsApi(retrofit: Retrofit): UserReportsApi = retrofit.create(UserReportsApi::class.java)

    @Provides @Singleton
    fun provideIdeasApi(retrofit: Retrofit): IdeasApi = retrofit.create(IdeasApi::class.java)

    @Provides
    @Singleton
    fun provideWeekApi(retrofit: Retrofit): WeekApi = retrofit.create(WeekApi::class.java)

    @Provides
    @Singleton
    fun provideAwayApi(retrofit: Retrofit): AwayApi = retrofit.create(AwayApi::class.java)

    @Provides
    @Singleton
    fun provideTableRequestsApi(retrofit: Retrofit): TableRequestsApi = retrofit.create(TableRequestsApi::class.java)

    @Provides
    @Singleton
    fun provideGeoApi(retrofit: Retrofit): GeoApi = retrofit.create(GeoApi::class.java)

    @Provides
    @Singleton
    fun providePlaceApi(retrofit: Retrofit): PlaceApi = retrofit.create(PlaceApi::class.java)

    @Provides
    @Singleton
    fun provideHomeRecordApi(retrofit: Retrofit): HomeRecordApi = retrofit.create(HomeRecordApi::class.java)

    @Provides
    @Singleton
    fun provideResidencyLettersApi(retrofit: Retrofit): ResidencyLettersApi = retrofit.create(ResidencyLettersApi::class.java)

    @Provides
    @Singleton
    fun provideMailboxCheckApi(retrofit: Retrofit): MailboxCheckApi = retrofit.create(MailboxCheckApi::class.java)

    @Provides
    @Singleton
    fun provideFridgeCardsApi(retrofit: Retrofit): FridgeCardsApi = retrofit.create(FridgeCardsApi::class.java)

    @Provides
    @Singleton
    fun provideRecordWatchApi(retrofit: Retrofit): RecordWatchApi = retrofit.create(RecordWatchApi::class.java)

    @Provides
    @Singleton
    fun provideRealRentApi(retrofit: Retrofit): RealRentApi = retrofit.create(RealRentApi::class.java)

    @Provides
    @Singleton
    fun provideBlockFoundersApi(retrofit: Retrofit): BlockFoundersApi = retrofit.create(BlockFoundersApi::class.java)

    /** Nearby — the density meter and the cells window (Wedge v2 D2 / §4). */
    @Provides
    @Singleton
    fun provideNeighborhoodApi(retrofit: Retrofit): NeighborhoodApi = retrofit.create(NeighborhoodApi::class.java)

    @Provides
    @Singleton
    fun provideUnlistedApi(retrofit: Retrofit): UnlistedApi = retrofit.create(UnlistedApi::class.java)

    @Provides
    @Singleton
    fun provideResidencyClaimsApi(retrofit: Retrofit): ResidencyClaimsApi = retrofit.create(ResidencyClaimsApi::class.java)

    @Provides
    @Singleton
    fun provideGigsApi(retrofit: Retrofit): GigsApi = retrofit.create(GigsApi::class.java)

    @Provides
    @Singleton
    fun provideGigExtrasApi(retrofit: Retrofit): app.pantopus.android.data.api.services.GigExtrasApi =
        retrofit.create(app.pantopus.android.data.api.services.GigExtrasApi::class.java)

    @Provides
    @Singleton
    fun provideGigSavedSearchesApi(retrofit: Retrofit): GigSavedSearchesApi = retrofit.create(GigSavedSearchesApi::class.java)

    @Provides
    @Singleton
    fun provideGigViewerBidApi(retrofit: Retrofit): GigViewerBidApi = retrofit.create(GigViewerBidApi::class.java)

    @Provides
    @Singleton
    fun provideGigsV2Api(retrofit: Retrofit): app.pantopus.android.data.api.services.GigsV2Api =
        retrofit.create(app.pantopus.android.data.api.services.GigsV2Api::class.java)

    @Provides
    @Singleton
    fun provideGigOwnerActionsApi(retrofit: Retrofit): app.pantopus.android.data.api.services.GigOwnerActionsApi =
        retrofit.create(app.pantopus.android.data.api.services.GigOwnerActionsApi::class.java)

    @Provides
    @Singleton
    fun provideGigReassignmentApi(retrofit: Retrofit): GigReassignmentApi = retrofit.create(GigReassignmentApi::class.java)

    @Provides
    @Singleton
    fun provideGigStopApi(retrofit: Retrofit): app.pantopus.android.data.api.services.GigStopApi =
        retrofit.create(app.pantopus.android.data.api.services.GigStopApi::class.java)

    @Provides
    @Singleton
    fun provideListingsReadApi(retrofit: Retrofit): ListingsReadApi = retrofit.create(ListingsReadApi::class.java)

    @Provides
    @Singleton
    fun provideListingsMutationApi(retrofit: Retrofit): ListingsMutationApi = retrofit.create(ListingsMutationApi::class.java)

    @Provides
    @Singleton
    fun provideListingOffersApi(retrofit: Retrofit): ListingOffersApi = retrofit.create(ListingOffersApi::class.java)

    @Provides
    @Singleton
    fun provideListingTradesApi(retrofit: Retrofit): ListingTradesApi = retrofit.create(ListingTradesApi::class.java)

    @Provides
    @Singleton
    fun providePrivacyApi(retrofit: Retrofit): PrivacyApi = retrofit.create(PrivacyApi::class.java)

    @Provides
    @Singleton
    fun provideAccountDeletionApi(retrofit: Retrofit): AccountDeletionApi = retrofit.create(AccountDeletionApi::class.java)

    @Provides
    @Singleton
    fun provideSupportFeedbackApi(retrofit: Retrofit): SupportFeedbackApi = retrofit.create(SupportFeedbackApi::class.java)

    @Provides
    @Singleton
    fun provideIdentityCenterApi(retrofit: Retrofit): IdentityCenterApi = retrofit.create(IdentityCenterApi::class.java)

    @Provides
    @Singleton
    fun provideLocalProfilesApi(retrofit: Retrofit): LocalProfilesApi = retrofit.create(LocalProfilesApi::class.java)

    @Provides
    @Singleton
    fun provideAudienceProfileApi(retrofit: Retrofit): AudienceProfileApi = retrofit.create(AudienceProfileApi::class.java)

    @Provides
    @Singleton
    fun providePersonaEditApi(retrofit: Retrofit): PersonaEditApi = retrofit.create(PersonaEditApi::class.java)

    @Provides
    @Singleton
    fun provideBeaconProfileApi(retrofit: Retrofit): BeaconProfileApi = retrofit.create(BeaconProfileApi::class.java)

    @Provides
    @Singleton
    fun provideMembershipApi(retrofit: Retrofit): MembershipApi = retrofit.create(MembershipApi::class.java)

    @Provides
    @Singleton
    fun providePrivacyHandshakeApi(retrofit: Retrofit): PrivacyHandshakeApi = retrofit.create(PrivacyHandshakeApi::class.java)

    @Provides @Singleton
    fun provideProfessionalApi(retrofit: Retrofit): ProfessionalApi = retrofit.create(ProfessionalApi::class.java)

    @Provides
    @Singleton
    fun provideTokenAcceptApi(retrofit: Retrofit): TokenAcceptApi = retrofit.create(TokenAcceptApi::class.java)

    @Provides
    @Singleton
    fun provideMailComposeApi(retrofit: Retrofit): MailComposeApi = retrofit.create(MailComposeApi::class.java)

    @Provides
    @Singleton
    fun provideNotificationsApi(retrofit: Retrofit): NotificationsApi = retrofit.create(NotificationsApi::class.java)

    @Provides
    @Singleton
    fun provideOffersApi(retrofit: Retrofit): OffersApi = retrofit.create(OffersApi::class.java)

    @Provides
    @Singleton
    fun provideReviewsApi(retrofit: Retrofit): ReviewsApi = retrofit.create(ReviewsApi::class.java)

    @Provides
    @Singleton
    fun provideTransactionReviewsApi(retrofit: Retrofit): TransactionReviewsApi = retrofit.create(TransactionReviewsApi::class.java)

    @Provides
    @Singleton
    fun provideSupportTrainsApi(retrofit: Retrofit): SupportTrainsApi = retrofit.create(SupportTrainsApi::class.java)

    /** S1 — Support Train write routes (reserve / cancel / organizer management). */
    @Provides
    @Singleton
    fun provideSupportTrainActionsApi(retrofit: Retrofit): SupportTrainActionsApi = retrofit.create(SupportTrainActionsApi::class.java)

    /** Nearby Plans: `/api/plans`, the Plans map layer and the two flags. */
    @Provides
    @Singleton
    fun providePlansApi(retrofit: Retrofit): PlansApi = retrofit.create(PlansApi::class.java)

    /** Plans for the holidays, the six extras: their routes under `/api/plans`. */
    @Provides
    @Singleton
    fun providePlanExtrasApi(retrofit: Retrofit): PlanExtrasApi = retrofit.create(PlanExtrasApi::class.java)

    /** Pantopus Moments: `/api/moments` and the `moments` flag. */
    @Provides
    @Singleton
    fun provideMomentsApi(retrofit: Retrofit): MomentsApi = retrofit.create(MomentsApi::class.java)

    /** "Pulse, reinvented"'s own requests (the Studio's tray, and later its signals and edit). */
    @Provides
    @Singleton
    fun provideStudioApi(retrofit: Retrofit): StudioApi = retrofit.create(StudioApi::class.java)

    /** The profile with sources: `/api/profile-page` (the page, the share parts, the avatar marks). */
    @Provides
    @Singleton
    fun provideProfilePageApi(retrofit: Retrofit): ProfilePageApi = retrofit.create(ProfilePageApi::class.java)

    /** Made-up names (`/api/pen-names/…`): the person's own, the small card, mute and block. */
    @Provides
    @Singleton
    fun providePenNamesApi(retrofit: Retrofit): PenNamesApi = retrofit.create(PenNamesApi::class.java)

    /** Pulse's own routes (`/api/pulse/…`): the asker's keep-open and close (S7). */
    @Provides
    @Singleton
    fun providePulseApi(retrofit: Retrofit): PulseApi = retrofit.create(PulseApi::class.java)

    /** S2 — universal search fan-out across the five search surfaces. */
    @Provides
    @Singleton
    fun provideUniversalSearchApi(retrofit: Retrofit): UniversalSearchApi = retrofit.create(UniversalSearchApi::class.java)

    @Provides
    @Singleton
    fun provideAdminApi(retrofit: Retrofit): AdminApi = retrofit.create(AdminApi::class.java)

    // Legacy aggregate — retained for existing AuthRepository / FeedScreen.
    @Provides @Singleton
    fun provideApiService(retrofit: Retrofit): ApiService = retrofit.create(ApiService::class.java)

    /** "Pulse, reinvented" phase 1: the new Pulse tab's reads (`/api/reinvented/…`), only while its switch is on. */
    @Provides
    @Singleton
    fun provideReinventedApi(retrofit: Retrofit): app.pantopus.android.data.api.services.ReinventedApi =
        retrofit.create(app.pantopus.android.data.api.services.ReinventedApi::class.java)

    /** "Pulse, reinvented" phase 1, one camera: a Pulse post made in the Studio (`POST /api/posts` with `studio`). */
    @Provides
    @Singleton
    fun provideStudioPostApi(retrofit: Retrofit): app.pantopus.android.data.api.services.StudioPostApi =
        retrofit.create(app.pantopus.android.data.api.services.StudioPostApi::class.java)

    /** "Pulse, reinvented" phase 3, together: replies people can see on a Moment (`/api/reinvented/moments/:id/replies`). */
    @Provides
    @Singleton
    fun provideTogetherApi(retrofit: Retrofit): app.pantopus.android.data.api.services.TogetherApi =
        retrofit.create(app.pantopus.android.data.api.services.TogetherApi::class.java)
}
