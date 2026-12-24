package app.pantopus.android.data.api.models.place

import app.pantopus.android.data.api.models.homedashboard.HomeValueCardDto
import app.pantopus.android.data.api.models.homes.RecordProvenanceDto
import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import com.squareup.moshi.Types
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/**
 * The Place Intelligence section-envelope contract. Mirrors the web
 * source of truth `frontend/packages/types/src/placeIntelligence.ts`,
 * the backend serializer
 * `backend/serializers/placeIntelligenceSerializer.js`, and the iOS
 * `PlaceIntelligenceDTOs.swift` — keep all four in lockstep.
 *
 * Decoding stance (parity with iOS): the section list is an OPEN set,
 * so section ids / groups keep their raw string plus a typed accessor
 * with an UNKNOWN fallback, and a malformed section payload degrades
 * that one section to `data = null` (see [PlaceSectionEnvelopeAdapterFactory])
 * rather than failing the whole response. Closed display vocabularies
 * (condition codes, buckets, …) decode unrecognized values to UNKNOWN
 * via [PlaceEnumAdapterFactory]. Contract drift is caught by the
 * fixture tests in `app/src/test/java/app/pantopus/android/place/`.
 */

// ─── Trust ladder / gating axes ──────────────────────────────

/** Trust ladder T0–T4 (product design doc §3). */
enum class PlaceTier {
    @Json(name = "T0")
    T0,

    @Json(name = "T1")
    T1,

    @Json(name = "T2")
    T2,

    @Json(name = "T3")
    T3,

    @Json(name = "T4")
    T4,
}

/**
 * Sensitivity band (§9.1): A public place · B public property record ·
 * C private inputs · D trust/identity tools.
 */
enum class PlaceBand {
    @Json(name = "A")
    A,

    @Json(name = "B")
    B,

    @Json(name = "C")
    C,

    @Json(name = "D")
    D,
}

/**
 * Per-section access for the viewer's tier. Unrecognized values decode
 * to [LOCKED] — never show data the client doesn't understand the
 * gating of.
 */
enum class PlaceSectionAccess {
    @Json(name = "available")
    AVAILABLE,

    @Json(name = "preview")
    PREVIEW,

    @Json(name = "locked")
    LOCKED,
}

/**
 * Data freshness/availability. Unrecognized values decode to
 * [UNAVAILABLE] (the quiet degraded state, not the noisy error one).
 */
enum class PlaceSectionStatus {
    @Json(name = "ready")
    READY,

    @Json(name = "partial")
    PARTIAL,

    @Json(name = "unavailable")
    UNAVAILABLE,

    @Json(name = "stale")
    STALE,

    @Json(name = "error")
    ERROR,
}

/** Source coverage for the address. Unrecognized values decode to [PARTIAL]. */
enum class PlaceCoverage {
    @Json(name = "full")
    FULL,

    @Json(name = "partial")
    PARTIAL,

    @Json(name = "none")
    NONE,
}

// ─── Groups + section ids (open sets — raw string preserved) ─

/** The eight curated presentation groups (§8.2) + UNKNOWN. */
enum class PlaceGroup(val raw: String) {
    TODAY("today"),
    YOUR_HOME("your_home"),
    RISK_READINESS("risk_readiness"),
    HEALTH_ENVIRONMENT("health_environment"),
    YOUR_BLOCK("your_block"),
    MONEY_SIGNALS("money_signals"),
    CIVIC("civic"),
    IDENTITY("identity"),
    UNKNOWN("unknown"),
    ;

    companion object {
        fun from(raw: String?): PlaceGroup = entries.firstOrNull { it.raw == raw } ?: UNKNOWN
    }
}

/** The 18 launch-set section ids + UNKNOWN. */
enum class PlaceSectionId(val raw: String) {
    WEATHER("weather"),
    AIR_QUALITY("air_quality"),
    ALERTS("alerts"),
    SUNRISE_SUNSET("sunrise_sunset"),
    GOOD_DAY_TO("good_day_to"),
    YOUR_HOME("your_home"),
    HOME_SYSTEMS("home_systems"),
    FLOOD("flood"),
    HEAT_COLD("heat_cold"),
    SEISMIC("seismic"),
    WILDFIRE("wildfire"),
    LEAD_RADON("lead_radon"),
    DRINKING_WATER("drinking_water"),
    ENVIRONMENTAL_HAZARDS("environmental_hazards"),
    BLOCK_DENSITY("block_density"),
    CENSUS_CONTEXT("census_context"),
    BILL_BENCHMARK("bill_benchmark"),
    INCENTIVES("incentives"),
    RENT_BAND("rent_band"),
    REAL_RENT("real_rent"),
    EXEMPTION_CHECK("exemption_check"),
    CIVIC_DISTRICTS("civic_districts"),
    CIVIC_ELECTION("civic_election"),
    ADDRESS_CALENDAR("address_calendar"),
    UNKNOWN("unknown"),
    ;

    companion object {
        fun from(raw: String?): PlaceSectionId = entries.firstOrNull { it.raw == raw } ?: UNKNOWN
    }
}

// ─── Today section payloads ──────────────────────────────────

/**
 * Weather condition vocabulary. The server always ships a human
 * `condition_label`, so UNKNOWN still renders — it only loses the glyph.
 */
enum class WeatherConditionCode {
    @Json(name = "clear")
    CLEAR,

    @Json(name = "partly_cloudy")
    PARTLY_CLOUDY,

    @Json(name = "cloudy")
    CLOUDY,

    @Json(name = "fog")
    FOG,

    @Json(name = "rain")
    RAIN,

    @Json(name = "snow")
    SNOW,

    @Json(name = "sleet")
    SLEET,

    @Json(name = "thunderstorm")
    THUNDERSTORM,

    @Json(name = "wind")
    WIND,
    UNKNOWN,
}

@JsonClass(generateAdapter = true)
data class PlaceWeatherHour(
    /** ISO 8601 timestamp for the hour. */
    val time: String,
    @Json(name = "temp_f") val tempF: Double,
    @Json(name = "condition_code") val conditionCode: WeatherConditionCode,
    /** 0–100. */
    @Json(name = "precip_chance") val precipChance: Double,
    /** Sustained wind for the hour, mph; null when the forecast gave none (older servers send none). */
    @Json(name = "wind_mph") val windMph: Double? = null,
)

@JsonClass(generateAdapter = true)
data class PlaceWeatherDay(
    /** ISO 8601 date. */
    val date: String,
    @Json(name = "condition_code") val conditionCode: WeatherConditionCode,
    @Json(name = "high_f") val highF: Double,
    @Json(name = "low_f") val lowF: Double,
    /** 0–100. */
    @Json(name = "precip_chance") val precipChance: Double,
)

/** Launch layer #1 — Weather (NOAA / NWS). */
@JsonClass(generateAdapter = true)
data class PlaceWeatherData(
    @Json(name = "current_temp_f") val currentTempF: Double,
    @Json(name = "condition_code") val conditionCode: WeatherConditionCode,
    /** Human label, e.g. "Clear". */
    @Json(name = "condition_label") val conditionLabel: String,
    @Json(name = "feels_like_f") val feelsLikeF: Double? = null,
    @Json(name = "high_f") val highF: Double? = null,
    @Json(name = "low_f") val lowF: Double? = null,
    /** Sustained wind now, mph; null when unknown (older servers send none). */
    @Json(name = "wind_mph") val windMph: Double? = null,
    /** Where the wind blows from, a 16-point compass label ("SW"); null when unknown. */
    @Json(name = "wind_direction") val windDirection: String? = null,
    /** Hourly strip; may be empty on the dashboard summary. */
    val hourly: List<PlaceWeatherHour> = emptyList(),
    /** 5-day forecast; may be empty on the dashboard summary. */
    val daily: List<PlaceWeatherDay> = emptyList(),
)

enum class AirQualityCategory {
    @Json(name = "good")
    GOOD,

    @Json(name = "moderate")
    MODERATE,

    @Json(name = "unhealthy_sensitive")
    UNHEALTHY_SENSITIVE,

    @Json(name = "unhealthy")
    UNHEALTHY,

    @Json(name = "very_unhealthy")
    VERY_UNHEALTHY,

    @Json(name = "hazardous")
    HAZARDOUS,
    UNKNOWN,
}

/** Launch layer #2 — Air quality (AirNow / EPA). */
@JsonClass(generateAdapter = true)
data class PlaceAirQualityData(
    /** US Air Quality Index, e.g. 38. */
    val index: Int,
    val category: AirQualityCategory,
    /** Human label, e.g. "Good". */
    @Json(name = "category_label") val categoryLabel: String,
    /** e.g. "pm25" | "ozone"; null when unknown. */
    @Json(name = "dominant_pollutant") val dominantPollutant: String? = null,
    /** Plain "what it means" copy. */
    @Json(name = "health_message") val healthMessage: String,
)

enum class WeatherAlertSeverity {
    @Json(name = "advisory")
    ADVISORY,

    @Json(name = "watch")
    WATCH,

    @Json(name = "warning")
    WARNING,
    UNKNOWN,
}

@JsonClass(generateAdapter = true)
data class PlaceWeatherAlert(
    val id: String,
    /** e.g. "Wind Advisory". */
    val event: String,
    val severity: WeatherAlertSeverity,
    /** Short timing line, e.g. "In effect until 6:00 PM today". */
    val headline: String,
    /** Body copy / instruction. */
    val description: String,
    /** When the hazard begins (ISO 8601). */
    val onset: String? = null,
    /** When the hazard ends (ISO 8601). */
    val ends: String? = null,
    /** When the bulletin was issued (ISO 8601); null from older servers (TPR contract §3, as the fields below). */
    val sent: String? = null,
    val effective: String? = null,
    /** When this bulletin expires or is replaced; not the hazard's end. */
    val expires: String? = null,
    /** The issuer, e.g. "NWS Portland OR". */
    @Json(name = "sender_name") val senderName: String? = null,
    /** The affected areas as the provider writes them. */
    val area: String? = null,
    /** The provider's full text, not cut. */
    @Json(name = "original_description") val originalDescription: String? = null,
    @Json(name = "original_instruction") val originalInstruction: String? = null,
    /** The provider's page for this alert, when there is one. */
    @Json(name = "details_url") val detailsUrl: String? = null,
) {
    /** The official text unedited (description, then instruction), or "" when the server sent only the cut [description]. */
    val originalText: String
        get() = listOfNotNull(originalDescription, originalInstruction).map { it.trim() }.filter { it.isNotEmpty() }.joinToString("\n\n")
}

/** NWS active alerts — an empty `active` list renders "No active alerts". */
@JsonClass(generateAdapter = true)
data class PlaceAlertsData(
    val active: List<PlaceWeatherAlert> = emptyList(),
)

/** Sunrise / sunset — rides the NOAA / Open-Meteo feed. */
@JsonClass(generateAdapter = true)
data class PlaceSunriseSunsetData(
    /** The place's wall clock ("2026-11-01T06:50", no zone); older servers wrote it in the fetch day's UTC offset. */
    val sunrise: String,
    /** The place's wall clock, as [sunrise]. */
    val sunset: String,
    @Json(name = "daylight_minutes") val daylightMinutes: Int,
    /** The place's local date these times belong to (YYYY-MM-DD); null from older servers. */
    val date: String? = null,
    /** The sunrise instant (ISO 8601, "Z"); null from older servers. */
    @Json(name = "sunrise_utc") val sunriseUtc: String? = null,
    /** The sunset instant (ISO 8601, "Z"); null from older servers. */
    @Json(name = "sunset_utc") val sunsetUtc: String? = null,
) {
    /** The sunrise on the place's clock in [zone] ("2026-11-01T06:50"): the instant when sent, else the wall clock as written. */
    fun localSunrise(zone: ZoneId?): String = localClock(sunriseUtc, sunrise, zone)

    /** The sunset on the place's clock in [zone], as [localSunrise]. */
    fun localSunset(zone: ZoneId?): String = localClock(sunsetUtc, sunset, zone)

    /** The place's local date of these times: [date] when sent, else the sunrise's own date. */
    fun localDate(zone: ZoneId?): LocalDate? =
        date?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
            ?: runCatching { LocalDate.parse(localSunrise(zone).take(DATE_LENGTH)) }.getOrNull()

    private fun localClock(
        instant: String?,
        wall: String,
        zone: ZoneId?,
    ): String {
        // A zone-less wall clock is already the place's; an instant (or an offset string) is read in the place's zone.
        val at =
            instant?.let(::parseInstant)
                ?: wall.takeIf { it.length > DATE_TIME_LENGTH && it.drop(DATE_TIME_LENGTH).any { c -> c in "Z+-" } }
                    ?.let(::parseInstant)
        if (at == null || zone == null) return wall
        return at.atZone(zone).toLocalDateTime().truncatedTo(ChronoUnit.MINUTES).toString()
    }

    private fun parseInstant(raw: String): Instant? = runCatching { OffsetDateTime.parse(raw).toInstant() }.getOrNull()

    private companion object {
        const val DATE_LENGTH = 10
        const val DATE_TIME_LENGTH = 16
    }
}

// ─── Risk & readiness payloads ───────────────────────────────

enum class FloodRiskLevel {
    @Json(name = "minimal")
    MINIMAL,

    @Json(name = "moderate")
    MODERATE,

    @Json(name = "high")
    HIGH,
    UNKNOWN,
}

/** Launch layer #3 — Flood (FEMA National Flood Hazard Layer). */
@JsonClass(generateAdapter = true)
data class PlaceFloodData(
    /** FEMA zone code, e.g. "X". */
    val zone: String,
    /** Human label, e.g. "Zone X". */
    @Json(name = "zone_label") val zoneLabel: String,
    @Json(name = "risk_level") val riskLevel: FloodRiskLevel,
    /** Special Flood Hazard Area. */
    @Json(name = "in_sfha") val inSfha: Boolean,
    /** Federally-required flood insurance. */
    @Json(name = "insurance_required") val insuranceRequired: Boolean,
    /** Plain "what this means" copy. */
    @Json(name = "plain_meaning") val plainMeaning: String,
    /** Wave 2 — the tract's NFIP premium benchmark, when warmed. */
    @Json(name = "nfip") val nfip: PlaceFloodNfipData? = null,
    /** The county-wide benchmark, sent only when the tract has too few policies (never alongside [nfip]). */
    @Json(name = "nfip_area") val nfipArea: PlaceFloodNfipData? = null,
)

/**
 * Wave 2 — what flood policies in this census tract actually cost:
 * count + quartiles of real NFIP premiums over the last [windowMonths].
 * A benchmark, never a quote. Absent while the tract's benchmark is
 * warming or suppressed below the 10-policy floor — the card degrades
 * to zone-only.
 */
@JsonClass(generateAdapter = true)
data class PlaceFloodNfipData(
    @Json(name = "policy_count") val policyCount: Int,
    @Json(name = "premium_p25") val premiumP25: Double,
    @Json(name = "premium_median") val premiumMedian: Double,
    @Json(name = "premium_p75") val premiumP75: Double,
    /** Median Risk Rating 2.0 full-risk premium, where reported. */
    @Json(name = "full_risk_median") val fullRiskMedian: Double? = null,
    @Json(name = "window_months") val windowMonths: Int,
    /** "partial" when the tract's policy list was row-capped at fetch. */
    val coverage: String,
    @Json(name = "as_of") val asOf: String? = null,
)

/** ASCE 7 seismic design categories (A lowest demand → E highest). */
enum class SeismicDesignCategory {
    @Json(name = "A")
    A,

    @Json(name = "B")
    B,

    @Json(name = "C")
    C,

    @Json(name = "D")
    D,

    @Json(name = "E")
    E,
    UNKNOWN,
}

/**
 * Phase-4 layer — Earthquake (USGS seismic design values, ASCE 7-22).
 * Engineering demand at this point, not a prediction. Informational.
 */
@JsonClass(generateAdapter = true)
data class PlaceSeismicData(
    @Json(name = "design_category") val designCategory: SeismicDesignCategory,
    /** Design spectral acceleration, short period (g). */
    val sds: Double? = null,
    val summary: String,
    val disclaimer: String,
)

/**
 * Phase-4 layer — Wildfire (USFS Wildfire Hazard Potential, 2023).
 * `hazardClass` is 1 (very low) → 5 (very high); null for non-burnable /
 * water pixels — `burnable: false` carries that meaning.
 */
@JsonClass(generateAdapter = true)
data class PlaceWildfireData(
    @Json(name = "hazard_class") val hazardClass: Int? = null,
    @Json(name = "hazard_label") val hazardLabel: String,
    val burnable: Boolean,
    val summary: String,
    val disclaimer: String,
)

// ─── Health & environment payloads ───────────────────────────

enum class LeadPaintRisk {
    @Json(name = "unlikely")
    UNLIKELY,

    @Json(name = "possible")
    POSSIBLE,

    @Json(name = "likely")
    LIKELY,
    UNKNOWN,
}

/** Launch layer #6 — Lead / radon screening. "Screening, not a diagnosis." */
@JsonClass(generateAdapter = true)
data class PlaceLeadRadonData(
    @Json(name = "year_built") val yearBuilt: Int? = null,
    @Json(name = "lead_paint_risk") val leadPaintRisk: LeadPaintRisk,
    /** EPA radon zone (1 = highest potential), 1–3. */
    @Json(name = "radon_zone") val radonZone: Int? = null,
    val summary: String,
    val disclaimer: String,
    @Json(name = "county_name") val countyName: String? = null,
)

/** Launch layer #7 — Drinking-water system (EPA SDWIS; coverage ~80%). */
@JsonClass(generateAdapter = true)
data class PlaceDrinkingWaterData(
    /** e.g. "Portland Water Bureau". */
    @Json(name = "utility_name") val utilityName: String,
    /** Public Water System id. */
    @Json(name = "pws_id") val pwsId: String? = null,
    @Json(name = "recent_health_violations") val recentHealthViolations: Boolean,
    @Json(name = "violation_count") val violationCount: Int,
    val summary: String,
)

@JsonClass(generateAdapter = true)
data class PlaceEpaFacility(
    val name: String,
    /** Regulating program, e.g. "Clean Water Act". */
    val program: String,
    /**
     * Null when ECHO sends no coordinates for the site (its default columns
     * carry none). A required distance failed the whole section and left
     * the Environment card with only its title.
     */
    @Json(name = "distance_mi") val distanceMi: Double? = null,
)

/**
 * Launch layer #5 — EPA environmental context (ECHO).
 * "Regulated activity nearby, not unsafe exposure." No toxic score.
 */
@JsonClass(generateAdapter = true)
data class PlaceEnvironmentalHazardsData(
    @Json(name = "facilities_within_mile") val facilitiesWithinMile: Int,
    @Json(name = "radius_mi") val radiusMi: Double,
    /** Facility list; may be empty on the dashboard summary. */
    val facilities: List<PlaceEpaFacility> = emptyList(),
    val summary: String,
    val disclaimer: String,
)

// ─── Your block payloads ─────────────────────────────────────

/**
 * k-anonymity bucket ONLY — never a count (floored server-side, §4.1).
 * The server-rendered `label` keeps UNKNOWN renderable.
 */
enum class PlaceDensityBucket {
    @Json(name = "none")
    NONE,

    @Json(name = "forming")
    FORMING,

    @Json(name = "few")
    FEW,

    @Json(name = "growing")
    GROWING,
    UNKNOWN,
}

/**
 * Launch layer #11 — Block density. Bucket + label only; intentionally
 * carries NO neighbor count.
 */
@JsonClass(generateAdapter = true)
data class PlaceBlockDensityData(
    val bucket: PlaceDensityBucket,
    /** Server-rendered bucket label. */
    val label: String,
)

/** Launch layer #4 — Census tract context (ACS; area-level, not your home). */
@JsonClass(generateAdapter = true)
data class PlaceCensusContextData(
    @Json(name = "median_year_built") val medianYearBuilt: Int? = null,
    @Json(name = "median_home_value") val medianHomeValue: Double? = null,
    @Json(name = "tract_name") val tractName: String? = null,
    val summary: String,
)

// ─── Money signals payloads ──────────────────────────────────

enum class BillUtilityKind {
    @Json(name = "electric")
    ELECTRIC,

    @Json(name = "gas")
    GAS,

    @Json(name = "water")
    WATER,

    @Json(name = "sewer")
    SEWER,

    @Json(name = "trash")
    TRASH,

    @Json(name = "internet")
    INTERNET,

    @Json(name = "cable")
    CABLE,
    UNKNOWN,
}

enum class BenchmarkComparison {
    @Json(name = "lower")
    LOWER,

    @Json(name = "typical")
    TYPICAL,

    @Json(name = "higher")
    HIGHER,
    UNKNOWN,
}

/** Launch layer #12 — Bill benchmark (peer-relative; informational). */
@JsonClass(generateAdapter = true)
data class PlaceBillBenchmarkData(
    val utility: BillUtilityKind,
    /** Resident's own amount (Band C); null until they provide it. */
    @Json(name = "your_amount") val yourAmount: Double? = null,
    /** Typical-for-area band. */
    @Json(name = "band_low") val bandLow: Double,
    @Json(name = "band_high") val bandHigh: Double,
    val comparison: BenchmarkComparison,
    /** Signed percent vs neighbors: +12 = 12% above, -10 = 10% below. */
    @Json(name = "comparison_pct") val comparisonPct: Double,
    /** e.g. "12-month average". */
    val period: String,
    val summary: String,
)

enum class IncentiveLevel {
    @Json(name = "federal")
    FEDERAL,

    @Json(name = "state")
    STATE,

    @Json(name = "utility")
    UTILITY,

    @Json(name = "local")
    LOCAL,
    UNKNOWN,
}

enum class IncentiveType {
    @Json(name = "tax_credit")
    TAX_CREDIT,

    @Json(name = "rebate")
    REBATE,

    @Json(name = "discount")
    DISCOUNT,

    @Json(name = "loan")
    LOAN,
    UNKNOWN,
}

@JsonClass(generateAdapter = true)
data class PlaceIncentive(
    val id: String,
    val name: String,
    val level: IncentiveLevel,
    @Json(name = "incentive_type") val incentiveType: IncentiveType,
    val summary: String,
)

/** Launch layer #10 — Incentives (DSIRE; "you may be eligible — verify"). */
@JsonClass(generateAdapter = true)
data class PlaceIncentivesData(
    val programs: List<PlaceIncentive> = emptyList(),
    val summary: String,
)

/** Launch layer #9 — Rent band (HUD Fair Market Rents; informational). */
@JsonClass(generateAdapter = true)
data class PlaceRentBandData(
    val bedrooms: Int,
    /** Market band low/high. */
    @Json(name = "band_low") val bandLow: Double,
    @Json(name = "band_high") val bandHigh: Double,
    /** Full track min/max for the comparison bar. */
    @Json(name = "market_low") val marketLow: Double,
    @Json(name = "market_high") val marketHigh: Double,
    /** e.g. "FY 2026". */
    val period: String,
    val summary: String,
)

// ─── Real Rent Benchmark (Wave 3) ────────────────────────────

/**
 * Real Rent is NOT [PlaceRentBandData]. `rent_band` is HUD's Fair
 * Market Rent — a government estimate for an entire COUNTY. This is
 * what VERIFIED NEIGHBORS ON THIS BLOCK actually pay, and its worth is
 * precisely that the reporters proved they live there, which no
 * listings site can claim. Both sit in Money signals; the copy must
 * never conflate them.
 *
 * The first section to use band D (T4-only): a viewer who has not
 * verified their address gets `access = locked`.
 */
enum class RealRentState {
    /**
     * Verified viewer, block still under the k>=10 floor. This is the
     * PRODUCT, not an empty state: a true statement of the block's
     * progress toward its own benchmark, and the reason the Block
     * Founders invite CTA means anything.
     */
    @Json(name = "building")
    BUILDING,

    @Json(name = "ready")
    READY,

    UNKNOWN,
}

/**
 * Which reports the band was built from. Bedroom scope degrades
 * explicitly rather than quietly widening — a studio is never priced
 * against a four-bedroom without saying so.
 */
enum class RealRentScope {
    @Json(name = "bedrooms")
    BEDROOMS,

    @Json(name = "all_sizes")
    ALL_SIZES,

    UNKNOWN,
}

/**
 * The viewer's position in the band — a band position ONLY. Never a
 * per-neighbor figure, never a headcount of who pays more or less.
 */
enum class RealRentStanding {
    @Json(name = "below_band")
    BELOW_BAND,

    @Json(name = "in_band")
    IN_BAND,

    @Json(name = "above_band")
    ABOVE_BAND,

    UNKNOWN,
}

/**
 * Band D · `real_rent`. Dollar figures are WHOLE DOLLARS PER MONTH.
 * Quartiles and a sample size only — the k-anonymity floor is the
 * whole privacy model.
 */
@JsonClass(generateAdapter = true)
data class PlaceRealRentData(
    val state: RealRentState = RealRentState.UNKNOWN,
    /** Reports in the cell (building) or the sample size (ready). */
    val reports: Int = 0,
    /** The k floor — 10. */
    val needed: Int = 0,
    val scope: RealRentScope? = null,
    /** Set only when [scope] is [RealRentScope.BEDROOMS]. */
    val bedrooms: Int? = null,
    @Json(name = "sample_size") val sampleSize: Int? = null,
    @Json(name = "rent_p25") val rentP25: Int? = null,
    @Json(name = "rent_median") val rentMedian: Int? = null,
    @Json(name = "rent_p75") val rentP75: Int? = null,
    /** The viewer's own contribution, dollars. */
    @Json(name = "your_rent") val yourRent: Int? = null,
    val standing: RealRentStanding? = null,
    /** Server-composed sentence — always present. */
    val summary: String = "",
)

// ─── Exemption check (Wave 2) ────────────────────────────────

/**
 * The honesty ladder: UNKNOWN (county feed carries no exemption
 * structure) is NEVER presented as "none on file", and NOT_CHECKED (no
 * parcel line was read; the section is partial) says nothing about the
 * parcel — only the state's program. Registered with the
 * unknown-fallback factory so a server-side vocabulary addition cannot
 * break an older build.
 */
enum class ExemptionFilingStatus {
    @Json(name = "on_file")
    ON_FILE,

    @Json(name = "none_on_file")
    NONE_ON_FILE,

    @Json(name = "not_checked")
    NOT_CHECKED,

    UNKNOWN,
}

/** The Over-Assessment Radar stance (±5% bands). Same fallback rule. */
enum class AssessmentStance {
    @Json(name = "above")
    ABOVE,

    @Json(name = "near")
    NEAR,

    @Json(name = "below")
    BELOW,

    UNKNOWN,
}

/**
 * County assessed total vs the county's own market total — null on the
 * wire when either total is missing (half a comparison is no
 * comparison). Informational, never advice.
 */
@JsonClass(generateAdapter = true)
data class PlaceAssessmentSignal(
    @Json(name = "assessed_value") val assessedValue: Double,
    @Json(name = "market_value") val marketValue: Double,
    @Json(name = "ratio_pct") val ratioPct: Double,
    val stance: AssessmentStance = AssessmentStance.UNKNOWN,
)

@JsonClass(generateAdapter = true)
data class PlaceExemptionStateProgram(
    val state: String? = null,
    val label: String,
    /** "application" | "automatic" | "varies" | "none_general". */
    val filing: String,
    val note: String,
    /** False → the conservative check-your-county default. */
    val curated: Boolean = false,
    /** The state's own page behind [note]; null for the default. */
    @Json(name = "source_name") val sourceName: String? = null,
    @Json(name = "source_url") val sourceUrl: String? = null,
)

@JsonClass(generateAdapter = true)
data class PlaceExemptionCheckData(
    @Json(name = "filing_status") val filingStatus: ExemptionFilingStatus = ExemptionFilingStatus.UNKNOWN,
    /** Labels as the assessor feed reports them, e.g. "Homestead". */
    val exemptions: List<String> = emptyList(),
    /** Null when not checked. */
    @Json(name = "homestead_on_file") val homesteadOnFile: Boolean? = null,
    @Json(name = "assessment_signal") val assessmentSignal: PlaceAssessmentSignal? = null,
    @Json(name = "state_program") val stateProgram: PlaceExemptionStateProgram,
)

// ─── Civic payloads ──────────────────────────────────────────

enum class CivicLevel {
    @Json(name = "federal")
    FEDERAL,

    @Json(name = "state")
    STATE,

    @Json(name = "county")
    COUNTY,

    @Json(name = "city")
    CITY,

    @Json(name = "school")
    SCHOOL,
    UNKNOWN,
}

@JsonClass(generateAdapter = true)
data class PlaceCivicDistrict(
    val level: CivicLevel,
    /** e.g. "U.S. House". */
    @Json(name = "office_label") val officeLabel: String,
    /** e.g. "Oregon's 3rd District". */
    val name: String,
)

@JsonClass(generateAdapter = true)
data class PlaceCivicRepresentative(
    val name: String,
    val office: String,
    val level: CivicLevel,
    val party: String? = null,
    val phone: String? = null,
    val email: String? = null,
    val website: String? = null,
)

/**
 * Launch layer #8 (evergreen half) — Civic districts. Districts are
 * always present; representatives may be empty until their companion
 * source ships.
 */
@JsonClass(generateAdapter = true)
data class PlaceCivicDistrictsData(
    val districts: List<PlaceCivicDistrict> = emptyList(),
    val representatives: List<PlaceCivicRepresentative> = emptyList(),
    /**
     * Ballot P0 (`ballot_p0`): the governments view's data, all year; null
     * when not sent. Read separately by [BallotGovernments.decodeIn] in
     * `PlaceJsonAdapters`, so a malformed field never fails this section.
     */
    @Transient val governments: BallotGovernments? = null,
    /**
     * Ballot P0: who runs the state's elections, all year; null when not
     * sent. Read separately by [BallotElectionOffice.decodeIn], like
     * [governments].
     */
    @Transient val electionOffice: BallotElectionOffice? = null,
    /**
     * The county's, town's and city's official websites; empty when the server
     * has none, null when this copy didn't carry the field (a saved copy). Read
     * separately by [PlaceLocalGovernment.decodeIn], like [governments].
     */
    @Transient val localGovernments: List<PlaceLocalGovernment>? = null,
)

/** A local government's official website (Census Government Units listing, Wikidata). */
@JsonClass(generateAdapter = true)
data class PlaceLocalGovernment(
    val level: String,
    val name: String,
    val url: String,
    /** The site's host, shown under the name: "traviscountytx.gov". */
    val host: String,
) {
    companion object {
        /** A section's `local_governments` field, or null when absent or malformed. */
        fun decodeIn(
            moshi: Moshi,
            data: Any?,
        ): List<PlaceLocalGovernment>? =
            (data as? Map<*, *>)?.get("local_governments")?.let { raw ->
                runCatching {
                    moshi
                        .adapter<List<PlaceLocalGovernment>>(Types.newParameterizedType(List::class.java, PlaceLocalGovernment::class.java))
                        .fromJsonValue(raw)
                }.getOrNull()
            }
    }
}

enum class BallotRaceType {
    @Json(name = "office")
    OFFICE,

    @Json(name = "measure")
    MEASURE,
    UNKNOWN,
}

@JsonClass(generateAdapter = true)
data class PlaceBallotRace(
    val type: BallotRaceType,
    val title: String,
    /** Offices: candidate names (order randomized, as on the ballot). */
    val candidates: List<String> = emptyList(),
    /** Measures: plain-language summary. */
    val summary: String? = null,
)

@JsonClass(generateAdapter = true)
data class PlacePollingPlace(
    /** e.g. "Vote by mail · Oregon". */
    val name: String,
    val detail: String,
    @Json(name = "vote_by_mail") val voteByMail: Boolean,
)

/**
 * Launch layer #8 (seasonal half) — Civic election. Off-season this
 * section is `unavailable` while districts stay ready.
 */
@JsonClass(generateAdapter = true)
data class PlaceCivicElectionData(
    val name: String,
    /** ISO 8601. */
    val date: String,
    @Json(name = "days_until") val daysUntil: Int,
    @Json(name = "polling_place") val pollingPlace: PlacePollingPlace? = null,
    /** Ballot races; may be empty (summary only) on the dashboard. */
    val ballot: List<PlaceBallotRace> = emptyList(),
    /**
     * Ballot P0 card fields (`ballot_p0` flag); null when not sent. Read
     * separately by [BallotSummary.decode] in `PlaceJsonAdapters`, so a
     * malformed ballot field never fails this section.
     */
    @Transient val ballotCard: BallotSummary? = null,
)

// ─── Band-B payload (Your Home) ──────────────────────────────

/**
 * Your Home — property facts + value estimate + assessment (Band B,
 * ATTOM-paid record). Gated to T3+ and only populated when the ATTOM
 * key is configured; otherwise the section renders `unavailable`.
 */
@JsonClass(generateAdapter = true)
data class PlaceYourHomeData(
    @Json(name = "year_built") val yearBuilt: Int? = null,
    val sqft: Int? = null,
    val bedrooms: Int? = null,
    val bathrooms: Double? = null,
    @Json(name = "lot_sqft") val lotSqft: Int? = null,
    @Json(name = "home_type") val homeType: String? = null,
    @Json(name = "estimated_value") val estimatedValue: Double? = null,
    @Json(name = "value_low") val valueLow: Double? = null,
    @Json(name = "value_high") val valueHigh: Double? = null,
    @Json(name = "assessed_value") val assessedValue: Double? = null,
    /** The home's outline for the Today sky. Absent from older servers. */
    val house: PlaceHouseShape? = null,
    /** Where the value came from, when the record names its source; the confirmed owner's, like the value. */
    @Json(name = "value_source") val valueSource: String? = null,
    /** The value block in the server's words, the confirmed owner's. It comes first. */
    @Json(name = "value_card") val valueCard: HomeValueCardDto? = null,
    /** No record of this home: labeled estimates, in their own slot and never in the fields above. */
    val estimate: PlaceHomeEstimate? = null,
)

/** "Estimate for similar homes nearby": the server words and rounds every row. */
@JsonClass(generateAdapter = true)
data class PlaceHomeEstimate(
    val title: String = "",
    val rows: List<PlaceHomeEstimateRow> = emptyList(),
    val note: String? = null,
    val footer: String? = null,
)

@JsonClass(generateAdapter = true)
data class PlaceHomeEstimateRow(
    val id: String = "",
    val label: String = "",
    val value: String = "",
)

/**
 * The home's outline for the Today sky: the county record (ATTOM) with the
 * kind of home the household chose over it. A null field means the record
 * doesn't say, and the sky draws its default (`SkyHome`). Plain strings, so
 * a value this build doesn't know never fails the section.
 */
@JsonClass(generateAdapter = true)
data class PlaceHouseShape(
    /** "house", "townhouse", "apartment" or "mobile". */
    val kind: String? = null,
    /** 1, 1.5, 2 or 3. */
    val stories: Double? = null,
    /** The ground floor: "small", "medium" or "large". */
    val footprint: String? = null,
    /** "gable", "hip" or "flat". */
    val roof: String? = null,
    /** "attached", "detached", "carport" or "none". */
    val garage: String? = null,
    /** 1–3 with a garage or carport. */
    @Json(name = "garage_spaces") val garageSpaces: Int? = null,
    val fireplace: Boolean? = null,
    val pool: Boolean? = null,
)

/**
 * "Good day to…" — verdicts, not readings. Computed from the weather/AQI
 * payload already fetched for the two Today layers, crossed with the
 * home's own facts, so it costs no additional provider call.
 */
enum class GoodDayVerdict {
    @Json(name = "yes")
    YES,

    @Json(name = "caution")
    CAUTION,

    @Json(name = "no")
    NO,

    UNKNOWN,
}

@JsonClass(generateAdapter = true)
data class PlaceGoodDayTile(
    val id: String = "",
    val label: String = "",
    /** Display glyph (emoji) — the server picks it so all clients agree. */
    val glyph: String = "",
    val verdict: GoodDayVerdict = GoodDayVerdict.UNKNOWN,
    /** The short answer, e.g. "Yes — until 3pm". */
    val answer: String = "",
    /**
     * The reasoning WITH the actual numbers. An opinionated tile that
     * won't show its inputs is not trustworthy, so this always renders.
     */
    val because: String = "",
)

@JsonClass(generateAdapter = true)
data class PlaceGoodDayData(
    val tiles: List<PlaceGoodDayTile> = emptyList(),
)

/** NWS HeatRisk index: 0 little-to-none → 4 extreme. */
@JsonClass(generateAdapter = true)
data class PlaceHeatRiskDay(
    val date: String = "",
    /** 1-based day index in the NWS 7-day series. */
    val day: Int = 0,
    val level: Int = 0,
    val label: String = "",
    /** The published meaning of this level. */
    val meaning: String = "",
)

@JsonClass(generateAdapter = true)
data class PlaceFreezeWindow(
    val starts: String = "",
    val ends: String = "",
    /** Contiguous hours at or below freezing. */
    val hours: Int = 0,
    @Json(name = "min_temp_f") val minTempF: Int = 0,
)

/**
 * Heat & cold — the seasonal spine, nationally. `heatCovered` is false
 * outside CONUS, where HeatRisk has no data: a coverage gap, NOT a
 * reading of zero, and the card must say so rather than imply calm.
 */
@JsonClass(generateAdapter = true)
data class PlaceHeatColdData(
    /** "heat" | "cold" | "none" — `none` is the honest common case. */
    val mode: String = "none",
    @Json(name = "heat_days") val heatDays: List<PlaceHeatRiskDay> = emptyList(),
    @Json(name = "heat_covered") val heatCovered: Boolean = false,
    @Json(name = "peak_level") val peakLevel: Int? = null,
    @Json(name = "peak_date") val peakDate: String? = null,
    val freeze: PlaceFreezeWindow? = null,
    val headline: String = "",
    /** The home-conditioned instruction. Empty when there is nothing to do. */
    val guidance: String = "",
    @Json(name = "source_note") val sourceNote: String = "",
    /** Where the heat reading came from when it isn't HeatRisk (Alaska, Hawaii, a HeatRisk outage). */
    @Json(name = "heat_note") val heatNote: String? = null,
)

/**
 * Systems Ledger (Band C) — the household's own record.
 *
 * Every system is seeded from the build year so the ledger is never
 * blank, and each carries HOW it is known: an estimate is never dressed
 * up as a fact, and a resident's correction outranks anything derived.
 */
@JsonClass(generateAdapter = true)
data class PlaceHomeSystem(
    val key: String = "",
    val label: String = "",
    @Json(name = "installed_year") val installedYear: Int? = null,
    @Json(name = "age_years") val ageYears: Int? = null,
    @Json(name = "typical_life_low") val typicalLifeLow: Int = 0,
    @Json(name = "typical_life_high") val typicalLifeHigh: Int = 0,
    /** "ok" | "aging" | "past_expected" | "unknown". */
    val status: String = "unknown",
    /** 0–1 for the remaining-life bar; null when the year is unknown. */
    @Json(name = "life_remaining") val lifeRemaining: Double? = null,
    /** "estimated" | "permit" | "marketplace" | "resident". */
    val source: String = "estimated",
    /** Provenance chip copy, e.g. "Estimated from year built". */
    @Json(name = "source_label") val sourceLabel: String = "",
    val confidence: String = "low",
    @Json(name = "source_ref") val sourceRef: String? = null,
    @Json(name = "last_service") val lastService: PlaceSystemService? = null,
    val note: String = "",
)

@JsonClass(generateAdapter = true)
data class PlaceHomeSystemsSummary(
    @Json(name = "past_expected_count") val pastExpectedCount: Int = 0,
    @Json(name = "aging_count") val agingCount: Int = 0,
    /** How much of the ledger rests on evidence rather than a prior. */
    @Json(name = "confirmed_count") val confirmedCount: Int = 0,
    @Json(name = "total_count") val totalCount: Int = 0,
    val headline: String = "",
)

/** The newest completed maintenance-log entry for a system (TPR contract §5); only for viewers who see the log. */
@JsonClass(generateAdapter = true)
data class PlaceSystemService(
    /** YYYY-MM-DD. */
    val date: String = "",
    @Json(name = "source_label") val sourceLabel: String = "",
    val title: String? = null,
)

@JsonClass(generateAdapter = true)
data class PlaceHomeSystemsData(
    val systems: List<PlaceHomeSystem> = emptyList(),
    val summary: PlaceHomeSystemsSummary = PlaceHomeSystemsSummary(),
)

// ─── Section payload union ───────────────────────────────────

/** Typed payload for a section envelope — one case per launch-set id. */
// ─── address_calendar (Wedge v2 D6) ──────────────────────────

/**
 * One dated thing at this address in the next two weeks: a garbage
 * pickup, a property-tax deadline, a council meeting. The server
 * writes every string; `confidence` says whether the rule is
 * `official` or still unverified.
 */
@JsonClass(generateAdapter = true)
data class PlaceCalendarEvent(
    @Json(name = "rule_id") val ruleId: String = "",
    val kind: String = "",
    val title: String = "",
    val detail: String? = null,
    /** YYYY-MM-DD. */
    val date: String = "",
    @Json(name = "days_until") val daysUntil: Int = 0,
    @Json(name = "all_day") val allDay: Boolean = true,
    @Json(name = "lead_days") val leadDays: Int = 0,
    val scope: String = "",
    val source: String? = null,
    @Json(name = "source_url") val sourceUrl: String? = null,
    val confidence: String = "",
    @Json(name = "moved_from") val movedFrom: String? = null,
    val holiday: String? = null,
    @Json(name = "shift_days") val shiftDays: Int? = null,
    /** "household" (the household's own schedule) or "address" (a general date); null from older servers. */
    val audience: String? = null,
) {
    val holidayMoveLine: String?
        get() {
            val name = holiday?.takeIf { it.isNotBlank() } ?: return null
            val days = shiftDays?.takeIf { it > 0 } ?: return null
            if (movedFrom == null) return null
            return if (days == 1) "Moved a day for $name." else "Moved for $name."
        }
}

/**
 * The address calendar section — `needs_pickup_day` is the one thing
 * the resident must tell us; everything else is derived from the rule
 * registry (state → county → city → home, narrowest wins).
 */
@JsonClass(generateAdapter = true)
data class PlaceAddressCalendarData(
    val upcoming: List<PlaceCalendarEvent> = emptyList(),
    val next: PlaceCalendarEvent? = null,
    @Json(name = "needs_pickup_day") val needsPickupDay: Boolean = false,
    @Json(name = "window_days") val windowDays: Int = 14,
    @Json(name = "rule_count") val ruleCount: Int = 0,
    /** YYYY-MM-DD the window starts on. */
    val today: String = "",
    @Json(name = "pickup_schedule") val pickupSchedule: HouseholdPickupSchedule? = null,
    val source: String? = null,
    /**
     * The household schedule shown here. A save sends it back as `expected_version`, so a change saved
     * meanwhile on another device is not undone. Omitted by older servers.
     */
    @Json(name = "pickup_version") val pickupVersion: String? = null,
    /** Where property-tax dates are set when the home has no tax rule and its state sets none. */
    @Json(name = "tax_note") val taxNote: String? = null,
) {
    val pickupSetupMessage: String?
        get() =
            if (needsPickupDay && upcoming.none { it.kind in setOf("garbage", "recycling", "yard_waste", "bulk_pickup") }) {
                "Set your pickup day and your pickups start here."
            } else {
                null
            }
}

@JsonClass(generateAdapter = true)
data class HouseholdPickupSchedule(
    val weekday: String? = null,
    @Json(name = "recycling_frequency") val recyclingFrequency: String = "not_set",
    @Json(name = "recycling_next_date") val recyclingNextDate: String? = null,
    val collections: List<PickupCollection>? = null,
)

sealed interface PlaceSectionData {
    data class Weather(val value: PlaceWeatherData) : PlaceSectionData

    data class AirQuality(val value: PlaceAirQualityData) : PlaceSectionData

    data class Alerts(val value: PlaceAlertsData) : PlaceSectionData

    data class SunriseSunset(val value: PlaceSunriseSunsetData) : PlaceSectionData

    data class GoodDayTo(val value: PlaceGoodDayData) : PlaceSectionData

    data class YourHome(val value: PlaceYourHomeData) : PlaceSectionData

    data class HomeSystems(val value: PlaceHomeSystemsData) : PlaceSectionData

    data class HeatCold(val value: PlaceHeatColdData) : PlaceSectionData

    data class Flood(val value: PlaceFloodData) : PlaceSectionData

    data class Seismic(val value: PlaceSeismicData) : PlaceSectionData

    data class Wildfire(val value: PlaceWildfireData) : PlaceSectionData

    data class LeadRadon(val value: PlaceLeadRadonData) : PlaceSectionData

    data class DrinkingWater(val value: PlaceDrinkingWaterData) : PlaceSectionData

    data class EnvironmentalHazards(val value: PlaceEnvironmentalHazardsData) : PlaceSectionData

    data class BlockDensity(val value: PlaceBlockDensityData) : PlaceSectionData

    data class CensusContext(val value: PlaceCensusContextData) : PlaceSectionData

    data class BillBenchmark(val value: PlaceBillBenchmarkData) : PlaceSectionData

    data class Incentives(val value: PlaceIncentivesData) : PlaceSectionData

    data class RentBand(val value: PlaceRentBandData) : PlaceSectionData

    data class RealRent(val value: PlaceRealRentData) : PlaceSectionData

    data class ExemptionCheck(val value: PlaceExemptionCheckData) : PlaceSectionData

    data class CivicDistricts(val value: PlaceCivicDistrictsData) : PlaceSectionData

    data class CivicElection(val value: PlaceCivicElectionData) : PlaceSectionData

    data class AddressCalendar(val value: PlaceAddressCalendarData) : PlaceSectionData
}

// ─── The envelope ────────────────────────────────────────────

/**
 * The section envelope — the contract atom. One per section. Decoded by
 * the hand-written [PlaceSectionEnvelopeAdapterFactory] (the payload
 * type depends on the sibling `id` field, which Moshi's polymorphic
 * factory can't express).
 *
 * `data` is non-null only when `access` allows it AND `status` is one
 * of READY/PARTIAL/STALE; it is null for unavailable/error, for locked
 * sections, for UNKNOWN section ids, and when the payload itself fails
 * to decode (that one section degrades; the response survives).
 */
data class PlaceSectionEnvelope(
    /** Raw wire id — preserved even for ids this build doesn't know. */
    val id: String,
    val group: String,
    val band: PlaceBand,
    val access: PlaceSectionAccess,
    val status: PlaceSectionStatus,
    /** ISO 8601 timestamp of the underlying data. */
    val asOf: String?,
    /** Provider label, e.g. "FEMA National Flood Hazard Layer". */
    val source: String?,
    val coverage: PlaceCoverage,
    /** Why there is no data — a coverage gap or a lock reason. */
    val unavailableReason: String?,
    val data: PlaceSectionData?,
    /** The area the reading covers (TPR contract §4); null without a reading and from older servers. */
    val scope: PlaceSectionScope? = null,
    /** What kind of evidence the reading is (TPR contract §4): never a home measurement. */
    val evidence: PlaceSectionScope? = null,
    /** Where a Home's record came from, once it names its source. */
    val provenance: RecordProvenanceDto? = null,
) {
    val sectionId: PlaceSectionId get() = PlaceSectionId.from(id)

    /** A county-record section's source, in the server's words. */
    val countyRecordSource: String get() = provenance?.label ?: source ?: "County records"

    val groupId: PlaceGroup get() = PlaceGroup.from(group)

    val weather: PlaceWeatherData? get() = (data as? PlaceSectionData.Weather)?.value
    val airQuality: PlaceAirQualityData? get() = (data as? PlaceSectionData.AirQuality)?.value
    val alerts: PlaceAlertsData? get() = (data as? PlaceSectionData.Alerts)?.value
    val sunriseSunset: PlaceSunriseSunsetData? get() = (data as? PlaceSectionData.SunriseSunset)?.value
    val goodDayTo: PlaceGoodDayData? get() = (data as? PlaceSectionData.GoodDayTo)?.value
    val yourHome: PlaceYourHomeData? get() = (data as? PlaceSectionData.YourHome)?.value
    val homeSystems: PlaceHomeSystemsData? get() = (data as? PlaceSectionData.HomeSystems)?.value
    val heatCold: PlaceHeatColdData? get() = (data as? PlaceSectionData.HeatCold)?.value
    val flood: PlaceFloodData? get() = (data as? PlaceSectionData.Flood)?.value
    val seismic: PlaceSeismicData? get() = (data as? PlaceSectionData.Seismic)?.value
    val wildfire: PlaceWildfireData? get() = (data as? PlaceSectionData.Wildfire)?.value
    val leadRadon: PlaceLeadRadonData? get() = (data as? PlaceSectionData.LeadRadon)?.value
    val drinkingWater: PlaceDrinkingWaterData? get() = (data as? PlaceSectionData.DrinkingWater)?.value
    val environmentalHazards: PlaceEnvironmentalHazardsData?
        get() = (data as? PlaceSectionData.EnvironmentalHazards)?.value
    val blockDensity: PlaceBlockDensityData? get() = (data as? PlaceSectionData.BlockDensity)?.value
    val censusContext: PlaceCensusContextData? get() = (data as? PlaceSectionData.CensusContext)?.value
    val billBenchmark: PlaceBillBenchmarkData? get() = (data as? PlaceSectionData.BillBenchmark)?.value
    val incentives: PlaceIncentivesData? get() = (data as? PlaceSectionData.Incentives)?.value
    val rentBand: PlaceRentBandData? get() = (data as? PlaceSectionData.RentBand)?.value
    val realRent: PlaceRealRentData? get() = (data as? PlaceSectionData.RealRent)?.value

    val exemptionCheck: PlaceExemptionCheckData? get() = (data as? PlaceSectionData.ExemptionCheck)?.value
    val civicDistricts: PlaceCivicDistrictsData? get() = (data as? PlaceSectionData.CivicDistricts)?.value
    val civicElection: PlaceCivicElectionData? get() = (data as? PlaceSectionData.CivicElection)?.value
    val addressCalendar: PlaceAddressCalendarData? get() = (data as? PlaceSectionData.AddressCalendar)?.value
}

// ─── Response root ───────────────────────────────────────────

@JsonClass(generateAdapter = true)
data class PlaceAddressRef(
    /** Display label, e.g. "1421 SE Oak St, Portland". */
    val label: String,
    val line1: String,
    val city: String,
    val state: String,
    @Json(name = "postal_code") val postalCode: String? = null,
)

@JsonClass(generateAdapter = true)
data class PlaceGroupBlock(
    val group: String,
    /** Server-rendered group label, e.g. "Risk & readiness". */
    val label: String,
    val sections: List<PlaceSectionEnvelope> = emptyList(),
) {
    val groupId: PlaceGroup get() = PlaceGroup.from(group)
}

/** A reading's area covered or kind of evidence (TPR contract §4): a token for logic and the words to show. */
data class PlaceSectionScope(
    val kind: String,
    val label: String,
)

/**
 * Who is looking at a Home's Place. [role] picks which sections apply:
 * "owner" (value and the exemption check), "renter" (the rent sections),
 * "member" (the Home's facts) or "nonresident" (guests and service
 * providers: public facts only). [stage] is "setup" (set up, not
 * verified), "claimed" or "verified"; [ownership] is "confirmed",
 * "pending" or "none". Strings, so a new value never fails the decode.
 */
@JsonClass(generateAdapter = true)
data class PlaceViewer(
    val role: String,
    val stage: String,
    val ownership: String,
)

/**
 * `GET /api/homes/:id/intelligence` — grouped section envelopes for an
 * address. `regionSupported = false` drives the "coming to your region"
 * state for non-US addresses.
 */
@JsonClass(generateAdapter = true)
data class PlaceIntelligence(
    val place: PlaceAddressRef,
    val tier: PlaceTier,
    @Json(name = "region_supported") val regionSupported: Boolean,
    /** ISO 8601. */
    @Json(name = "generated_at") val generatedAt: String,
    val groups: List<PlaceGroupBlock> = emptyList(),
    /** Whether this viewer can start residency verification here; false for guests and service providers. */
    @Json(name = "verify_available") val verifyAvailable: Boolean? = null,
    /** Who is looking; sections that don't apply to the role are left out. Null from older servers. */
    val viewer: PlaceViewer? = null,
    /** `Home.move_in_date` (YYYY-MM-DD) for the movers card; null without household access and from older servers. */
    @Json(name = "move_in_date") val moveInDate: String? = null,
    /** The home's IANA time zone (Today turns over at its midnight); null without coordinates and from older servers. */
    @Json(name = "time_zone") val timeZone: String? = null,
    /** The Home Money Check's cards for the money page, the confirmed owner's. Null when there are none and from older servers. */
    @Json(name = "money_cards") val moneyCards: List<PlaceMoneyCard>? = null,
) {
    /** [timeZone] as a zone: every clock time shown for this place is read in it (TPR contract); null when unknown. */
    val homeZone: ZoneId? get() = timeZone?.let { runCatching { ZoneId.of(it) }.getOrNull() }
}

/**
 * One card of the Home Money Check on the money page, in words to draw as they come: the server writes every
 * line, so a new check needs no app release. Tones and ids are strings, so a new value never fails the decode.
 */
@JsonClass(generateAdapter = true)
data class PlaceMoneyCard(
    /** "property_tax_check" today; an id this build doesn't know is still drawn. */
    val id: String,
    val title: String,
    val chip: PlaceMoneyCardChip? = null,
    val lead: String? = null,
    val rows: List<PlaceMoneyCardRow> = emptyList(),
    val notes: List<String> = emptyList(),
    /** Where the figures come from, with their date. */
    val source: String? = null,
    val action: PlaceMoneyCardAction? = null,
)

/** [tone] is "warning", "success" or "neutral". */
@JsonClass(generateAdapter = true)
data class PlaceMoneyCardChip(
    val tone: String,
    val text: String,
)

@JsonClass(generateAdapter = true)
data class PlaceMoneyCardRow(
    val id: String,
    val label: String,
    val value: String,
)

/** One next step: an https page, or an app link in the words notifications use ("/place?section=money"). */
@JsonClass(generateAdapter = true)
data class PlaceMoneyCardAction(
    val label: String,
    val url: String,
)

// ─── Anonymous T0 preview (`GET /api/public/place`) ──────────

/**
 * The preview endpoint does NOT return the full envelope. It returns a
 * deliberately small, sanitized shape (the §4 anti-leak rule): only the
 * free Band-A subset live (flood, density bucket, area teaser) plus
 * locked descriptors for everything recurring/exact, so the client can
 * render the locked cards + the soft wall.
 */
enum class PlacePreviewStatus {
    @Json(name = "ready")
    READY,

    @Json(name = "partial")
    PARTIAL,

    /**
     * We could not read an address out of what was typed. NOT the same as
     * [UNSUPPORTED_REGION] — rendering the two alike told every US visitor
     * during a geocoder outage that the product was not for them.
     */
    @Json(name = "could_not_place")
    COULD_NOT_PLACE,

    @Json(name = "unsupported_region")
    UNSUPPORTED_REGION,
    UNKNOWN,
}

/** ready / unavailable for the free preview mini-sections. */
enum class PlacePreviewSectionStatus {
    @Json(name = "ready")
    READY,

    @Json(name = "unavailable")
    UNAVAILABLE,
}

@JsonClass(generateAdapter = true)
data class PlacePreviewFlood(
    val status: PlacePreviewSectionStatus,
    val zone: String? = null,
    val description: String? = null,
    val source: String,
)

@JsonClass(generateAdapter = true)
data class PlacePreviewDensity(
    val status: PlacePreviewSectionStatus,
    /** k-anon bucket only — never a count (§4.1). */
    val bucket: PlaceDensityBucket,
    val label: String,
    val source: String,
)

@JsonClass(generateAdapter = true)
data class PlacePreviewArea(
    val status: PlacePreviewSectionStatus,
    @Json(name = "median_year_built") val medianYearBuilt: Int? = null,
    @Json(name = "median_home_value") val medianHomeValue: Double? = null,
    val note: String,
    val source: String,
)

/** What tier opens a locked preview section: account = T1, claim = T3. */
enum class PlacePreviewUnlock {
    @Json(name = "account")
    ACCOUNT,

    @Json(name = "claim")
    CLAIM,
    UNKNOWN,
}

/** A gated section descriptor — drives a LockedCard + the soft wall. */
@JsonClass(generateAdapter = true)
data class PlacePreviewLockedSection(
    val id: String,
    val group: String,
    val title: String,
    val band: PlaceBand,
    val unlock: PlacePreviewUnlock,
    val reason: String,
) {
    val groupId: PlaceGroup get() = PlaceGroup.from(group)
}

/** Sanitized area-level place identity (no exact coords). */
@JsonClass(generateAdapter = true)
data class PlacePreviewPlaceRef(
    val address: String? = null,
    val city: String? = null,
    val state: String? = null,
    val zipcode: String? = null,
    /** Where it is; null from an older server. */
    val latitude: Double? = null,
    val longitude: Double? = null,
)

/** The free demonstration subset (present on ready/partial). */
@JsonClass(generateAdapter = true)
data class PlacePreviewFree(
    val flood: PlacePreviewFlood,
    val density: PlacePreviewDensity,
    val area: PlacePreviewArea,
)

/** Which real figure the preview's money lead is built from. */
enum class MoneyLeadKind {
    @Json(name = "flood_premium")
    FLOOD_PREMIUM,

    @Json(name = "rent_band")
    RENT_BAND,

    /** The area's typical home value (LOOKUPORDER 1.5). A client that draws [PlacePreviewMoney] leaves it out. */
    @Json(name = "home_value")
    HOME_VALUE,

    UNKNOWN,
}

/**
 * The preview's lead figure (Wave 4) — a real dollar band from FEMA's
 * NFIP policies or HUD's fair market rents, with the scope it is true
 * at. `money_lead` is null when no figure was available; the tiles then
 * carry the page exactly as before. NEVER synthesize a figure
 * client-side: the whole point is that this one is real.
 */
@JsonClass(generateAdapter = true)
data class PlaceMoneyLead(
    val kind: MoneyLeadKind = MoneyLeadKind.UNKNOWN,
    val headline: String = "",
    val detail: String = "",
    val low: Int = 0,
    val high: Int = 0,
    /** "census tract" or "county" — how specific the figure actually is. */
    val scope: String = "",
    val source: String = "",
) {
    /**
     * The server writes the sentence; the client only decides whether
     * there is one to show. An empty headline is nothing to lead with —
     * and a required field here would take the WHOLE anonymous preview
     * down over the one section that is meant to be optional. Parity
     * twin of the iOS `PlaceMoneyLead.isRenderable`.
     */
    val isRenderable: Boolean get() = headline.isNotEmpty()
}

/**
 * `GET /api/public/place?address=` — the anonymous, address-only
 * preview. Non-persistent (no DB writes): close and reopen still hits
 * the wall.
 */

/** The aha card's tone — an open set; an unknown tone renders as INFO. */
enum class PlacePreviewAhaTone(val raw: String) {
    ALERT("alert"),
    WATCH("watch"),
    INFO("info"),
    CALM("calm"),
    ;

    companion object {
        fun from(raw: String?): PlacePreviewAhaTone = entries.firstOrNull { it.raw == raw } ?: INFO
    }
}

/**
 * Wedge v2 D1 — the one most surprising READY fact for this address,
 * chosen server-side (`placePreviewService.pickAha`) and written in the
 * server's words. Parity twin of the iOS `PlacePreviewAha`.
 */
@JsonClass(generateAdapter = true)
data class PlacePreviewAha(
    /** The section the fact came from; null for the calm fallback. */
    @Json(name = "section_id") val sectionId: String? = null,
    /** Raw wire tone — see [toneEnum]. */
    val tone: String? = null,
    val grade: String = "",
    val headline: String = "",
    val detail: String = "",
    @Json(name = "follow_up") val followUp: String = "",
) {
    val toneEnum: PlacePreviewAhaTone get() = PlacePreviewAhaTone.from(tone)

    /** An empty headline is nothing to lead with. */
    val isRenderable: Boolean get() = headline.isNotEmpty()
}

@JsonClass(generateAdapter = true)
data class PlacePreview(
    val status: PlacePreviewStatus,
    /** Always "preview". */
    val tier: String,
    /** "US" or null (null on unsupported region). */
    val region: String? = null,
    /** Present on UNSUPPORTED_REGION. */
    val message: String? = null,
    val place: PlacePreviewPlaceRef? = null,
    /** Null ⇒ no figure was available. Fall back to the tiles; never
     * invent one. */
    @Json(name = "money_lead") val moneyLead: PlaceMoneyLead? = null,
    /** Wedge v2 D1: the card that leads the page. Null on older backends. */
    val aha: PlacePreviewAha? = null,
    /**
     * Wedge v2 D1: every Band-A section as a one-shot snapshot, in the
     * same envelope the claimed dashboard renders. Null on older
     * backends, in which case [free] carries the page as before.
     */
    val sections: List<PlaceSectionEnvelope>? = null,
    val free: PlacePreviewFree? = null,
    val locked: List<PlacePreviewLockedSection>? = null,
    val disclaimer: String? = null,
    /** LOOKUPORDER 1.1: the order to draw the blocks in. Null from older servers: the built-in order. */
    val layout: PlacePreviewLayout? = null,
    /** LOOKUPORDER 1.2: one row per check that has an answer, worst first. */
    val glance: List<PlacePreviewGlanceRow>? = null,
    /** LOOKUPORDER 1.3: the checks that could not be made today. */
    @Json(name = "not_checked") val notChecked: List<PlacePreviewNotChecked>? = null,
    /** LOOKUPORDER 1.7: the area's money figures and price curve. Every part optional. */
    val money: PlacePreviewMoney? = null,
    /** LOOKUPORDER 1.5: the flood cost band (`flood_premium`), sent whenever it is held; first in Risk & readiness. */
    @Json(name = "flood_cost") val floodCost: PlaceMoneyLead? = null,
    /** LOOKUPORDER 5.1a: the signed ticket the reading takes beside the address; absent from older servers. */
    @Json(name = "reading_ticket") val readingTicket: String? = null,
)

/**
 * LOOKUPORDER 1.1: the server's order for the lookup. `order` names blocks (`aha`, `glance`, `money`, `record`,
 * `ask`, `ballot`, `group:<id>`, `section:<id>`, `locked`, `not_checked`, `privacy`); a name a client does not
 * know is skipped.
 */
@JsonClass(generateAdapter = true)
data class PlacePreviewLayout(
    val version: String? = null,
    val order: List<String>? = null,
)

/** LOOKUPORDER 1.2: one line of the glance card; a tap goes to [sectionId]'s card. */
@JsonClass(generateAdapter = true)
data class PlacePreviewGlanceRow(
    val id: String = "",
    val label: String = "",
    val value: String = "",
    /** `alert`, `watch`, `calm` or `info`, the stand-out card's tones; see [toneEnum]. */
    val tone: String? = null,
    @Json(name = "section_id") val sectionId: String? = null,
) {
    val toneEnum: PlacePreviewAhaTone get() = PlacePreviewAhaTone.from(tone)
}

/** LOOKUPORDER 1.3: a section that is `error` or `unavailable` today, by its label. */
@JsonClass(generateAdapter = true)
data class PlacePreviewNotChecked(
    val id: String = "",
    val label: String = "",
)

/** LOOKUPORDER 1.7: the money card. Area figures, never this home's own value. */
@JsonClass(generateAdapter = true)
data class PlacePreviewMoney(
    val value: PlaceMoneyFigure? = null,
    val trend: PlaceMoneyTrend? = null,
    val tax: PlaceMoneyFigure? = null,
    @Json(name = "record_line") val recordLine: String? = null,
) {
    val isRenderable: Boolean get() = value?.amount != null || tax?.amount != null || trend?.isDrawable == true
}

/** A typical dollar figure for the area: the home value or the property tax a year. */
@JsonClass(generateAdapter = true)
data class PlaceMoneyFigure(
    val amount: Double? = null,
    val label: String? = null,
    val scope: String? = null,
    val source: String? = null,
)

/**
 * The area's home price index over the years (FHFA), as percent change since the first year. A price-change index,
 * never a home's value: never drawn as dollars.
 */
@JsonClass(generateAdapter = true)
data class PlaceMoneyTrend(
    /** `zip` or `county`: where [lastChangePct] is from. The curve is always the county's. */
    val scope: String? = null,
    /** What [lastChangePct] is about: "ZIP 98607", or the county's name. */
    @Json(name = "area_name") val areaName: String? = null,
    /** The county the curve draws, and its own last yearly change. */
    @Json(name = "county_name") val countyName: String? = null,
    @Json(name = "county_last_change_pct") val countyLastChangePct: Double? = null,
    val year: Int? = null,
    @Json(name = "last_change_pct") val lastChangePct: Double? = null,
    @Json(name = "since_year") val sinceYear: Int? = null,
    @Json(name = "since_change_pct") val sinceChangePct: Double? = null,
    val years: List<Int>? = null,
    @Json(name = "change_since_first_pct") val changeSinceFirstPct: List<Double>? = null,
    val source: String? = null,
) {
    /** Two points or more make a line. */
    val isDrawable: Boolean get() = (changeSinceFirstPct?.size ?: 0) >= 2
}

/** `POST /api/public/place/reading`: the address exactly as the lookup used it. */
@JsonClass(generateAdapter = true)
data class PlaceReadingRequest(
    val address: String,
    /** The lookup's `reading_ticket`, when it sent one (not sent when null). */
    val ticket: String? = null,
)

/** The route's answer: `{ reading }`. */
@JsonClass(generateAdapter = true)
data class PlaceReadingResponse(
    val reading: PlaceReading? = null,
)

/**
 * Pantopus AI's reading of the lookup (LOOKUPORDER 5.1), written from the page's public records only: what matters
 * most, the steps in order with the agency behind each, what the page can't tell, and three questions with answers.
 */
@JsonClass(generateAdapter = true)
data class PlaceReading(
    val matters: String = "",
    val steps: List<PlaceReadingStep> = emptyList(),
    @Json(name = "cannot_tell") val cannotTell: String = "",
    val questions: List<PlaceReadingQuestion> = emptyList(),
) {
    /** Never a half reading: without what matters, what it can't tell and its questions there is none to show. */
    val isComplete: Boolean get() = matters.isNotBlank() && cannotTell.isNotBlank() && questions.isNotEmpty()
}

@JsonClass(generateAdapter = true)
data class PlaceReadingStep(
    val text: String = "",
    /** The agency that publishes the fact, e.g. "EPA". */
    val source: String = "",
)

@JsonClass(generateAdapter = true)
data class PlaceReadingQuestion(
    val q: String = "",
    val a: String = "",
)
