package app.pantopus.android.data.api.models.hub

import com.squareup.moshi.FromJson
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import com.squareup.moshi.JsonReader
import com.squareup.moshi.JsonWriter
import com.squareup.moshi.ToJson
import java.time.Instant
import java.time.OffsetDateTime

/**
 * T2 — hub notification / briefing preferences.
 *
 * Shape mirrors the `UserNotificationPreferences` row the backend
 * returns from `GET /api/hub/preferences` (route
 * `backend/routes/hub.js:648`) and echoes back from
 * `PUT /api/hub/preferences` (route `backend/routes/hub.js:716`).
 *
 * Every field is nullable on the wire: the handler returns the raw DB
 * row when one exists (columns can be null) and a hand-built default
 * object when it doesn't. The defaults below are byte-for-byte the
 * handler's own (`hub.js:666-684`).
 */
@JsonClass(generateAdapter = true)
data class NotificationPreferencesResponse(
    @Json(name = "preferences") val preferences: NotificationPreferencesDto,
)

@JsonClass(generateAdapter = true)
data class NotificationPreferencesDto(
    /**
     * Morning briefing — the backend never renamed the `daily_*`
     * columns when the evening briefing was added.
     */
    @Json(name = "daily_briefing_enabled") val dailyBriefingEnabled: Boolean? = null,
    /** `HH:mm`, 24-hour. Joi rejects anything else (`hub.js:699`). */
    @Json(name = "daily_briefing_time_local") val dailyBriefingTimeLocal: String? = null,
    /** IANA zone the briefing times are interpreted in. */
    @Json(name = "daily_briefing_timezone") val dailyBriefingTimezone: String? = null,
    @Json(name = "daily_briefing_prompted_at") val dailyBriefingPromptedAt: String? = null,
    @Json(name = "evening_briefing_enabled") val eveningBriefingEnabled: Boolean? = null,
    @Json(name = "evening_briefing_time_local") val eveningBriefingTimeLocal: String? = null,
    @Json(name = "weather_alerts_enabled") val weatherAlertsEnabled: Boolean? = null,
    @Json(name = "aqi_alerts_enabled") val aqiAlertsEnabled: Boolean? = null,
    @Json(name = "mail_summary_enabled") val mailSummaryEnabled: Boolean? = null,
    @Json(name = "gig_updates_enabled") val gigUpdatesEnabled: Boolean? = null,
    @Json(name = "beacon_push_enabled") val beaconPushEnabled: Boolean? = null,
    @Json(name = "home_reminders_enabled") val homeRemindersEnabled: Boolean? = null,
    /** `HH:mm` or null. A null start means quiet hours are off. */
    @Json(name = "quiet_hours_start_local") val quietHoursStartLocal: String? = null,
    @Json(name = "quiet_hours_end_local") val quietHoursEndLocal: String? = null,
    /** `primary_home | viewing_location | device_location | custom`. */
    @Json(name = "location_mode") val locationMode: String? = null,
    /**
     * Suggestions from Pantopus (AI assistant phase 2 contract §3.4): null until the person chooses, which
     * counts as off.
     */
    @Json(name = "suggestions_enabled") val suggestionsEnabled: Boolean? = null,
    /**
     * "Fewer like this": each muted kind and when its mute ends. A server with Suggestions always answers it
     * (`{}` at least); an older server leaves it out.
     */
    @Json(name = "suggestions_muted") val suggestionsMuted: Map<String, Any?>? = null,
    /** The push about a connection's new Moment (Moments contract v3): default on; an older server leaves it out. */
    @Json(name = "moments_enabled") val momentsEnabled: Boolean? = null,
    /** "How was your visit?", a day after paying or visiting a business (Wave C); null from a server without it. */
    @Json(name = "review_reminders_enabled") val reviewRemindersEnabled: Boolean? = null,
)

/**
 * View-facing projection with the server defaults already resolved, so
 * the view-model never has to repeat the elvis chain.
 */
data class NotificationPreferences(
    val dailyBriefingEnabled: Boolean,
    val dailyBriefingTimeLocal: String,
    val dailyBriefingTimezone: String?,
    val eveningBriefingEnabled: Boolean,
    val eveningBriefingTimeLocal: String,
    val weatherAlertsEnabled: Boolean,
    val aqiAlertsEnabled: Boolean,
    val mailSummaryEnabled: Boolean,
    val gigUpdatesEnabled: Boolean,
    val beaconPushEnabled: Boolean,
    val homeRemindersEnabled: Boolean,
    val quietHoursStartLocal: String?,
    val quietHoursEndLocal: String?,
    val locationMode: String,
    val dailyBriefingPromptedAt: String? = null,
    /** Null: never chosen, which counts as off. */
    val suggestionsEnabled: Boolean? = null,
    /** Muted kinds and when each mute ends (ISO 8601); null on a server without Suggestions. */
    val suggestionsMuted: Map<String, String>? = null,
    /** "Moments from your connections"; null on a server without it, which then has no such switch. */
    val momentsEnabled: Boolean? = null,
    val reviewRemindersEnabled: Boolean? = null,
    /** What Today's brief watches for (the once-only question on At home); an empty answer is "Not now". */
    val briefInterests: BriefInterests? = null,
) {
    /** Mirrors RN (`notification-preferences.tsx:205`). */
    val quietHoursEnabled: Boolean get() = quietHoursStartLocal != null

    /** The server has Suggestions: only then do the switch and the notice show, so nothing sends a key it rejects. */
    val supportsSuggestions: Boolean get() = suggestionsMuted != null

    /** How many kinds of suggestion a "Fewer like this" still mutes: what "Reset" brings back. */
    fun activeSuggestionMutes(now: Instant = Instant.now()): Int =
        suggestionsMuted.orEmpty().values.count { end -> parseInstant(end)?.isAfter(now) == true }

    companion object {
        const val DEFAULT_DAILY_TIME = "07:30"
        const val DEFAULT_EVENING_TIME = "18:00"
        const val MODE_PRIMARY_HOME = "primary_home"
        const val MODE_VIEWING_LOCATION = "viewing_location"
        const val MODE_DEVICE_LOCATION = "device_location"

        fun from(dto: NotificationPreferencesDto): NotificationPreferences =
            NotificationPreferences(
                dailyBriefingEnabled = dto.dailyBriefingEnabled ?: false,
                dailyBriefingTimeLocal = dto.dailyBriefingTimeLocal ?: DEFAULT_DAILY_TIME,
                dailyBriefingTimezone = dto.dailyBriefingTimezone,
                eveningBriefingEnabled = dto.eveningBriefingEnabled ?: true,
                eveningBriefingTimeLocal = dto.eveningBriefingTimeLocal ?: DEFAULT_EVENING_TIME,
                weatherAlertsEnabled = dto.weatherAlertsEnabled ?: true,
                aqiAlertsEnabled = dto.aqiAlertsEnabled ?: true,
                mailSummaryEnabled = dto.mailSummaryEnabled ?: true,
                gigUpdatesEnabled = dto.gigUpdatesEnabled ?: true,
                beaconPushEnabled = dto.beaconPushEnabled ?: true,
                homeRemindersEnabled = dto.homeRemindersEnabled ?: true,
                quietHoursStartLocal = dto.quietHoursStartLocal,
                quietHoursEndLocal = dto.quietHoursEndLocal,
                locationMode = dto.locationMode ?: MODE_PRIMARY_HOME,
                dailyBriefingPromptedAt = dto.dailyBriefingPromptedAt,
                suggestionsEnabled = dto.suggestionsEnabled,
                suggestionsMuted =
                    dto.suggestionsMuted?.entries?.mapNotNull { (kind, end) -> (end as? String)?.let { kind to it } }?.toMap(),
                momentsEnabled = dto.momentsEnabled,
                reviewRemindersEnabled = dto.reviewRemindersEnabled,
            )

        /** `2026-11-19T16:00:00.000Z` or with an offset; null when it isn't a time. */
        private fun parseInstant(raw: String): Instant? =
            runCatching { Instant.parse(raw) }.getOrNull() ?: runCatching { OffsetDateTime.parse(raw).toInstant() }.getOrNull()
    }
}

/**
 * Partial `PUT` body. Joi validates the exact key set at
 * `hub.js:697-714` with `.min(1)`, so only the keys that actually
 * changed go on the wire.
 *
 * [quietHours] is tri-state: `null` leaves both quiet-hours columns
 * alone, a [QuietHoursPatch] writes them — including the explicit JSON
 * `null` that clears them (the schema allows null at `hub.js:708-709`).
 */
data class NotificationPreferencesPatch(
    val dailyBriefingEnabled: Boolean? = null,
    val dailyBriefingTimeLocal: String? = null,
    val eveningBriefingEnabled: Boolean? = null,
    val eveningBriefingTimeLocal: String? = null,
    val weatherAlertsEnabled: Boolean? = null,
    val aqiAlertsEnabled: Boolean? = null,
    val mailSummaryEnabled: Boolean? = null,
    val gigUpdatesEnabled: Boolean? = null,
    val beaconPushEnabled: Boolean? = null,
    val homeRemindersEnabled: Boolean? = null,
    val quietHours: QuietHoursPatch? = null,
    val locationMode: String? = null,
    val dailyBriefingTimezone: String? = null,
    val dailyBriefingPrompted: Boolean? = null,
    val deviceTimezone: String? = null,
    /** Suggestions from Pantopus on or off (the first choice comes from the one-time notice). */
    val suggestionsEnabled: Boolean? = null,
    /** True sends `suggestions_muted: {}`, which ends every "Fewer like this" mute. */
    val clearSuggestionMutes: Boolean? = null,
    /** "Moments from your connections" on or off (sent only to a server that showed the switch). */
    val momentsEnabled: Boolean? = null,
    val reviewRemindersEnabled: Boolean? = null,
    /** What Today's brief watches for (the once-only question on At home); an empty answer is "Not now". */
    val briefInterests: BriefInterests? = null,
) {
    /** Last write wins per key; untouched keys survive the merge. */
    @Suppress("CyclomaticComplexMethod")
    fun mergedWith(newer: NotificationPreferencesPatch): NotificationPreferencesPatch =
        NotificationPreferencesPatch(
            dailyBriefingEnabled = newer.dailyBriefingEnabled ?: dailyBriefingEnabled,
            dailyBriefingTimeLocal = newer.dailyBriefingTimeLocal ?: dailyBriefingTimeLocal,
            eveningBriefingEnabled = newer.eveningBriefingEnabled ?: eveningBriefingEnabled,
            eveningBriefingTimeLocal = newer.eveningBriefingTimeLocal ?: eveningBriefingTimeLocal,
            weatherAlertsEnabled = newer.weatherAlertsEnabled ?: weatherAlertsEnabled,
            aqiAlertsEnabled = newer.aqiAlertsEnabled ?: aqiAlertsEnabled,
            mailSummaryEnabled = newer.mailSummaryEnabled ?: mailSummaryEnabled,
            gigUpdatesEnabled = newer.gigUpdatesEnabled ?: gigUpdatesEnabled,
            beaconPushEnabled = newer.beaconPushEnabled ?: beaconPushEnabled,
            homeRemindersEnabled = newer.homeRemindersEnabled ?: homeRemindersEnabled,
            quietHours = newer.quietHours ?: quietHours,
            locationMode = newer.locationMode ?: locationMode,
            dailyBriefingTimezone = newer.dailyBriefingTimezone ?: dailyBriefingTimezone,
            dailyBriefingPrompted = newer.dailyBriefingPrompted ?: dailyBriefingPrompted,
            deviceTimezone = newer.deviceTimezone ?: deviceTimezone,
            suggestionsEnabled = newer.suggestionsEnabled ?: suggestionsEnabled,
            clearSuggestionMutes = newer.clearSuggestionMutes ?: clearSuggestionMutes,
            momentsEnabled = newer.momentsEnabled ?: momentsEnabled,
            reviewRemindersEnabled = newer.reviewRemindersEnabled ?: reviewRemindersEnabled,
            briefInterests = newer.briefInterests ?: briefInterests,
        )

    /** Nothing to send — Joi's `.min(1)` would 400 on an empty body. */
    val isEmpty: Boolean get() = this == NotificationPreferencesPatch()
}

/**
 * `brief_interests`: [kids] (`under_5`, `school_age`, `teens`), [roads] by name, and the three topics. Only the keys set
 * are sent, so `BriefInterests()` sends `{}`, "Not now": the question is answered and not asked again.
 */
data class BriefInterests(
    val kids: List<String>? = null,
    val roads: List<String>? = null,
    val outdoors: Boolean? = null,
    val pets: Boolean? = null,
    val government: Boolean? = null,
) {
    companion object {
        /** The answer for the chips chosen ([chosen] holds the question's choice ids). */
        fun of(chosen: Set<String>): BriefInterests =
            BriefInterests(
                kids = chosen.filter { it.startsWith(KIDS) }.map { it.removePrefix(KIDS) },
                roads = chosen.filter { it.startsWith(ROADS) }.map { it.removePrefix(ROADS) },
                outdoors = "outdoors" in chosen,
                pets = "pets" in chosen,
                government = "government" in chosen,
            )

        private const val KIDS = "kids:"
        private const val ROADS = "roads:"
    }
}

/** Both `null` clears quiet hours; both set writes the window. */
data class QuietHoursPatch(
    val startLocal: String?,
    val endLocal: String?,
)

/**
 * Hand-written serializer: a generated adapter would drop the keys we
 * deliberately want to send as JSON `null` (Moshi omits nulls unless
 * `serializeNulls` is on), and would emit every unset key instead of
 * only the changed ones.
 */
class NotificationPreferencesPatchJsonAdapter {
    @ToJson
    @Suppress("CyclomaticComplexMethod")
    fun toJson(
        writer: JsonWriter,
        value: NotificationPreferencesPatch,
    ) {
        writer.beginObject()
        value.dailyBriefingEnabled?.let { writer.name("daily_briefing_enabled").value(it) }
        value.dailyBriefingTimeLocal?.let { writer.name("daily_briefing_time_local").value(it) }
        value.eveningBriefingEnabled?.let { writer.name("evening_briefing_enabled").value(it) }
        value.eveningBriefingTimeLocal?.let { writer.name("evening_briefing_time_local").value(it) }
        value.weatherAlertsEnabled?.let { writer.name("weather_alerts_enabled").value(it) }
        value.aqiAlertsEnabled?.let { writer.name("aqi_alerts_enabled").value(it) }
        value.mailSummaryEnabled?.let { writer.name("mail_summary_enabled").value(it) }
        value.gigUpdatesEnabled?.let { writer.name("gig_updates_enabled").value(it) }
        value.beaconPushEnabled?.let { writer.name("beacon_push_enabled").value(it) }
        value.homeRemindersEnabled?.let { writer.name("home_reminders_enabled").value(it) }
        value.quietHours?.let { quiet ->
            val previous = writer.serializeNulls
            writer.serializeNulls = true
            writer.name("quiet_hours_start_local").value(quiet.startLocal)
            writer.name("quiet_hours_end_local").value(quiet.endLocal)
            writer.serializeNulls = previous
        }
        value.locationMode?.let { writer.name("location_mode").value(it) }
        value.dailyBriefingTimezone?.let { writer.name("daily_briefing_timezone").value(it) }
        value.dailyBriefingPrompted?.let { writer.name("daily_briefing_prompted").value(it) }
        value.deviceTimezone?.let { writer.name("device_timezone").value(it) }
        value.suggestionsEnabled?.let { writer.name("suggestions_enabled").value(it) }
        if (value.clearSuggestionMutes == true) writer.name("suggestions_muted").beginObject().endObject()
        value.momentsEnabled?.let { writer.name("moments_enabled").value(it) }
        value.reviewRemindersEnabled?.let { writer.name("review_reminders_enabled").value(it) }
        value.briefInterests?.let { writeBriefInterests(writer.name("brief_interests"), it) }
        writer.endObject()
    }

    private fun writeBriefInterests(
        writer: JsonWriter,
        value: BriefInterests,
    ) {
        writer.beginObject()
        value.kids?.let { writeStrings(writer.name("kids"), it) }
        value.roads?.let { writeStrings(writer.name("roads"), it) }
        value.outdoors?.let { writer.name("outdoors").value(it) }
        value.pets?.let { writer.name("pets").value(it) }
        value.government?.let { writer.name("government").value(it) }
        writer.endObject()
    }

    private fun writeStrings(
        writer: JsonWriter,
        values: List<String>,
    ) {
        writer.beginArray()
        for (item in values) writer.value(item)
        writer.endArray()
    }

    /**
     * Deserialization isn't supported — this DTO is request-only, so a
     * future round-trip fails loudly instead of producing a half-blank
     * patch.
     */
    @FromJson
    fun fromJson(reader: JsonReader): NotificationPreferencesPatch =
        error("NotificationPreferencesPatch is request-only; deserialization is not supported. reader=$reader")
}
