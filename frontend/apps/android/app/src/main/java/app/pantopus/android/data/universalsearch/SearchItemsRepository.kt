package app.pantopus.android.data.universalsearch

import app.pantopus.android.data.api.models.businessdiscovery.ItemSearchResponse
import app.pantopus.android.data.api.models.universalsearch.UniversalSearchItemsResponse
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.BusinessDiscoveryApi
import app.pantopus.android.data.api.services.UniversalSearchApi
import app.pantopus.android.data.homes.HomesRepository
import app.pantopus.android.data.location.LocationProvider
import app.pantopus.android.data.location.ViewingLocationRepository
import app.pantopus.android.data.pulse.ReinventedPoint
import javax.inject.Inject
import javax.inject.Singleton

/** The things local businesses sell, for the main Search: around the person's home, or a place they already chose. */
@Singleton
open class SearchItemsRepository
    @Inject
    constructor(
        private val search: UniversalSearchApi,
        private val discovery: BusinessDiscoveryApi,
        private val homes: HomesRepository,
        private val viewing: ViewingLocationRepository,
        private val device: LocationProvider,
    ) {
        /** The best few for "All"; null when there are none to show, whatever the reason. */
        open suspend fun few(query: String): UniversalSearchItemsResponse? {
            val point = pointWithoutHome()
            val answer = safeApiCall { search.items(query, point?.latitude, point?.longitude) }
            return (answer as? NetworkResult.Success)?.data?.takeIf { !it.items.isNullOrEmpty() }
        }

        /** A page of every one that fits. */
        open suspend fun page(
            query: String,
            page: Int,
        ): NetworkResult<ItemSearchResponse> {
            val point = pointWithoutHome()
            return safeApiCall {
                discovery.searchItems(
                    buildMap {
                        put("q", query)
                        point?.let {
                            put("lat", it.latitude.toString())
                            put("lon", it.longitude.toString())
                        }
                        put("page", page.toString())
                        put("page_size", PAGE_SIZE.toString())
                    },
                )
            }
        }

        /**
         * Null with a home: the server searches around it. Without one, the place the person chose for Pulse or the map,
         * or where the phone was seen lately; the phone is never asked for its location just for this.
         */
        open suspend fun pointWithoutHome(): ReinventedPoint? {
            if (homes.myHomesStored().data?.homes.orEmpty().isNotEmpty()) return null
            val chosen = (viewing.current() as? NetworkResult.Success)?.data?.viewingLocation
            return chosen?.let { ReinventedPoint(it.latitude, it.longitude) }
                ?: device.cachedCoordinate()?.let { ReinventedPoint(it.latitude, it.longitude) }
        }

        private companion object {
            const val PAGE_SIZE = 20
        }
    }
