package app.pantopus.android.data.api.models.calls

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass

/** The other person on a call (`backend/routes/calls.js`), as chats name them. */
@JsonClass(generateAdapter = true)
data class CallPersonDto(
    val id: String,
    val name: String,
    @Json(name = "photo_url") val photoUrl: String? = null,
)

/** A call as this person sees it. */
@JsonClass(generateAdapter = true)
data class VoiceCallDto(
    val id: String,
    @Json(name = "room_id") val roomId: String,
    /** "incoming" or "outgoing". */
    val direction: String,
    /** "ringing", "active" or "ended". */
    val state: String,
    /** Once ended: answered, missed, cancelled, declined, busy or failed. */
    val outcome: String? = null,
    val other: CallPersonDto,
    /** The device each side is on; the other devices of the same person are not on the call. */
    @Json(name = "caller_endpoint_id") val callerEndpointId: String? = null,
    @Json(name = "callee_endpoint_id") val calleeEndpointId: String? = null,
    @Json(name = "ring_seconds_left") val ringSecondsLeft: Int = 0,
) {
    val isIncoming: Boolean get() = direction == "incoming"
    val myEndpointId: String? get() = if (isIncoming) calleeEndpointId else callerEndpointId

    /** A call only moves forward: an older frame that arrives late changes nothing. */
    val rank: Int
        get() =
            when (state) {
                "ringing" -> 0
                "active" -> 1
                else -> 2
            }
}

/** The relay the sound goes through, for one device on one call. */
@JsonClass(generateAdapter = true)
data class IceServerDto(
    val urls: List<String>,
    val username: String? = null,
    val credential: String? = null,
)

@JsonClass(generateAdapter = true)
data class CallAvailabilityResponse(
    @Json(name = "can_call") val canCall: Boolean,
    val person: CallPersonDto? = null,
)

@JsonClass(generateAdapter = true)
data class CallResponse(
    val call: VoiceCallDto,
)

/** A start or an answer, with the relay for this device. */
@JsonClass(generateAdapter = true)
data class CallConnectionResponse(
    /** On a start: "ringing", "busy" (they are on another call) or "theirs" (they are calling this person now: answer that). */
    val result: String? = null,
    val call: VoiceCallDto,
    @Json(name = "ice_servers") val iceServers: List<IceServerDto> = emptyList(),
    /** "relay": never a direct connection, which would show each person the other's internet address. */
    @Json(name = "ice_transport_policy") val iceTransportPolicy: String = "relay",
)

@JsonClass(generateAdapter = true)
data class CallStartBody(
    @Json(name = "user_id") val userId: String,
    @Json(name = "endpoint_id") val endpointId: String,
)

@JsonClass(generateAdapter = true)
data class CallEndpointBody(
    @Json(name = "endpoint_id") val endpointId: String,
)

@JsonClass(generateAdapter = true)
data class CallEndBody(
    @Json(name = "endpoint_id") val endpointId: String,
    val failed: Boolean,
)

@JsonClass(generateAdapter = true)
data class CallDeviceBody(
    val token: String,
    val platform: String = "android",
)

@JsonClass(generateAdapter = true)
data class CallDeviceResponse(
    val ok: Boolean = false,
)
