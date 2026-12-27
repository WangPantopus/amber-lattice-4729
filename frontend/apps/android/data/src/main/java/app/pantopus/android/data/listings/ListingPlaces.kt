package app.pantopus.android.data.listings

import app.pantopus.android.data.api.models.geo.GeoResolveRequest
import app.pantopus.android.data.api.models.geo.GeoSuggestion
import app.pantopus.android.data.api.net.NetworkResult
import app.pantopus.android.data.api.net.safeApiCall
import app.pantopus.android.data.api.services.GeoApi
import app.pantopus.android.data.api.services.HomesApi
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.math.round

/** A point on the map. It can be somebody's home, so it is never written as text. */
data class PlacePoint(
    val latitude: Double,
    val longitude: Double,
) {
    /** To about a kilometer: enough to favor what is nearby. */
    internal val area: PlacePoint get() =
        PlacePoint(
            round(latitude * A_KILOMETER) / A_KILOMETER,
            round(longitude * A_KILOMETER) / A_KILOMETER,
        )

    override fun toString(): String = "PlacePoint"

    companion object {
        private const val A_KILOMETER = 100.0

        /** Null without both, and for 0,0, which stands for "not on file". */
        fun of(
            latitude: Double?,
            longitude: Double?,
        ): PlacePoint? {
            val isMissing = latitude == 0.0 && longitude == 0.0
            return if (latitude == null || longitude == null || isMissing) null else PlacePoint(latitude, longitude)
        }
    }
}

/** Where a thing that is for sale changes hands: the seller's own home, or a place they pick. Without a point no search finds it. */
@Singleton
class ListingPlaces
    @Inject
    constructor(
        private val homes: HomesApi,
        private val geo: GeoApi,
    ) {
        /** The seller's primary home; null: there is none, or its place isn't on file. Its id and its address go nowhere from here. */
        suspend fun home(): NetworkResult<PlacePoint?> =
            safeApiCall { homes.primaryHome().home?.location?.let { PlacePoint.of(it.latitude, it.longitude) } }

        /** Parks, shops and streets for what was typed, nearby ones first. */
        suspend fun find(
            words: String,
            near: PlacePoint?,
        ): NetworkResult<List<GeoSuggestion>> =
            safeApiCall { geo.autocomplete(words, lat = near?.area?.latitude, lng = near?.area?.longitude).suggestions }

        suspend fun pointOf(suggestion: GeoSuggestion): NetworkResult<PlacePoint?> =
            safeApiCall {
                geo.resolve(GeoResolveRequest(suggestion.suggestionId)).normalized.let { PlacePoint.of(it.latitude, it.longitude) }
            }
    }
