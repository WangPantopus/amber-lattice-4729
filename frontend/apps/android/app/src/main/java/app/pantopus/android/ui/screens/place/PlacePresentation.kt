package app.pantopus.android.ui.screens.place

import androidx.compose.ui.graphics.Color
import app.pantopus.android.core.LaunchFeatures
import app.pantopus.android.data.api.models.place.AirQualityCategory
import app.pantopus.android.data.api.models.place.BallotPhase
import app.pantopus.android.data.api.models.place.BenchmarkComparison
import app.pantopus.android.data.api.models.place.ExemptionFilingStatus
import app.pantopus.android.data.api.models.place.FloodRiskLevel
import app.pantopus.android.data.api.models.place.GoodDayVerdict
import app.pantopus.android.data.api.models.place.PlaceIntelligence
import app.pantopus.android.data.api.models.place.PlaceMoneyCard
import app.pantopus.android.data.api.models.place.PlaceSectionEnvelope
import app.pantopus.android.data.api.models.place.PlaceSectionId
import app.pantopus.android.data.api.models.place.PlaceSectionStatus
import app.pantopus.android.data.api.models.place.PlaceSunriseSunsetData
import app.pantopus.android.data.api.models.place.PlaceTier
import app.pantopus.android.data.api.models.place.RealRentState
import app.pantopus.android.data.api.models.place.SeismicDesignCategory
import app.pantopus.android.ui.screens.place.components.PlaceChipModel
import app.pantopus.android.ui.screens.place.components.PlaceChipTone
import app.pantopus.android.ui.screens.place.components.PlaceHeroVariant
import app.pantopus.android.ui.screens.place.components.PlaceSectionCardState
import app.pantopus.android.ui.theme.PantopusColors
import app.pantopus.android.ui.theme.PantopusIcon
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Place dashboard — contract → presentation. A faithful port of the web
 * `frontend/apps/web/src/components/place/presentation.tsx` and the iOS
 * `PlacePresentation.swift`: maps PlaceIntelligence section envelopes
 * onto the Phase-2 archetype cards, and derives the "Today's Pulse" hero
 * from the Today sections. Pure + data-driven. Keep all three in lockstep.
 */

data class PlaceSectionDisplayConfig(
    val icon: PantopusIcon,
    val title: String,
    val inline: Boolean = false,
    val sparkline: Boolean = false,
)

/** One section's derived reading (value / chip / caption / status dot). */
data class PlaceSectionReading(
    val value: String? = null,
    val chip: PlaceChipModel? = null,
    val caption: String? = null,
    val statusDot: Color? = null,
)

data class PlaceDerivedPulse(
    val variant: PlaceHeroVariant,
    val title: String,
    val chip: PlaceChipModel,
    val heroIcon: PantopusIcon,
    val nudgeIcon: PantopusIcon,
    val nudgeText: String?,
)

data class PlaceVerifyLockedItem(
    val icon: PantopusIcon,
    val title: String,
    val reason: String,
)

// ── Who is looking (the founder's Place rules, 2026-10-08) ──────
// Mirrors the web and iOS handling of `viewer`. Older servers send none,
// and then nothing is withheld client-side.

/** How the viewer sees the Home's value: the confirmed owner's, waiting on a pending owner, absent for others. */
enum class PlaceValueAccess { SHOWN, PENDING, HIDDEN }

val PlaceIntelligence.valueAccess: PlaceValueAccess
    get() {
        val who = viewer ?: return PlaceValueAccess.SHOWN
        return when {
            who.role == "owner" && who.ownership == "confirmed" -> PlaceValueAccess.SHOWN
            who.role == "owner" -> PlaceValueAccess.PENDING
            else -> PlaceValueAccess.HIDDEN
        }
    }

/** Rate watch, deed alerts and the property-tax check are the owner's, like the exemption check. */
val PlaceIntelligence.ownerTools: Boolean
    get() = viewer == null || viewer.role == "owner"

/** The Home Money Check's property tax card, which takes the place of the "How appeals work" note. */
val PlaceIntelligence.propertyTaxCheck: PlaceMoneyCard?
    get() = moneyCards?.firstOrNull { it.id == PROPERTY_TAX_CHECK }

/**
 * Any other card of the Home Money Check, each under its own title. The appeal packet's is for builds from before Tax
 * appeal, whose button is on the page.
 */
val PlaceIntelligence.otherMoneyCards: List<PlaceMoneyCard>
    get() = moneyCards.orEmpty().filter { it.id != PROPERTY_TAX_CHECK && it.id != APPEAL_PACKET }

private const val PROPERTY_TAX_CHECK = "property_tax_check"
private const val APPEAL_PACKET = "appeal_packet"

/** Property tax is the owner's to question: whoever rents, or only visits, isn't sent to Tax appeal. */
val PlaceIntelligence.offersTaxAppeal: Boolean
    get() = viewer?.role != "renter" && viewer?.role != "nonresident"

/** Set up but not verified (T1): every lock is the verify-by-mail step, never another claim. */
val PlaceIntelligence.verifiesFirst: Boolean
    get() = tier == PlaceTier.T1

/** The server left this detail page's group out for the viewer (a guest's Your home or Money signals). */
fun PlaceIntelligence.leavesOut(detail: PlaceDetailGroup): Boolean =
    viewer != null &&
        (detail == PlaceDetailGroup.YOUR_HOME || detail == PlaceDetailGroup.MONEY) &&
        groups.none { it.groupId in detail.groups }

object PlacePresentation {
    // ── formatting helpers ─────────────────────────────────────

    fun money(n: Double?): String? {
        if (n == null || n.isNaN() || n.isInfinite()) return null
        return "$" + String.format(Locale.US, "%,d", Math.round(n))
    }

    fun grouped(n: Int): String = String.format(Locale.US, "%,d", n)

    // Instants arrive either as UTC ("…Z") or with an offset ("…-07:00");
    // OffsetDateTime handles both (and fractional seconds), Instant only "Z".
    private fun parseInstant(iso: String?): Instant? =
        iso?.let {
            runCatching { java.time.OffsetDateTime.parse(it).toInstant() }.getOrNull()
                ?: runCatching { Instant.parse(it) }.getOrNull()
        }

    /**
     * "9:12 AM" — the freshness clock, on the place's clock ([zone], the home's `time_zone`). Null without a zone:
     * every clock time shown for a place is in its zone, and an unknown zone shows none (TPR contract).
     */
    fun fmtTime(
        iso: String?,
        zone: ZoneId? = ZoneId.systemDefault(),
    ): String? {
        val instant = parseInstant(iso) ?: return null
        return DateTimeFormatter
            .ofPattern("h:mm a", Locale.US)
            .withZone(zone ?: return null)
            .format(instant)
    }

    /** "November 17" (with the year when it isn't this one): a verification's day, in the place's zone when it is known. */
    fun fmtMonthDay(
        iso: String?,
        zone: ZoneId? = ZoneId.systemDefault(),
    ): String? {
        val instant = parseInstant(iso) ?: return null
        val inZone = zone ?: ZoneId.systemDefault()
        val sameYear = instant.atZone(inZone).year == Instant.now().atZone(inZone).year
        return DateTimeFormatter
            .ofPattern(if (sameYear) "MMMM d" else "MMMM d, yyyy", Locale.US)
            .withZone(inZone)
            .format(instant)
    }

    /** "May 2026" — the property as-of stamp, in the place's zone when it is known. */
    fun fmtMonthYear(
        iso: String?,
        zone: ZoneId? = ZoneId.systemDefault(),
    ): String? {
        val instant = parseInstant(iso) ?: return null
        return DateTimeFormatter
            .ofPattern("MMM yyyy", Locale.US)
            .withZone(zone ?: ZoneId.systemDefault())
            .format(instant)
    }

    /**
     * "Mar 2023" from a bare calendar month ("2023-03"). NEVER routed
     * through an instant: midnight-UTC-on-the-1st formatted in a
     * US-local zone is the previous day — every US timezone rendered
     * the user's one entered fact as the WRONG month.
     */
    fun fmtYearMonth(yearMonth: String?): String? {
        val raw = yearMonth?.trim().orEmpty()
        if (raw.isEmpty()) return null
        return try {
            java.time.YearMonth
                .parse(raw)
                .format(DateTimeFormatter.ofPattern("MMM yyyy", Locale.US))
        } catch (_: java.time.format.DateTimeParseException) {
            null
        }
    }

    /**
     * "today", or "as of Sep 24" when the sun times belong to another day at the place: their `date` (or their own
     * wall-clock date) against today's date in the place's [zone], never the phone's (contract §1).
     */
    fun fmtSunDay(
        data: PlaceSunriseSunsetData,
        zone: ZoneId?,
    ): String? {
        val day = data.localDate(zone) ?: return null
        if (day == java.time.LocalDate.now(zone ?: ZoneId.systemDefault())) return "today"
        return "as of " + day.format(DateTimeFormatter.ofPattern("MMM d", Locale.US))
    }

    /**
     * "6:42a" — the compact sun clock. Pass the place's wall clock
     * ([PlaceSunriseSunsetData.localSunrise]): a LOCAL time with no zone
     * or seconds ("2026-06-12T05:19"), read as a LocalDateTime for its
     * hour and minute (no zone conversion); an instant falls back to the
     * phone's zone for safety.
     */
    fun fmtSunClock(iso: String): String {
        val t =
            runCatching { java.time.LocalDateTime.parse(iso) }.getOrNull()
                ?: parseInstant(iso)?.atZone(ZoneId.systemDefault())?.toLocalDateTime()
                ?: return ""
        var h = t.hour
        val m = "%02d".format(t.minute)
        val suffix = if (h >= 12) "p" else "a"
        h %= 12
        if (h == 0) h = 12
        return "$h:$m$suffix"
    }

    // ── tone maps ──────────────────────────────────────────────

    private fun aqiDot(category: AirQualityCategory): Color =
        when (category) {
            AirQualityCategory.GOOD -> PantopusColors.home
            AirQualityCategory.MODERATE, AirQualityCategory.UNHEALTHY_SENSITIVE -> PantopusColors.warning
            AirQualityCategory.UNHEALTHY, AirQualityCategory.VERY_UNHEALTHY, AirQualityCategory.HAZARDOUS ->
                PantopusColors.error
            AirQualityCategory.UNKNOWN -> PantopusColors.appTextMuted
        }

    private fun floodChip(
        level: FloodRiskLevel,
        zoneLabel: String,
    ): PlaceChipModel =
        when (level) {
            FloodRiskLevel.MINIMAL -> PlaceChipModel(PlaceChipTone.SUCCESS, "Minimal risk")
            FloodRiskLevel.MODERATE -> PlaceChipModel(PlaceChipTone.WARNING, "Moderate risk")
            FloodRiskLevel.HIGH -> PlaceChipModel(PlaceChipTone.ERROR, "High risk")
            FloodRiskLevel.UNKNOWN -> PlaceChipModel(PlaceChipTone.NEUTRAL, zoneLabel)
        }

    // ── per-section display config (icon/title/layout) ─────────

    fun config(id: PlaceSectionId): PlaceSectionDisplayConfig =
        when (id) {
            PlaceSectionId.WEATHER -> PlaceSectionDisplayConfig(PantopusIcon.CloudSun, "Weather", inline = true)
            PlaceSectionId.AIR_QUALITY -> PlaceSectionDisplayConfig(PantopusIcon.Wind, "Air quality", inline = true)
            PlaceSectionId.ALERTS -> PlaceSectionDisplayConfig(PantopusIcon.Bell, "Alerts", inline = true)
            PlaceSectionId.SUNRISE_SUNSET ->
                PlaceSectionDisplayConfig(PantopusIcon.Sunrise, "Sunrise & sunset", inline = true)
            PlaceSectionId.GOOD_DAY_TO ->
                PlaceSectionDisplayConfig(PantopusIcon.ListChecks, "Good day to\u2026", inline = true)
            // No value trend: the section has no value history, so a line here would be invented.
            PlaceSectionId.YOUR_HOME -> PlaceSectionDisplayConfig(PantopusIcon.Home, "Your home")
            PlaceSectionId.HOME_SYSTEMS -> PlaceSectionDisplayConfig(PantopusIcon.Wrench, "Systems", inline = true)
            PlaceSectionId.FLOOD -> PlaceSectionDisplayConfig(PantopusIcon.Waves, "Flood", inline = true)
            PlaceSectionId.HEAT_COLD ->
                PlaceSectionDisplayConfig(PantopusIcon.Sun, "Heat & cold", inline = true)
            PlaceSectionId.SEISMIC -> PlaceSectionDisplayConfig(PantopusIcon.Activity, "Earthquake", inline = true)
            PlaceSectionId.WILDFIRE -> PlaceSectionDisplayConfig(PantopusIcon.Flame, "Wildfire", inline = true)
            PlaceSectionId.LEAD_RADON -> PlaceSectionDisplayConfig(PantopusIcon.TestTube, "Lead & radon")
            PlaceSectionId.DRINKING_WATER -> PlaceSectionDisplayConfig(PantopusIcon.Droplets, "Water")
            PlaceSectionId.ENVIRONMENTAL_HAZARDS -> PlaceSectionDisplayConfig(PantopusIcon.Factory, "Environment")
            PlaceSectionId.BLOCK_DENSITY -> PlaceSectionDisplayConfig(PantopusIcon.Users, "Verified homes nearby")
            PlaceSectionId.CENSUS_CONTEXT -> PlaceSectionDisplayConfig(PantopusIcon.Home, "Homes here")
            PlaceSectionId.BILL_BENCHMARK -> PlaceSectionDisplayConfig(PantopusIcon.Zap, "Bill benchmark")
            PlaceSectionId.INCENTIVES -> PlaceSectionDisplayConfig(PantopusIcon.BadgePercent, "Incentives")
            PlaceSectionId.RENT_BAND -> PlaceSectionDisplayConfig(PantopusIcon.Building2, "Rent band")
            PlaceSectionId.REAL_RENT -> PlaceSectionDisplayConfig(PantopusIcon.Users, "Real rent on your block")
            PlaceSectionId.EXEMPTION_CHECK -> PlaceSectionDisplayConfig(PantopusIcon.Landmark, "Homestead exemption")
            PlaceSectionId.CIVIC_DISTRICTS -> PlaceSectionDisplayConfig(PantopusIcon.Landmark, "Your districts")
            PlaceSectionId.ADDRESS_CALENDAR ->
                PlaceSectionDisplayConfig(PantopusIcon.CalendarDays, "Address calendar", inline = true)
            PlaceSectionId.CIVIC_ELECTION ->
                PlaceSectionDisplayConfig(PantopusIcon.Vote, "Next election", inline = true)
            PlaceSectionId.UNKNOWN -> PlaceSectionDisplayConfig(PantopusIcon.MapPin, "Place")
        }

    /** Freshness stamp (only weather + your_home + census show one), on the place's clock ([zone]). */
    fun asOf(
        env: PlaceSectionEnvelope,
        zone: ZoneId? = ZoneId.systemDefault(),
    ): String? =
        when (env.sectionId) {
            PlaceSectionId.WEATHER -> fmtTime(env.asOf, zone)
            PlaceSectionId.YOUR_HOME, PlaceSectionId.CENSUS_CONTEXT -> fmtMonthYear(env.asOf, zone)
            else -> null
        }

    // ── the reading: build value/chip/caption/dot from typed data ─

    /** [zone]: the place's (`PlaceIntelligence.homeZone`), for the sun times and their day. */
    @Suppress("CyclomaticComplexMethod", "LongMethod")
    fun reading(
        env: PlaceSectionEnvelope,
        zone: ZoneId? = ZoneId.systemDefault(),
    ): PlaceSectionReading =
        when (env.sectionId) {
            PlaceSectionId.WEATHER -> {
                val d = env.weather ?: return PlaceSectionReading()
                val label = if (d.conditionLabel.isEmpty()) "" else ", ${d.conditionLabel.lowercase()}"
                PlaceSectionReading(value = "${Math.round(d.currentTempF)}°$label")
            }
            PlaceSectionId.AIR_QUALITY -> {
                val d = env.airQuality ?: return PlaceSectionReading()
                PlaceSectionReading(value = "${d.categoryLabel} (${d.index})", statusDot = aqiDot(d.category))
            }
            PlaceSectionId.ALERTS -> {
                val d = env.alerts ?: return PlaceSectionReading()
                val n = d.active.size
                if (n == 0) {
                    PlaceSectionReading(value = "None", statusDot = PantopusColors.home)
                } else {
                    PlaceSectionReading(value = "$n active", statusDot = PantopusColors.error)
                }
            }
            PlaceSectionId.SUNRISE_SUNSET -> {
                val d = env.sunriseSunset ?: return PlaceSectionReading()
                val times = "${fmtSunClock(d.localSunrise(zone))} · ${fmtSunClock(d.localSunset(zone))}"
                // Another day's times say so, as Today's sun card does: never read as today's.
                val day = fmtSunDay(d, zone)?.takeUnless { it == "today" }
                PlaceSectionReading(value = day?.let { "$times · $it" } ?: times)
            }
            PlaceSectionId.GOOD_DAY_TO -> {
                val d = env.goodDayTo ?: return PlaceSectionReading()
                // Lead with what the row says yes to; a row of no's still
                // reads usefully rather than rendering blank.
                val yes = d.tiles.filter { it.verdict == GoodDayVerdict.YES }
                if (yes.isEmpty()) {
                    PlaceSectionReading(value = "Nothing outdoors today", statusDot = PantopusColors.warning)
                } else {
                    PlaceSectionReading(
                        value = yes.take(2).joinToString(", ") { it.label.lowercase() },
                        statusDot = PantopusColors.home,
                    )
                }
            }
            PlaceSectionId.HOME_SYSTEMS -> {
                val d = env.homeSystems ?: return PlaceSectionReading()
                when {
                    d.summary.pastExpectedCount > 0 ->
                        PlaceSectionReading(
                            value = "${d.summary.pastExpectedCount} past expected life",
                            statusDot = PantopusColors.error,
                        )
                    d.summary.agingCount > 0 ->
                        PlaceSectionReading(
                            value = "${d.summary.agingCount} aging",
                            statusDot = PantopusColors.warning,
                        )
                    // An unknown year is never "within expected life" (as iPhone says it).
                    d.systems.any { it.status == "unknown" } ->
                        d.systems.count { it.status == "unknown" }.let { unknown ->
                            PlaceSectionReading(value = if (unknown == 1) "1 install year unknown" else "$unknown install years unknown")
                        }
                    else ->
                        PlaceSectionReading(
                            value = "All within expected life",
                            statusDot = PantopusColors.home,
                        )
                }
            }
            PlaceSectionId.HEAT_COLD -> {
                val d = env.heatCold ?: return PlaceSectionReading()
                when (d.mode) {
                    "cold" -> PlaceSectionReading(value = "Freeze expected", statusDot = PantopusColors.error)
                    "heat" ->
                        PlaceSectionReading(
                            value = "${d.heatDays.firstOrNull { it.level == d.peakLevel }?.label ?: "Elevated"} heat risk",
                            statusDot = if ((d.peakLevel ?: 0) >= 3) PantopusColors.error else PantopusColors.warning,
                        )
                    // `none` is the honest common case, not a missing reading.
                    else -> PlaceSectionReading(value = "Nothing expected", statusDot = PantopusColors.home)
                }
            }
            PlaceSectionId.YOUR_HOME -> {
                val d = env.yourHome ?: return PlaceSectionReading()
                val parts =
                    buildList {
                        d.yearBuilt?.let { add("Built $it") }
                        d.sqft?.let { add("${grouped(it)} sqft") }
                        (d.valueCard?.summary ?: money(d.estimatedValue)?.let { "est. value $it" })?.let { add(it) }
                    }
                // A home with only an estimate has nothing on file: the estimate says what it is.
                val nothingOnFile = d.estimate?.title ?: "Property details on file"
                PlaceSectionReading(value = if (parts.isEmpty()) nothingOnFile else parts.joinToString(" · "))
            }
            PlaceSectionId.FLOOD -> {
                val d = env.flood ?: return PlaceSectionReading()
                PlaceSectionReading(chip = floodChip(d.riskLevel, d.zoneLabel))
            }
            PlaceSectionId.SEISMIC -> {
                val d = env.seismic ?: return PlaceSectionReading()
                val high = d.designCategory == SeismicDesignCategory.D || d.designCategory == SeismicDesignCategory.E
                val cat = d.designCategory.name.take(1)
                PlaceSectionReading(
                    chip = PlaceChipModel(if (high) PlaceChipTone.WARNING else PlaceChipTone.SUCCESS, "Design category $cat"),
                )
            }
            PlaceSectionId.WILDFIRE -> {
                val d = env.wildfire ?: return PlaceSectionReading()
                val high = (d.hazardClass ?: 0) >= 4
                val tone =
                    when {
                        high -> PlaceChipTone.WARNING
                        d.burnable -> PlaceChipTone.SUCCESS
                        else -> PlaceChipTone.NEUTRAL
                    }
                PlaceSectionReading(chip = PlaceChipModel(tone, d.hazardLabel))
            }
            PlaceSectionId.LEAD_RADON -> {
                val d = env.leadRadon ?: return PlaceSectionReading()
                PlaceSectionReading(value = d.summary, caption = d.disclaimer)
            }
            PlaceSectionId.DRINKING_WATER -> {
                val d = env.drinkingWater ?: return PlaceSectionReading()
                PlaceSectionReading(value = d.summary)
            }
            PlaceSectionId.ENVIRONMENTAL_HAZARDS -> {
                val d = env.environmentalHazards ?: return PlaceSectionReading()
                PlaceSectionReading(value = d.summary, caption = d.disclaimer)
            }
            PlaceSectionId.BLOCK_DENSITY -> PlaceSectionReading() // handled specially as DensityCard
            PlaceSectionId.CENSUS_CONTEXT -> {
                val d = env.censusContext ?: return PlaceSectionReading()
                val value =
                    when {
                        d.summary.isNotEmpty() -> d.summary
                        d.medianYearBuilt != null -> "Median built ${d.medianYearBuilt}"
                        else -> "Area facts"
                    }
                PlaceSectionReading(value = value, caption = "Census, area-level — not your home")
            }
            PlaceSectionId.BILL_BENCHMARK -> {
                val d = env.billBenchmark ?: return PlaceSectionReading()
                val pct = Math.round(Math.abs(d.comparisonPct)).toInt()
                val chip =
                    when (d.comparison) {
                        BenchmarkComparison.HIGHER ->
                            PlaceChipModel(PlaceChipTone.WARNING, "$pct% above", PantopusIcon.TrendingUp)
                        BenchmarkComparison.LOWER ->
                            PlaceChipModel(PlaceChipTone.SUCCESS, "$pct% below", PantopusIcon.TrendingDown)
                        else -> null
                    }
                PlaceSectionReading(value = d.summary, chip = chip)
            }
            PlaceSectionId.INCENTIVES -> {
                val d = env.incentives ?: return PlaceSectionReading()
                PlaceSectionReading(value = d.summary)
            }
            PlaceSectionId.RENT_BAND -> {
                val d = env.rentBand ?: return PlaceSectionReading()
                val lo = money(d.bandLow) ?: ""
                val hi = money(d.bandHigh) ?: ""
                PlaceSectionReading(value = "${d.bedrooms}BR market band $lo–$hi")
            }
            PlaceSectionId.REAL_RENT -> {
                val d = env.realRent ?: return PlaceSectionReading()
                // `building` is a real reading — the block's own progress
                // toward its benchmark — not an empty card. The server
                // always composes the sentence, so both states read.
                val chip =
                    if (d.state == RealRentState.BUILDING) {
                        PlaceChipModel(PlaceChipTone.SKY, "${d.reports} of ${d.needed}")
                    } else {
                        null
                    }
                PlaceSectionReading(value = d.summary, chip = chip)
            }
            PlaceSectionId.EXEMPTION_CHECK -> {
                val d = env.exemptionCheck ?: return PlaceSectionReading()
                when (d.filingStatus) {
                    ExemptionFilingStatus.ON_FILE ->
                        PlaceSectionReading(
                            value = "Exemption on file",
                            chip = PlaceChipModel(PlaceChipTone.SUCCESS, "On file", PantopusIcon.BadgeCheck),
                        )
                    ExemptionFilingStatus.NONE_ON_FILE ->
                        PlaceSectionReading(
                            value = "Nothing on file — worth checking",
                            chip = PlaceChipModel(PlaceChipTone.WARNING, "Not filed", PantopusIcon.AlertCircle),
                        )
                    ExemptionFilingStatus.UNKNOWN -> PlaceSectionReading(value = "Not reported by this county")
                    // No parcel line was read: point at the state's program instead.
                    ExemptionFilingStatus.NOT_CHECKED -> PlaceSectionReading(value = d.stateProgram.label)
                }
            }
            PlaceSectionId.CIVIC_DISTRICTS -> {
                val d = env.civicDistricts ?: return PlaceSectionReading()
                val n = d.districts.size
                PlaceSectionReading(
                    value = if (n > 0) "$n voting districts on record" else "Your federal, state, and city districts",
                )
            }
            PlaceSectionId.ADDRESS_CALENDAR -> {
                val d = env.addressCalendar ?: return PlaceSectionReading()
                val next = d.next
                when {
                    next != null ->
                        PlaceSectionReading(
                            value = "${next.title} · ${daysUntilLabel(next.daysUntil)}",
                            // Soon is worth noticing, not an alarm (as iPhone shows it).
                            statusDot = if (next.daysUntil <= 1) PantopusColors.warning else PantopusColors.home,
                        )
                    d.needsPickupDay -> PlaceSectionReading(value = "Set your pickup day")
                    else -> PlaceSectionReading(value = "Nothing in the next ${d.windowDays} days")
                }
            }
            PlaceSectionId.CIVIC_ELECTION -> {
                val d = env.civicElection ?: return PlaceSectionReading()
                // After Election Day there is nothing to count down to: the election's name, with where
                // the count stands when the server says ("Counting"). Before it: today, tomorrow, or the days left.
                val card = d.ballotCard
                if (card != null && card.phase == BallotPhase.AFTER) {
                    val stage = card.chip?.takeIf { it.isNotEmpty() }
                    PlaceSectionReading(
                        value = card.subtitle ?: d.name,
                        chip = stage?.let { PlaceChipModel(PlaceChipTone.SKY, it) },
                    )
                } else {
                    val whenText =
                        when {
                            d.daysUntil <= 0 -> "Today"
                            d.daysUntil == 1 -> "Tomorrow"
                            else -> "In ${d.daysUntil} days"
                        }
                    PlaceSectionReading(chip = PlaceChipModel(PlaceChipTone.SKY, whenText))
                }
            }
            PlaceSectionId.UNKNOWN -> PlaceSectionReading()
        }

    // ── envelope status → card state ───────────────────────────

    fun cardState(env: PlaceSectionEnvelope): PlaceSectionCardState =
        when (env.status) {
            PlaceSectionStatus.READY, PlaceSectionStatus.PARTIAL -> PlaceSectionCardState.LOADED
            PlaceSectionStatus.STALE -> PlaceSectionCardState.STALE
            PlaceSectionStatus.ERROR -> PlaceSectionCardState.ERROR
            PlaceSectionStatus.UNAVAILABLE -> PlaceSectionCardState.UNAVAILABLE
        }

    // ── lock reason / CTA, by band ─────────────────────────────

    fun lockCta(
        env: PlaceSectionEnvelope,
        verifiesFirst: Boolean = false,
    ): String =
        if (verifiesFirst) {
            "Verify address"
        } else {
            lockCtaByBand(env)
        }

    private fun lockCtaByBand(env: PlaceSectionEnvelope): String =
        when (env.band) {
            app.pantopus.android.data.api.models.place.PlaceBand.D -> "Verify address"
            app.pantopus.android.data.api.models.place.PlaceBand.B,
            app.pantopus.android.data.api.models.place.PlaceBand.C,
            -> "Claim home"
            app.pantopus.android.data.api.models.place.PlaceBand.A -> "Create account"
        }

    fun lockReason(env: PlaceSectionEnvelope): String {
        env.unavailableReason?.takeIf { it.isNotEmpty() }?.let { return it }
        return if (env.band == app.pantopus.android.data.api.models.place.PlaceBand.D) {
            "Verify your address to see this."
        } else {
            "Claim your place to see this."
        }
    }

    // ── the Band-D "Locked until you verify" group (T3 → T4) ───

    val verifyLockedItems: List<PlaceVerifyLockedItem> =
        listOfNotNull(
            PlaceVerifyLockedItem(PantopusIcon.MessageCircle, "Messages between homes", "Verify your address to message homes near you."),
            PlaceVerifyLockedItem(PantopusIcon.BadgeCheck, "Verified badge", "Verify your address to get your verified badge."),
            // Launch cut #10 (Mailbox): verifying doesn't open a mailbox while it is off.
            PlaceVerifyLockedItem(
                PantopusIcon.Mailbox,
                "Your mailbox",
                "Verify your address for your mailbox — packages, civic notices, and permits.",
            ).takeIf { LaunchFeatures.mailbox },
        )

    // ── Today's Pulse derivation (the hero) ────────────────────

    private fun findSection(
        intel: PlaceIntelligence,
        id: PlaceSectionId,
    ): PlaceSectionEnvelope? = intel.groups.flatMap { it.sections }.firstOrNull { it.sectionId == id }

    private val badAqi =
        setOf(
            AirQualityCategory.UNHEALTHY_SENSITIVE,
            AirQualityCategory.UNHEALTHY,
            AirQualityCategory.VERY_UNHEALTHY,
            AirQualityCategory.HAZARDOUS,
        )

    /** "Today" / "Tomorrow" / "In 5 days" — the calendar's relative label. */
    fun daysUntilLabel(days: Int): String =
        when {
            days <= 0 -> "Today"
            days == 1 -> "Tomorrow"
            else -> "In $days days"
        }

    fun derivePulse(intel: PlaceIntelligence): PlaceDerivedPulse {
        val aqi = findSection(intel, PlaceSectionId.AIR_QUALITY)
        val alerts = findSection(intel, PlaceSectionId.ALERTS)
        val bill = findSection(intel, PlaceSectionId.BILL_BENCHMARK)

        // 1) An active weather alert outranks everything.
        val active = if (alerts?.status == PlaceSectionStatus.READY) alerts.alerts?.active.orEmpty() else emptyList()
        active.firstOrNull()?.let { a ->
            return PlaceDerivedPulse(
                variant = PlaceHeroVariant.ALERT,
                title = a.headline.ifEmpty { a.event },
                chip = PlaceChipModel(PlaceChipTone.WARNING, a.event.ifEmpty { "Active alert" }, PantopusIcon.TriangleAlert),
                heroIcon = PantopusIcon.TriangleAlert,
                nudgeIcon = PantopusIcon.Clock,
                nudgeText = a.description.ifEmpty { null },
            )
        }

        // 2) Then unhealthy air.
        val aqiData = if (aqi?.status == PlaceSectionStatus.READY) aqi.airQuality else null
        if (aqiData != null && badAqi.contains(aqiData.category)) {
            return PlaceDerivedPulse(
                variant = PlaceHeroVariant.ALERT,
                title = "Air quality is ${aqiData.categoryLabel.lowercase()} right now (${aqiData.index}).",
                chip = PlaceChipModel(PlaceChipTone.WARNING, "Air quality", PantopusIcon.Wind),
                heroIcon = PantopusIcon.Wind,
                nudgeIcon = PantopusIcon.Clock,
                nudgeText = aqiData.healthMessage.ifEmpty { null },
            )
        }

        // 3) Nothing urgent — say only what was checked: weather alerts, and the air reading with its number. Moderate
        //    air (AQI 51–100) is moderate, never good. The same words as iPhone.
        val airSentence =
            aqiData?.takeIf { it.category == AirQualityCategory.GOOD || it.category == AirQualityCategory.MODERATE }
                ?.let { "Air quality is ${it.categoryLabel.lowercase()} (${it.index})." }
        val alertsKnownClear = alerts?.status == PlaceSectionStatus.READY && (alerts.alerts?.active?.isEmpty() ?: true)

        val billData = if (bill?.status == PlaceSectionStatus.READY) bill.billBenchmark else null
        val nudge =
            if (billData != null && billData.comparison == BenchmarkComparison.HIGHER) {
                "${billData.summary}. Worth a look."
            } else {
                null
            }

        // Alerts that weren't checked are never an all-clear: say what's unknown, in a neutral chip.
        if (!alertsKnownClear) {
            return PlaceDerivedPulse(
                variant = PlaceHeroVariant.ALL_CLEAR,
                title =
                    airSentence?.let { "$it Weather alerts aren't available right now." }
                        ?: "Air quality and weather alerts aren't available right now.",
                chip = PlaceChipModel(PlaceChipTone.NEUTRAL, "Alerts unavailable"),
                heroIcon = PantopusIcon.CloudOff,
                nudgeIcon = PantopusIcon.Lightbulb,
                nudgeText = nudge,
            )
        }

        // Only what was checked: the weather alerts for this address and, when known, its air.
        val title = listOfNotNull("No active weather alerts right now.", airSentence).joinToString(" ")

        return PlaceDerivedPulse(
            variant = PlaceHeroVariant.ALL_CLEAR,
            title = title,
            chip = PlaceChipModel(PlaceChipTone.NEUTRAL, "No active alerts", PantopusIcon.Check),
            heroIcon = PantopusIcon.ShieldCheck,
            nudgeIcon = PantopusIcon.Lightbulb,
            nudgeText = nudge,
        )
    }
}
