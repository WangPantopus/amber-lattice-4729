@file:Suppress("PackageNaming")

package app.pantopus.android.data.api.models.scheduling

import com.squareup.moshi.FromJson
import com.squareup.moshi.JsonReader
import com.squareup.moshi.JsonWriter
import com.squareup.moshi.ToJson

/**
 * The time and the person a booking showed when its change was decided (`reviewed` in the request). Another one by now
 * answers `409 BOOKING_CHANGED`, and nothing is changed. An older server ignores it.
 */
data class ReviewedBooking(
    val startAt: String,
    /** Nobody has it yet: sent as null, or the server would compare the time alone. */
    val hostUserId: String?,
)

/** One of several visits as they were on the screen: [ReviewedBooking] with whose it is. */
data class ShownVisit(
    val id: String,
    val startAt: String,
    val hostUserId: String?,
)

/** What this booking shows now, to send with a change to it. */
fun BookingDto.reviewed(): ReviewedBooking? = startAt?.let { ReviewedBooking(startAt = it, hostUserId = hostUserId) }

/** Writes `host_user_id: null`, which Moshi leaves out by default. */
class ReviewedBookingJsonAdapter {
    @ToJson
    fun toJson(
        writer: JsonWriter,
        value: ReviewedBooking?,
    ) {
        if (value == null) {
            writer.nullValue()
            return
        }
        writer.shown(id = null, startAt = value.startAt, hostUserId = value.hostUserId)
    }

    @ToJson
    fun toJson(
        writer: JsonWriter,
        value: ShownVisit,
    ) = writer.shown(id = value.id, startAt = value.startAt, hostUserId = value.hostUserId)

    private fun JsonWriter.shown(
        id: String?,
        startAt: String,
        hostUserId: String?,
    ) {
        val previous = serializeNulls
        serializeNulls = true
        try {
            beginObject()
            if (id != null) name("id").value(id)
            name("start_at").value(startAt)
            name("host_user_id").value(hostUserId)
            endObject()
        } finally {
            serializeNulls = previous
        }
    }

    /** Requests only; Moshi wants both directions. */
    @FromJson
    fun fromJson(reader: JsonReader): ReviewedBooking? {
        reader.skipValue()
        return null
    }

    @FromJson
    fun visitFromJson(reader: JsonReader): ShownVisit? {
        reader.skipValue()
        return null
    }
}
