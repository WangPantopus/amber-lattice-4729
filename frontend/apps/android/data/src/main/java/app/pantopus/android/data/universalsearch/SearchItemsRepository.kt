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

        /** A page of every one that fits; [near] and [radiusMiles] are Order, book & shop's, which knows where it looks. */
        open suspend fun page(
            query: String,
            page: Int,
            near: ReinventedPoint? = null,
            radiusMiles: Double? = null,
        ): NetworkResult<ItemSearchResponse> {
            val point = near ?: pointWithoutHome()
            return safeApiCall {
                discovery.searchItems(
                    buildMap {
                        put("q", query)
                        point?.let {
                            put("lat", it.latitude.toString())
                            put("lon", it.longitude.toString())
                        }
                        radiusMiles?.let { put("radius_miles", it.toString()) }
                        put("page", page.toString())
                        put("page_size", PAGE_SIZE.toString())
                    },
                )
            }
        }

        /** The item search's answer with a few shops near there (`shops`), for words that found little. */
        open suspend fun shopsNear(
            query: String,
            near: ReinventedPoint?,
            radiusMiles: Double,
        ): NetworkResult<ItemSearchResponse> =
            safeApiCall {
                discovery.searchItems(
                    buildMap {
                        put("q", query)
                        near?.let {
                            put("lat", it.latitude.toString())
                            put("lon", it.longitude.toString())
                        }
                        put("radius_miles", radiusMiles.toString())
                        put("page_size", "1")
                        put("shops", "1")
                    },
                )
            }

        /** With a home the server searches around it, and needs no place from the phone. */
        open suspend fun hasHome(): Boolean = homes.myHomesStored().data?.homes.orEmpty().isNotEmpty()

        /**
         * Where to look for someone whose home the server can't use: [knownPlace], or where the phone is now when it
         * already shares that ([waitMillis] at most). Null when there is neither; it never asks to share it.
         */
        open suspend fun placeToLook(waitMillis: Long = PLACE_WAIT_MILLIS): ReinventedPoint? =
            knownPlace() ?: device.requestCurrent(waitMillis)?.let { ReinventedPoint(it.latitude, it.longitude) }

        /** Null with a home: the server searches around it. Without one, [knownPlace]. */
        open suspend fun pointWithoutHome(): ReinventedPoint? = if (hasHome()) null else knownPlace()

        /**
         * The place the person chose for Pulse or the map, or where the phone was seen lately; the phone is never asked
         * for its location just for this.
         */
        private suspend fun knownPlace(): ReinventedPoint? {
            val chosen = (viewing.current() as? NetworkResult.Success)?.data?.viewingLocation
            return chosen?.let { ReinventedPoint(it.latitude, it.longitude) }
                ?: device.cachedCoordinate()?.let { ReinventedPoint(it.latitude, it.longitude) }
        }

        private companion object {
            const val PAGE_SIZE = 20

            /** As long as the business map waits for the phone's place. */
            const val PLACE_WAIT_MILLIS = 3_000L
        }
    }
