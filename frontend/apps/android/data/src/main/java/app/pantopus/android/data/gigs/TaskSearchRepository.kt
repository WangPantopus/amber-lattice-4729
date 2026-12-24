package app.pantopus.android.data.gigs

import app.pantopus.android.data.api.models.gigs.GigsListResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.location.LocationProvider
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The one search of open tasks, for the Tasks feed's own search and for Search: `GET /api/gigs?search=`, around where
 * the phone is (when it is shared), however far, with the nearest first. Without a place, the newest first.
 */
@Singleton
open class TaskSearchRepository
    @Inject
    constructor(
        private val gigs: GigsRepository,
        private val location: LocationProvider,
    ) {
        /** The phone was asked for its place already: it isn't asked again with every letter. */
        private var looked = false

        open suspend fun page(
            words: String,
            category: String? = null,
            offset: Int = 0,
            limit: Int = PAGE_SIZE,
        ): NetworkResult<GigsListResponse> {
            val here = location.cachedCoordinate() ?: if (looked) null else location.requestCurrent()
            looked = true
            return gigs.list(
                category = category,
                sort = NEAREST_FIRST.takeIf { here != null },
                latitude = here?.latitude,
                longitude = here?.longitude,
                radiusMiles = EVERYWHERE_MILES.takeIf { here != null },
                limit = limit,
                offset = offset,
                search = words,
            )
        }

        companion object {
            const val PAGE_SIZE = 20
            private const val NEAREST_FIRST = "distance"

            /** The server's widest: a search leaves no task out for being far. */
            private const val EVERYWHERE_MILES = 25_000.0
        }
    }
