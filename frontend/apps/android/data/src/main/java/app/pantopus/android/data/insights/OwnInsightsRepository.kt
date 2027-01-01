package app.pantopus.android.data.insights

import app.pantopus.android.data.api.models.insights.InsightCameBody
import app.pantopus.android.data.api.models.insights.InsightPageDto
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.FeedActionsApi
import app.pantopus.android.data.api.services.OwnInsightsApi
import java.net.URLDecoder
import javax.inject.Inject
import javax.inject.Singleton

/** A person's own insights. Never kept on the phone: they hold money, and who looked changes by the minute. */
@Singleton
class OwnInsightsRepository
    @Inject
    constructor(
        private val api: OwnInsightsApi,
        private val feed: FeedActionsApi,
    ) {
        /** One page by the path the server knows it by, its query included ("money?period=last"). */
        suspend fun page(path: String): NetworkResult<InsightPageDto> {
            val query =
                path.substringAfter('?', "").split('&').filter { '=' in it }.associate { pair ->
                    pair.substringBefore('=') to URLDecoder.decode(pair.substringAfter('='), "UTF-8")
                }
            return safeApiCall { api.page(path.substringBefore('?'), query).page }
        }

        suspend fun sayWhoCame(
            planId: String,
            count: Int?,
        ): NetworkResult<InsightPageDto> = safeApiCall { api.cameToPlan(planId, InsightCameBody(count)).page }

        /** "Mark it solved" on a question of theirs. */
        suspend fun markSolved(postId: String): NetworkResult<Unit> = safeApiCall { feed.solve(postId).let { } }
    }
