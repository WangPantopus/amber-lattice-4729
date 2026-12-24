//
//  PlaceIntelligenceDTOs.swift
//  Pantopus
//
//  The Place Intelligence section-envelope contract. Mirrors the web
//  source of truth `frontend/packages/types/src/placeIntelligence.ts`
//  and the backend serializer
//  `backend/serializers/placeIntelligenceSerializer.js` — keep the
//  three in lockstep.
//
//  Decoding stance: the section list is an OPEN set (new sections land
//  server-side first), so `PlaceSectionID` / `PlaceGroup` carry an
//  `.unknown` case instead of failing the whole dashboard, and a
//  malformed section payload degrades that one section to `data: nil`
//  rather than throwing away the response. Closed display enums
//  (condition codes, buckets, …) also decode unrecognized raw values
//  to `.unknown` so a server vocabulary addition can't break older
//  clients. Contract drift is caught by the fixture tests in
//  `PantopusTests/Features/Place/PlaceIntelligenceDecodingTests.swift`.
//
// swiftlint:disable file_length

import Foundation

// swiftlint:disable cyclomatic_complexity

// MARK: - Trust ladder / gating axes

/// Trust ladder T0–T4 (product design doc §3).
public enum PlaceTier: String, Decodable, Sendable, Hashable {
    case t0 = "T0"
    case t1 = "T1"
    case t2 = "T2"
    case t3 = "T3"
    case t4 = "T4"
}

/// Sensitivity band (§9.1): A public place · B public property record ·
/// C private inputs · D trust/identity tools.
public enum PlaceBand: String, Decodable, Sendable, Hashable {
    case a = "A"
    case b = "B"
    case c = "C"
    case d = "D"
}

/// Per-section access for the viewer's tier. Unrecognized values decode
/// to `.locked` — never show data the client doesn't understand the
/// gating of.
public enum PlaceSectionAccess: String, Sendable, Hashable {
    case available
    case preview
    case locked
}

extension PlaceSectionAccess: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlaceSectionAccess(rawValue: raw) ?? .locked
    }
}

/// Data freshness/availability. Unrecognized values decode to
/// `.unavailable` (the quiet degraded state, not the noisy error one).
public enum PlaceSectionStatus: String, Sendable, Hashable {
    case ready
    case partial
    case unavailable
    case stale
    case error
}

extension PlaceSectionStatus: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlaceSectionStatus(rawValue: raw) ?? .unavailable
    }
}

/// Source coverage for the address. Unrecognized values decode to `.partial`.
public enum PlaceCoverage: String, Sendable, Hashable {
    case full
    case partial
    case none
}

extension PlaceCoverage: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlaceCoverage(rawValue: raw) ?? .partial
    }
}

// MARK: - Groups (open set)

/// The eight curated presentation groups (§8.2), plus `.unknown` for
/// groups added server-side after this build shipped (the group block's
/// server-rendered `label` keeps those renderable).
public enum PlaceGroup: Sendable, Hashable {
    case today
    case yourHome
    case riskReadiness
    case healthEnvironment
    case yourBlock
    case moneySignals
    case civic
    case identity
    case unknown(String)

    public init(rawValue: String) {
        switch rawValue {
        case "today": self = .today
        case "your_home": self = .yourHome
        case "risk_readiness": self = .riskReadiness
        case "health_environment": self = .healthEnvironment
        case "your_block": self = .yourBlock
        case "money_signals": self = .moneySignals
        case "civic": self = .civic
        case "identity": self = .identity
        default: self = .unknown(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .today: "today"
        case .yourHome: "your_home"
        case .riskReadiness: "risk_readiness"
        case .healthEnvironment: "health_environment"
        case .yourBlock: "your_block"
        case .moneySignals: "money_signals"
        case .civic: "civic"
        case .identity: "identity"
        case let .unknown(raw): raw
        }
    }
}

extension PlaceGroup: Decodable {
    public init(from decoder: Decoder) throws {
        try self.init(rawValue: decoder.singleValueContainer().decode(String.self))
    }
}

// MARK: - Section ids (open set)

/// The 18 launch-set section ids, plus `.unknown` for sections added
/// server-side after this build shipped (rendered envelope-only).
public enum PlaceSectionID: Sendable, Hashable {
    case weather
    case airQuality
    case alerts
    case sunriseSunset
    case goodDayTo
    case addressCalendar
    case yourHome
    case homeSystems
    case flood
    case heatCold
    case seismic
    case wildfire
    case leadRadon
    case drinkingWater
    case environmentalHazards
    case blockDensity
    case censusContext
    case billBenchmark
    case incentives
    case rentBand
    case realRent
    case exemptionCheck
    case civicDistricts
    case civicElection
    case unknown(String)

    public init(rawValue: String) {
        switch rawValue {
        case "weather": self = .weather
        case "air_quality": self = .airQuality
        case "alerts": self = .alerts
        case "sunrise_sunset": self = .sunriseSunset
        case "good_day_to": self = .goodDayTo
        case "address_calendar": self = .addressCalendar
        case "your_home": self = .yourHome
        case "home_systems": self = .homeSystems
        case "flood": self = .flood
        case "heat_cold": self = .heatCold
        case "seismic": self = .seismic
        case "wildfire": self = .wildfire
        case "lead_radon": self = .leadRadon
        case "drinking_water": self = .drinkingWater
        case "environmental_hazards": self = .environmentalHazards
        case "block_density": self = .blockDensity
        case "census_context": self = .censusContext
        case "bill_benchmark": self = .billBenchmark
        case "incentives": self = .incentives
        case "rent_band": self = .rentBand
        case "real_rent": self = .realRent
        case "exemption_check": self = .exemptionCheck
        case "civic_districts": self = .civicDistricts
        case "civic_election": self = .civicElection
        default: self = .unknown(rawValue)
        }
    }

    public var rawValue: String {
        switch self {
        case .weather: "weather"
        case .airQuality: "air_quality"
        case .alerts: "alerts"
        case .sunriseSunset: "sunrise_sunset"
        case .goodDayTo: "good_day_to"
        case .addressCalendar: "address_calendar"
        case .yourHome: "your_home"
        case .homeSystems: "home_systems"
        case .flood: "flood"
        case .heatCold: "heat_cold"
        case .seismic: "seismic"
        case .wildfire: "wildfire"
        case .leadRadon: "lead_radon"
        case .drinkingWater: "drinking_water"
        case .environmentalHazards: "environmental_hazards"
        case .blockDensity: "block_density"
        case .censusContext: "census_context"
        case .billBenchmark: "bill_benchmark"
        case .incentives: "incentives"
        case .rentBand: "rent_band"
        case .realRent: "real_rent"
        case .exemptionCheck: "exemption_check"
        case .civicDistricts: "civic_districts"
        case .civicElection: "civic_election"
        case let .unknown(raw): raw
        }
    }
}

extension PlaceSectionID: Decodable {
    public init(from decoder: Decoder) throws {
        try self.init(rawValue: decoder.singleValueContainer().decode(String.self))
    }
}

// MARK: - Today section payloads

// `WeatherConditionCode` lives in `WeatherConditionCode.swift`, shared with
// the widget extension.

public struct PlaceWeatherHour: Decodable, Sendable, Hashable {
    /// ISO 8601 timestamp for the hour.
    public let time: String
    public let tempF: Double
    public let conditionCode: WeatherConditionCode
    /// 0–100.
    public let precipChance: Double
    /// Sustained wind for the hour, mph; nil when the forecast gave none (older servers send none).
    public let windMph: Double?

    private enum CodingKeys: String, CodingKey {
        case time
        case tempF = "temp_f"
        case conditionCode = "condition_code"
        case precipChance = "precip_chance"
        case windMph = "wind_mph"
    }
}

public struct PlaceWeatherDay: Decodable, Sendable, Hashable {
    /// ISO 8601 date.
    public let date: String
    public let conditionCode: WeatherConditionCode
    public let highF: Double
    public let lowF: Double
    /// 0–100.
    public let precipChance: Double

    private enum CodingKeys: String, CodingKey {
        case date
        case conditionCode = "condition_code"
        case highF = "high_f"
        case lowF = "low_f"
        case precipChance = "precip_chance"
    }
}

/// Launch layer #1 — Weather (NOAA / NWS).
public struct PlaceWeatherData: Decodable, Sendable, Hashable {
    public let currentTempF: Double
    public let conditionCode: WeatherConditionCode
    /// Human label, e.g. "Clear".
    public let conditionLabel: String
    public let feelsLikeF: Double?
    public let highF: Double?
    public let lowF: Double?
    /// Sustained wind now, mph; nil when unknown (older servers send none).
    public let windMph: Double?
    /// Where the wind blows from, a 16-point compass label ("SW"); nil when unknown.
    public let windDirection: String?
    /// Hourly strip; may be empty on the dashboard summary.
    public let hourly: [PlaceWeatherHour]
    /// 5-day forecast; may be empty on the dashboard summary.
    public let daily: [PlaceWeatherDay]

    private enum CodingKeys: String, CodingKey {
        case hourly, daily
        case currentTempF = "current_temp_f"
        case conditionCode = "condition_code"
        case conditionLabel = "condition_label"
        case feelsLikeF = "feels_like_f"
        case highF = "high_f"
        case lowF = "low_f"
        case windMph = "wind_mph"
        case windDirection = "wind_direction"
    }
}

public enum AirQualityCategory: String, Sendable, Hashable {
    case good
    case moderate
    case unhealthySensitive = "unhealthy_sensitive"
    case unhealthy
    case veryUnhealthy = "very_unhealthy"
    case hazardous
    case unknown
}

extension AirQualityCategory: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = AirQualityCategory(rawValue: raw) ?? .unknown
    }
}

/// Launch layer #2 — Air quality (AirNow / EPA).
public struct PlaceAirQualityData: Decodable, Sendable, Hashable {
    /// US Air Quality Index, e.g. 38.
    public let index: Int
    public let category: AirQualityCategory
    /// Human label, e.g. "Good".
    public let categoryLabel: String
    /// e.g. "pm25" | "ozone"; nil when unknown.
    public let dominantPollutant: String?
    /// Plain "what it means" copy.
    public let healthMessage: String

    private enum CodingKeys: String, CodingKey {
        case index, category
        case categoryLabel = "category_label"
        case dominantPollutant = "dominant_pollutant"
        case healthMessage = "health_message"
    }
}

public enum WeatherAlertSeverity: String, Sendable, Hashable {
    case advisory
    case watch
    case warning
    case unknown
}

extension WeatherAlertSeverity: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = WeatherAlertSeverity(rawValue: raw) ?? .unknown
    }
}

public struct PlaceWeatherAlert: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    /// e.g. "Wind Advisory".
    public let event: String
    public let severity: WeatherAlertSeverity
    /// Short timing line, e.g. "In effect until 6:00 PM today".
    public let headline: String
    /// Body copy / instruction.
    public let description: String
    /// ISO 8601: when the hazard begins.
    public let onset: String?
    /// ISO 8601: when the hazard ends.
    public let ends: String?
    /// When the bulletin was issued, took effect and expires (ISO 8601). Nil from older servers.
    public var sent: String?
    public var effective: String?
    public var expires: String?
    /// The issuing office ("NWS Portland OR"). Nil from older servers.
    public var senderName: String?
    /// The affected areas as the provider writes them. Nil from older servers.
    public var area: String?
    /// The provider's full text, not shortened. Nil from older servers.
    public var originalDescription: String?
    public var originalInstruction: String?
    /// The provider's page for the alert, when there is one.
    public var detailsUrl: String?

    private enum CodingKeys: String, CodingKey {
        case id, event, severity, headline, description, onset, ends, sent, effective, expires, area
        case senderName = "sender_name"
        case originalDescription = "original_description"
        case originalInstruction = "original_instruction"
        case detailsUrl = "details_url"
    }
}

/// NWS active alerts — an empty `active` list renders "No active alerts".
public struct PlaceAlertsData: Decodable, Sendable, Hashable {
    public let active: [PlaceWeatherAlert]
}

/// Sunrise / sunset — rides the NOAA / Open-Meteo feed.
public struct PlaceSunriseSunsetData: Decodable, Sendable, Hashable {
    /// The place's wall clock, no zone ("2026-11-01T06:50").
    public let sunrise: String
    /// The place's wall clock, no zone.
    public let sunset: String
    public let daylightMinutes: Int
    /// The place's date the times belong to ("2026-11-01"). Nil from older servers.
    public var date: String?
    /// The same moments as instants ("2026-11-01T14:50:00Z"). Nil from older servers.
    public var sunriseUtc: String?
    public var sunsetUtc: String?
    /// The place's IANA zone. Nil from older servers.
    public var timeZone: String?

    /// The instant when the server sends one (it reads right on the place's
    /// clock wherever the phone is), else the wall-clock string as written.
    public var sunriseClock: String {
        sunriseUtc ?? sunrise
    }

    public var sunsetClock: String {
        sunsetUtc ?? sunset
    }

    private enum CodingKeys: String, CodingKey {
        case sunrise, sunset, date
        case daylightMinutes = "daylight_minutes"
        case sunriseUtc = "sunrise_utc"
        case sunsetUtc = "sunset_utc"
        case timeZone = "time_zone"
    }
}

// MARK: - Risk & readiness payloads

public enum FloodRiskLevel: String, Sendable, Hashable {
    case minimal
    case moderate
    case high
    case unknown
}

extension FloodRiskLevel: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = FloodRiskLevel(rawValue: raw) ?? .unknown
    }
}

/// Launch layer #3 — Flood (FEMA National Flood Hazard Layer).
/// Wave 2 — what flood policies in this census tract actually cost:
/// count + quartiles of real NFIP premiums over the last
/// `windowMonths`. A benchmark, never a quote. Absent while the
/// tract's benchmark is warming or suppressed below the 10-policy
/// floor — the card degrades to zone-only.
public struct PlaceFloodNfipData: Decodable, Sendable, Hashable {
    public let policyCount: Int
    public let premiumP25: Double
    public let premiumMedian: Double
    public let premiumP75: Double
    /// Median Risk Rating 2.0 full-risk premium, where reported.
    public let fullRiskMedian: Double?
    public let windowMonths: Int
    /// "partial" when the tract's policy list was row-capped at fetch.
    public let coverage: String
    public let asOf: String?

    private enum CodingKeys: String, CodingKey {
        case policyCount = "policy_count"
        case premiumP25 = "premium_p25"
        case premiumMedian = "premium_median"
        case premiumP75 = "premium_p75"
        case fullRiskMedian = "full_risk_median"
        case windowMonths = "window_months"
        case coverage
        case asOf = "as_of"
    }
}

public struct PlaceFloodData: Decodable, Sendable, Hashable {
    /// FEMA zone code, e.g. "X".
    public let zone: String
    /// Human label, e.g. "Zone X".
    public let zoneLabel: String
    public let riskLevel: FloodRiskLevel
    /// Special Flood Hazard Area.
    public let inSfha: Bool
    /// Federally-required flood insurance.
    public let insuranceRequired: Bool
    /// Plain "what this means" copy.
    public let plainMeaning: String
    /// Wave 2 — the tract's NFIP premium benchmark, when warmed.
    public let nfip: PlaceFloodNfipData?
    /// The county-wide benchmark, sent only when the tract has too few
    /// policies (never alongside `nfip`).
    public let nfipArea: PlaceFloodNfipData?

    private enum CodingKeys: String, CodingKey {
        case zone
        case zoneLabel = "zone_label"
        case riskLevel = "risk_level"
        case inSfha = "in_sfha"
        case insuranceRequired = "insurance_required"
        case plainMeaning = "plain_meaning"
        case nfip
        case nfipArea = "nfip_area"
    }
}

/// ASCE 7 seismic design categories (A lowest demand → E highest).
public enum SeismicDesignCategory: String, Sendable, Hashable {
    case a = "A"
    case b = "B"
    case c = "C"
    case d = "D"
    case e = "E"
    case unknown
}

extension SeismicDesignCategory: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = SeismicDesignCategory(rawValue: raw) ?? .unknown
    }
}

/// Phase-4 layer — Earthquake (USGS seismic design values, ASCE 7-22).
/// Engineering demand at this point, not a prediction. Informational.
public struct PlaceSeismicData: Decodable, Sendable, Hashable {
    public let designCategory: SeismicDesignCategory
    /// Design spectral acceleration, short period (g).
    public let sds: Double?
    public let summary: String
    public let disclaimer: String

    private enum CodingKeys: String, CodingKey {
        case sds, summary, disclaimer
        case designCategory = "design_category"
    }
}

/// Phase-4 layer — Wildfire (USFS Wildfire Hazard Potential, 2023).
/// `hazardClass` is 1 (very low) → 5 (very high); nil for non-burnable /
/// water pixels — `burnable: false` carries that meaning.
public struct PlaceWildfireData: Decodable, Sendable, Hashable {
    public let hazardClass: Int?
    public let hazardLabel: String
    public let burnable: Bool
    public let summary: String
    public let disclaimer: String

    private enum CodingKeys: String, CodingKey {
        case burnable, summary, disclaimer
        case hazardClass = "hazard_class"
        case hazardLabel = "hazard_label"
    }
}

// MARK: - Health & environment payloads

public enum LeadPaintRisk: String, Sendable, Hashable {
    case unlikely
    case possible
    case likely
    case unknown
}

extension LeadPaintRisk: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = LeadPaintRisk(rawValue: raw) ?? .unknown
    }
}

/// Launch layer #6 — Lead / radon screening. "Screening, not a diagnosis."
public struct PlaceLeadRadonData: Decodable, Sendable, Hashable {
    public let yearBuilt: Int?
    public let leadPaintRisk: LeadPaintRisk
    /// EPA radon zone (1 = highest potential), 1–3.
    public let radonZone: Int?
    public var countyName: String?
    public let summary: String
    public let disclaimer: String

    private enum CodingKeys: String, CodingKey {
        case summary, disclaimer
        case yearBuilt = "year_built"
        case leadPaintRisk = "lead_paint_risk"
        case radonZone = "radon_zone"
        case countyName = "county_name"
    }
}

/// Launch layer #7 — Drinking-water system (EPA SDWIS; coverage ~80%).
public struct PlaceDrinkingWaterData: Decodable, Sendable, Hashable {
    /// e.g. "Portland Water Bureau".
    public let utilityName: String
    /// Public Water System id.
    public let pwsId: String?
    public let recentHealthViolations: Bool
    public let violationCount: Int
    public let summary: String

    private enum CodingKeys: String, CodingKey {
        case summary
        case utilityName = "utility_name"
        case pwsId = "pws_id"
        case recentHealthViolations = "recent_health_violations"
        case violationCount = "violation_count"
    }
}

public struct PlaceEpaFacility: Decodable, Sendable, Hashable {
    public let name: String
    /// Regulating program, e.g. "Clean Water Act".
    public let program: String
    /// Null when ECHO sends no coordinates for the site (its default columns
    /// carry none). A required distance failed the whole section and left
    /// the Environment card with only its title.
    public let distanceMi: Double?

    private enum CodingKeys: String, CodingKey {
        case name, program
        case distanceMi = "distance_mi"
    }
}

/// Launch layer #5 — EPA environmental context (ECHO).
/// "Regulated activity nearby, not unsafe exposure." No toxic score.
public struct PlaceEnvironmentalHazardsData: Decodable, Sendable, Hashable {
    public let facilitiesWithinMile: Int
    public let radiusMi: Double
    /// Facility list; may be empty on the dashboard summary.
    public let facilities: [PlaceEpaFacility]
    public let summary: String
    public let disclaimer: String

    private enum CodingKeys: String, CodingKey {
        case facilities, summary, disclaimer
        case facilitiesWithinMile = "facilities_within_mile"
        case radiusMi = "radius_mi"
    }
}

// MARK: - Your block payloads

/// k-anonymity bucket ONLY — never a count (floored server-side, §4.1).
/// The server-rendered `label` keeps `.unknown` renderable.
public enum PlaceDensityBucket: String, Sendable, Hashable {
    case none
    case forming
    case few
    case growing
    case unknown
}

extension PlaceDensityBucket: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlaceDensityBucket(rawValue: raw) ?? .unknown
    }
}

/// Launch layer #11 — Block density. Bucket + label only; intentionally
/// carries NO neighbor count.
public struct PlaceBlockDensityData: Decodable, Sendable, Hashable {
    public let bucket: PlaceDensityBucket
    /// Server-rendered bucket label.
    public let label: String
}

/// Launch layer #4 — Census tract context (ACS; area-level, not your home).
public struct PlaceCensusContextData: Decodable, Sendable, Hashable {
    public let medianYearBuilt: Int?
    public let medianHomeValue: Double?
    public let tractName: String?
    public let summary: String

    private enum CodingKeys: String, CodingKey {
        case summary
        case medianYearBuilt = "median_year_built"
        case medianHomeValue = "median_home_value"
        case tractName = "tract_name"
    }
}

// MARK: - Money signals payloads

/// Bill types worth comparing against neighbors — the area-service bills.
/// Rent and mortgage are deliberately excluded: they are home-specific, and
/// rent has its own section from HUD Fair Market Rents.
public enum BillUtilityKind: String, Sendable, Hashable {
    case electric
    case gas
    case water
    case sewer
    case trash
    case internet
    case cable
    case unknown
}

extension BillUtilityKind: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = BillUtilityKind(rawValue: raw) ?? .unknown
    }
}

public enum BenchmarkComparison: String, Sendable, Hashable {
    case lower
    case typical
    case higher
    case unknown
}

extension BenchmarkComparison: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = BenchmarkComparison(rawValue: raw) ?? .unknown
    }
}

/// Launch layer #12 — Bill benchmark (peer-relative; informational).
public struct PlaceBillBenchmarkData: Decodable, Sendable, Hashable {
    public let utility: BillUtilityKind
    /// Resident's own amount (Band C); nil until they provide it.
    public let yourAmount: Double?
    /// Typical-for-area band.
    public let bandLow: Double
    public let bandHigh: Double
    public let comparison: BenchmarkComparison
    /// Signed percent vs neighbors: +12 = 12% above, -10 = 10% below.
    public let comparisonPct: Double
    /// e.g. "12-month average".
    public let period: String
    public let summary: String

    private enum CodingKeys: String, CodingKey {
        case utility, comparison, period, summary
        case yourAmount = "your_amount"
        case bandLow = "band_low"
        case bandHigh = "band_high"
        case comparisonPct = "comparison_pct"
    }
}

public enum IncentiveLevel: String, Sendable, Hashable {
    case federal
    case state
    case utility
    case local
    case unknown
}

extension IncentiveLevel: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = IncentiveLevel(rawValue: raw) ?? .unknown
    }
}

public enum IncentiveType: String, Sendable, Hashable {
    case taxCredit = "tax_credit"
    case rebate
    case discount
    case loan
    case unknown
}

extension IncentiveType: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = IncentiveType(rawValue: raw) ?? .unknown
    }
}

public struct PlaceIncentive: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let level: IncentiveLevel
    public let incentiveType: IncentiveType
    public let summary: String

    private enum CodingKeys: String, CodingKey {
        case id, name, level, summary
        case incentiveType = "incentive_type"
    }
}

/// Launch layer #10 — Incentives (DSIRE; "you may be eligible — verify").
public struct PlaceIncentivesData: Decodable, Sendable, Hashable {
    public let programs: [PlaceIncentive]
    public let summary: String
}

/// Launch layer #9 — Rent band (HUD Fair Market Rents; informational).
public struct PlaceRentBandData: Decodable, Sendable, Hashable {
    public let bedrooms: Int
    /// Market band low/high.
    public let bandLow: Double
    public let bandHigh: Double
    /// Full track min/max for the comparison bar.
    public let marketLow: Double
    public let marketHigh: Double
    /// e.g. "FY 2026".
    public let period: String
    public let summary: String

    private enum CodingKeys: String, CodingKey {
        case bedrooms, period, summary
        case bandLow = "band_low"
        case bandHigh = "band_high"
        case marketLow = "market_low"
        case marketHigh = "market_high"
    }
}

// MARK: - Real Rent benchmark (Wave 3, band D)

/// The block's own state. `building` is a first-class PRODUCT state, not
/// an empty one: a true statement of the block's progress toward its own
/// benchmark. A state this build has never heard of falls back to
/// `.unknown`, which the UI renders as progress — never as a benchmark,
/// so an unrecognized state can never imply amounts.
public enum PlaceRealRentState: String, Decodable, Sendable, Hashable {
    case building
    case ready
    case unknown

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlaceRealRentState(rawValue: raw) ?? .unknown
    }
}

/// Which reports the benchmark pooled. Degradation is explicit by
/// contract — a studio is never quietly priced against a four-bedroom —
/// so an unrecognized scope must NOT be presented as a bedroom match.
public enum PlaceRealRentScope: String, Decodable, Sendable, Hashable {
    case bedrooms
    case allSizes = "all_sizes"
    case unknown

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlaceRealRentScope(rawValue: raw) ?? .unknown
    }
}

/// The viewer's position in the band — a band position ONLY. Never a
/// rank, never a headcount of who pays more (that would be a count of
/// identifiable households).
public enum PlaceRealRentStanding: String, Decodable, Sendable, Hashable {
    case belowBand = "below_band"
    case inBand = "in_band"
    case aboveBand = "above_band"
    case unknown

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlaceRealRentStanding(rawValue: raw) ?? .unknown
    }
}

/// What VERIFIED NEIGHBORS ON THIS BLOCK actually pay.
///
/// Not to be conflated with `rent_band`, which is HUD's Fair Market
/// Rent — a 40th-percentile estimate for an entire COUNTY. This is real
/// monthly rents from residents who proved they live here, behind the
/// same k>=10 floor every block aggregate uses: quartiles and a sample
/// size, never a row and never a per-home figure.
public struct PlaceRealRentData: Decodable, Sendable, Hashable {
    public let state: PlaceRealRentState
    /// Reports in the cell (`building`) or the pooled sample (`ready`).
    public let reports: Int
    /// The k-anonymity floor — 10.
    public let needed: Int
    /// Nil while building.
    public let scope: PlaceRealRentScope?
    /// Only set when `scope == .bedrooms`.
    public let bedrooms: Int?
    public let sampleSize: Int?
    /// Whole dollars per month.
    public let rentP25: Double?
    public let rentMedian: Double?
    public let rentP75: Double?
    /// The viewer's own contribution, whole dollars — nil until they report.
    public let yourRent: Double?
    public let standing: PlaceRealRentStanding?
    /// Server-composed sentence — always present, in every state.
    public let summary: String

    private enum CodingKeys: String, CodingKey {
        case state, reports, needed, scope, bedrooms, standing, summary
        case sampleSize = "sample_size"
        case rentP25 = "rent_p25"
        case rentMedian = "rent_median"
        case rentP75 = "rent_p75"
        case yourRent = "your_rent"
    }
}

// MARK: - Exemption check (Wave 2)

/// The honesty ladder: `unknown` (county feed carries no exemption
/// structure) is NEVER presented as "none on file", and `notChecked`
/// (no parcel line was read; the section is partial) says nothing about
/// the parcel — only the state's program. Falls back to `.unknown` so a
/// server-side vocabulary addition cannot break an older build.
public enum ExemptionFilingStatus: String, Decodable, Sendable, Hashable {
    case onFile = "on_file"
    case noneOnFile = "none_on_file"
    case unknown
    case notChecked = "not_checked"

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = ExemptionFilingStatus(rawValue: raw) ?? .unknown
    }
}

/// The Over-Assessment Radar stance (±5% bands). Same fallback rule.
public enum AssessmentStance: String, Decodable, Sendable, Hashable {
    case above
    case near
    case below
    case unknown

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = AssessmentStance(rawValue: raw) ?? .unknown
    }
}

/// County assessed total vs the county's own market total — null on
/// the wire when either total is missing (half a comparison is no
/// comparison). Informational, never advice.
public struct PlaceAssessmentSignal: Decodable, Sendable, Hashable {
    public let assessedValue: Double
    public let marketValue: Double
    public let ratioPct: Double
    public let stance: AssessmentStance

    private enum CodingKeys: String, CodingKey {
        case assessedValue = "assessed_value"
        case marketValue = "market_value"
        case ratioPct = "ratio_pct"
        case stance
    }
}

public struct PlaceExemptionStateProgram: Decodable, Sendable, Hashable {
    public let state: String?
    public let label: String
    /// "application" | "automatic" | "varies" | "none_general".
    public let filing: String
    public let note: String
    /// False → the conservative check-your-county default.
    public let curated: Bool
    /// The state's own page behind `note`; nil for the default.
    public let sourceName: String?
    public let sourceURL: String?

    private enum CodingKeys: String, CodingKey {
        case state
        case label
        case filing
        case note
        case curated
        case sourceName = "source_name"
        case sourceURL = "source_url"
    }
}

public struct PlaceExemptionCheckData: Decodable, Sendable, Hashable {
    public let filingStatus: ExemptionFilingStatus
    /// Labels as the assessor feed reports them, e.g. "Homestead".
    public let exemptions: [String]
    /// Nil when not checked.
    public let homesteadOnFile: Bool?
    public let assessmentSignal: PlaceAssessmentSignal?
    public let stateProgram: PlaceExemptionStateProgram

    private enum CodingKeys: String, CodingKey {
        case filingStatus = "filing_status"
        case exemptions
        case homesteadOnFile = "homestead_on_file"
        case assessmentSignal = "assessment_signal"
        case stateProgram = "state_program"
    }
}

// MARK: - Civic payloads

public enum CivicLevel: String, Sendable, Hashable {
    case federal
    case state
    case county
    case city
    case school
    case unknown
}

extension CivicLevel: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = CivicLevel(rawValue: raw) ?? .unknown
    }
}

public struct PlaceCivicDistrict: Decodable, Sendable, Hashable {
    public let level: CivicLevel
    /// e.g. "U.S. House".
    public let officeLabel: String
    /// e.g. "Oregon's 3rd District".
    public let name: String

    private enum CodingKeys: String, CodingKey {
        case level, name
        case officeLabel = "office_label"
    }
}

public struct PlaceCivicRepresentative: Decodable, Sendable, Hashable {
    public let name: String
    public let office: String
    public let level: CivicLevel
    public let party: String?
    public let phone: String?
    public let email: String?
    public let website: String?
}

/// Launch layer #8 (evergreen half) — Civic districts. Districts are
/// always present; representatives may be empty until their companion
/// source ships.
public struct PlaceCivicDistrictsData: Decodable, Sendable, Hashable {
    public let districts: [PlaceCivicDistrict]
    public let representatives: [PlaceCivicRepresentative]
    /// Ballot P0 (`ballot_p0`): the governments view's data, all year; nil
    /// when not sent.
    public let governments: BallotGovernments?
    /// Ballot P0: who runs the state's elections, all year; nil when not sent.
    public let electionOffice: BallotElectionOffice?
    /// The county's, town's and city's official websites; empty when not sent.
    public let localGovernments: [PlaceLocalGovernment]

    private enum CodingKeys: String, CodingKey {
        case districts, representatives, governments
        case electionOffice = "election_office"
        case localGovernments = "local_governments"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        districts = try c.decode([PlaceCivicDistrict].self, forKey: .districts)
        representatives = try c.decode([PlaceCivicRepresentative].self, forKey: .representatives)
        // A malformed Ballot field never blanks the districts.
        governments = try? c.decodeIfPresent(BallotGovernments.self, forKey: .governments)
        electionOffice = try? c.decodeIfPresent(BallotElectionOffice.self, forKey: .electionOffice)
        localGovernments = (try? c.decodeIfPresent([PlaceLocalGovernment].self, forKey: .localGovernments)) ?? []
    }
}

/// A local government's official website (Census Government Units listing, Wikidata).
public struct PlaceLocalGovernment: Decodable, Sendable, Hashable {
    public let level: String
    public let name: String
    public let url: String
    /// The site's host, shown under the name: "traviscountytx.gov".
    public let host: String
}

public enum BallotRaceType: String, Sendable, Hashable {
    case office
    case measure
    case unknown
}

extension BallotRaceType: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = BallotRaceType(rawValue: raw) ?? .unknown
    }
}

public struct PlaceBallotRace: Decodable, Sendable, Hashable {
    public let type: BallotRaceType
    public let title: String
    /// Offices: candidate names (order randomized, as on the ballot).
    public let candidates: [String]
    /// Measures: plain-language summary.
    public let summary: String?
}

public struct PlacePollingPlace: Decodable, Sendable, Hashable {
    /// e.g. "Vote by mail · Oregon".
    public let name: String
    public let detail: String
    public let voteByMail: Bool

    private enum CodingKeys: String, CodingKey {
        case name, detail
        case voteByMail = "vote_by_mail"
    }
}

/// Launch layer #8 (seasonal half) — Civic election. Off-season this
/// section is `unavailable` while districts stay ready.
public struct PlaceCivicElectionData: Decodable, Sendable, Hashable {
    public let name: String
    /// ISO 8601.
    public let date: String
    public let daysUntil: Int
    public let pollingPlace: PlacePollingPlace?
    /// Ballot races; may be empty (summary only) on the dashboard.
    public let ballot: [PlaceBallotRace]
    /// Ballot P0 card fields (`ballot_p0` flag); nil when not sent.
    public let ballotCard: BallotSummary?

    private enum CodingKeys: String, CodingKey {
        case name, date, ballot
        case daysUntil = "days_until"
        case pollingPlace = "polling_place"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        date = try c.decode(String.self, forKey: .date)
        daysUntil = try c.decode(Int.self, forKey: .daysUntil)
        pollingPlace = try c.decodeIfPresent(PlacePollingPlace.self, forKey: .pollingPlace)
        ballot = try c.decode([PlaceBallotRace].self, forKey: .ballot)
        ballotCard = BallotSummary.decodeIfPresent(from: decoder, fallbackTitle: "Your ballot")
    }
}

// MARK: - Band-B payload (Your Home)

/// Your Home — property facts + value estimate + assessment (Band B,
/// ATTOM-paid record). Gated to T3+ and only populated when the ATTOM
/// key is configured; otherwise the section renders `unavailable`.
public struct PlaceYourHomeData: Decodable, Sendable, Hashable {
    public let yearBuilt: Int?
    public let sqft: Int?
    public let bedrooms: Int?
    public let bathrooms: Double?
    public let lotSqft: Int?
    public let homeType: String?
    public let estimatedValue: Double?
    public let valueLow: Double?
    public let valueHigh: Double?
    public let assessedValue: Double?
    /// The home's outline for the Today sky. Absent from older servers.
    public let house: PlaceHouseShape?
    /// Where the value came from, when the record names its source; the
    /// confirmed owner's, like the value.
    public let valueSource: String?
    /// The value block in the server's words, the confirmed owner's. It comes first.
    public let valueCard: HomeValueCardDTO?
    /// No record of this home: labeled estimates, in their own slot and never in the fields above.
    public let estimate: PlaceHomeEstimate?

    private enum CodingKeys: String, CodingKey {
        case sqft, bedrooms, bathrooms, house, estimate
        case valueSource = "value_source"
        case valueCard = "value_card"
        case yearBuilt = "year_built"
        case lotSqft = "lot_sqft"
        case homeType = "home_type"
        case estimatedValue = "estimated_value"
        case valueLow = "value_low"
        case valueHigh = "value_high"
        case assessedValue = "assessed_value"
    }
}

/// "Estimate for similar homes nearby": the server words and rounds every row.
public struct PlaceHomeEstimate: Decodable, Sendable, Hashable {
    public struct Row: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let label: String
        public let value: String
    }

    public let title: String
    public let rows: [Row]
    public let note: String?
    public let footer: String?
}

/// The home's outline for the Today sky: the county record (ATTOM) with the
/// kind of home the household chose over it. A nil field means the record
/// doesn't say, and the sky draws its default (`SkyHome`). Each field
/// decodes on its own, so an unexpected value never fails the section.
public struct PlaceHouseShape: Decodable, Sendable, Hashable {
    /// "house", "townhouse", "apartment" or "mobile".
    public let kind: String?
    /// 1, 1.5, 2 or 3.
    public let stories: Double?
    /// The ground floor: "small", "medium" or "large".
    public let footprint: String?
    /// "gable", "hip" or "flat".
    public let roof: String?
    /// "attached", "detached", "carport" or "none".
    public let garage: String?
    /// 1–3 with a garage or carport.
    public let garageSpaces: Int?
    public let fireplace: Bool?
    public let pool: Bool?

    private enum CodingKeys: String, CodingKey {
        case kind, stories, footprint, roof, garage, fireplace, pool
        case garageSpaces = "garage_spaces"
    }

    public init(
        kind: String? = nil,
        stories: Double? = nil,
        footprint: String? = nil,
        roof: String? = nil,
        garage: String? = nil,
        garageSpaces: Int? = nil,
        fireplace: Bool? = nil,
        pool: Bool? = nil
    ) {
        self.kind = kind
        self.stories = stories
        self.footprint = footprint
        self.roof = roof
        self.garage = garage
        self.garageSpaces = garageSpaces
        self.fireplace = fireplace
        self.pool = pool
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try? c.decodeIfPresent(String.self, forKey: .kind)
        stories = try? c.decodeIfPresent(Double.self, forKey: .stories)
        footprint = try? c.decodeIfPresent(String.self, forKey: .footprint)
        roof = try? c.decodeIfPresent(String.self, forKey: .roof)
        garage = try? c.decodeIfPresent(String.self, forKey: .garage)
        garageSpaces = try? c.decodeIfPresent(Int.self, forKey: .garageSpaces)
        fireplace = try? c.decodeIfPresent(Bool.self, forKey: .fireplace)
        pool = try? c.decodeIfPresent(Bool.self, forKey: .pool)
    }
}

// MARK: - Good day to…

/// A verdict on one everyday question. `.unknown` keeps a server-side
/// vocabulary addition from breaking an older build.
public enum GoodDayVerdict: String, Decodable, Sendable, Hashable {
    case yes
    case caution
    case no
    case unknown

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = GoodDayVerdict(rawValue: raw) ?? .unknown
    }
}

public struct PlaceGoodDayTile: Decodable, Sendable, Hashable {
    /// Stable id, e.g. "open_windows".
    public let id: String
    public let label: String
    /// Display glyph (emoji) — the server picks it so all clients agree.
    public let glyph: String
    public let verdict: GoodDayVerdict
    /// The short answer, e.g. "Yes — until 3pm".
    public let answer: String
    /// The reasoning WITH the actual numbers. An opinionated tile that
    /// won't show its inputs is not trustworthy, so this always renders.
    public let because: String
}

/// "Good day to…" — verdicts, not readings. Computed from the weather/AQI
/// payload already fetched for the Today layers crossed with the home's
/// own facts, so it costs no additional provider call.
public struct PlaceGoodDayData: Decodable, Sendable, Hashable {
    public let tiles: [PlaceGoodDayTile]
}

// MARK: - Address calendar (Wedge Phase 2, D6)

/// One dated event at THIS address: garbage day, a tax date, a council
/// meeting, a hearing. `scope` says which rule produced it (a home rule
/// beats a city default); `confidence == "unverified"` means a hand-seeded
/// default the card should hedge.
public struct PlaceCalendarEvent: Decodable, Sendable, Hashable, Identifiable {
    public let ruleId: String
    public let kind: String
    public let title: String
    public let detail: String?
    /// Calendar date, YYYY-MM-DD, in the home's local time.
    public let date: String
    public let daysUntil: Int
    public let allDay: Bool
    public let leadDays: Int
    public let scope: String
    public let source: String?
    public let sourceUrl: String?
    public let confidence: String
    public var movedFrom: String?
    public var holiday: String?
    public var shiftDays: Int?
    /// "household" for the household's own schedule, "address" for a general
    /// date at the address. Nil from older servers (then `scope` says it).
    public var audience: String?

    /// The household's own date rather than a general one for the address.
    public var isHousehold: Bool {
        audience.map { $0 == "household" } ?? (scope == "home")
    }

    public var holidayMoveLine: String? {
        guard movedFrom != nil, let holiday, !holiday.isEmpty, let shiftDays, shiftDays > 0 else { return nil }
        return shiftDays == 1 ? "Moved a day for \(holiday)." : "Moved for \(holiday)."
    }

    public var id: String {
        "\(ruleId):\(date)"
    }

    private enum CodingKeys: String, CodingKey {
        case kind, title, detail, date, scope, source, confidence
        case ruleId = "rule_id"
        case daysUntil = "days_until"
        case allDay = "all_day"
        case leadDays = "lead_days"
        case sourceUrl = "source_url"
        case movedFrom = "moved_from"
        case holiday, audience
        case shiftDays = "shift_days"
    }
}

/// What recurs at this address over the next two weeks.
/// `needsPickupDay` is true while garbage / recycling still come from a
/// city default rather than the household's own pickup day.
public struct PlaceAddressCalendarData: Decodable, Sendable, Hashable {
    public let upcoming: [PlaceCalendarEvent]
    public let next: PlaceCalendarEvent?
    public let needsPickupDay: Bool
    public let windowDays: Int
    public let ruleCount: Int
    public let today: String
    public var pickupSchedule: HouseholdPickupSchedule?
    /// The household schedule shown here. A save sends it back as
    /// `expected_version`, so a change saved meanwhile on another device is
    /// not undone. Omitted by older servers.
    public var pickupVersion: String?
    /// Where property-tax dates are set when the home has no tax rule and
    /// its state sets none. Omitted by older servers.
    public var taxNote: String?

    public var pickupSetupMessage: String? {
        let kinds = ["garbage", "recycling", "yard_waste", "bulk_pickup"]
        let hasPickup = upcoming.contains { kinds.contains($0.kind) }
        return needsPickupDay && !hasPickup
            ? "Set your pickup day and your pickups start here." : nil
    }

    private enum CodingKeys: String, CodingKey {
        case upcoming, next, today
        case needsPickupDay = "needs_pickup_day"
        case windowDays = "window_days"
        case ruleCount = "rule_count"
        case pickupSchedule = "pickup_schedule"
        case pickupVersion = "pickup_version"
        case taxNote = "tax_note"
    }
}

public struct HouseholdPickupSchedule: Decodable, Sendable, Hashable {
    public let weekday: String?
    public let recyclingFrequency: String
    public let recyclingNextDate: String?

    public var collections: [PickupCollection]?

    private enum CodingKeys: String, CodingKey {
        case weekday, collections
        case recyclingFrequency = "recycling_frequency"
        case recyclingNextDate = "recycling_next_date"
    }
}

public struct PickupCollection: Codable, Sendable, Hashable, Identifiable {
    public var kind: String
    public var frequency: String = "weekly"
    public var interval: Int = 1
    public var weekdays: [String] = []
    public var anchorDate: String = ""
    public var monthlyMode: String = "day_of_month"
    public var untilDate: String?
    public var id: String {
        kind
    }

    private enum CodingKeys: String, CodingKey {
        case kind, frequency, interval, weekdays
        case anchorDate = "anchor_date"
        case monthlyMode = "monthly_mode"
        case untilDate = "until_date"
    }
}

// MARK: - Heat & cold

/// NWS HeatRisk index: 0 little-to-none → 4 extreme.
public struct PlaceHeatRiskDay: Decodable, Sendable, Hashable {
    public let date: String
    /// 1-based day index in the NWS 7-day series.
    public let day: Int
    public let level: Int
    public let label: String
    /// The published meaning of this level.
    public let meaning: String
}

public struct PlaceFreezeWindow: Decodable, Sendable, Hashable {
    public let starts: String
    public let ends: String
    /// Contiguous hours at or below freezing.
    public let hours: Int
    public let minTempF: Int

    enum CodingKeys: String, CodingKey {
        case starts, ends, hours
        case minTempF = "min_temp_f"
    }
}

/// Heat & cold — the seasonal spine, nationally.
///
/// `heatCovered` is false outside CONUS, where HeatRisk has no data. That
/// is a coverage gap, NOT a reading of zero, and the card must say so
/// rather than imply calm.
public struct PlaceHeatColdData: Decodable, Sendable, Hashable {
    /// "heat" | "cold" | "none" — `none` is the honest common case.
    public let mode: String
    public let heatDays: [PlaceHeatRiskDay]
    public let heatCovered: Bool
    public let peakLevel: Int?
    public let peakDate: String?
    public let freeze: PlaceFreezeWindow?
    public let headline: String
    /// The home-conditioned instruction. Empty when there is nothing to do.
    public let guidance: String
    public let sourceNote: String
    /// Where the heat reading came from when it isn't HeatRisk (Alaska, Hawaii,
    /// a HeatRisk outage). Nil from servers that predate it.
    public let heatNote: String?

    enum CodingKeys: String, CodingKey {
        case mode, freeze, headline, guidance
        case heatDays = "heat_days"
        case heatCovered = "heat_covered"
        case peakLevel = "peak_level"
        case peakDate = "peak_date"
        case sourceNote = "source_note"
        case heatNote = "heat_note"
    }
}

// MARK: - Systems Ledger (Band C)

/// One building system in the household's own record.
///
/// Every system is seeded from the build year so the ledger is never
/// blank, and each carries HOW it is known: an estimate is never dressed
/// up as a fact, and a resident's correction outranks anything derived.
public struct PlaceHomeSystem: Decodable, Sendable, Hashable {
    public let key: String
    public let label: String
    public let installedYear: Int?
    public let ageYears: Int?
    /// Typical service life range, in years. A range, not a prediction.
    public let typicalLifeLow: Int
    public let typicalLifeHigh: Int
    /// "ok" | "aging" | "past_expected" | "unknown".
    public let status: String
    /// 0–1 for the remaining-life bar; nil when the year is unknown.
    public let lifeRemaining: Double?
    /// "estimated" | "permit" | "marketplace" | "resident".
    public let source: String
    /// Provenance chip copy, e.g. "Estimated from year built".
    public let sourceLabel: String
    public let confidence: String
    public let sourceRef: String?
    public let note: String
    /// The newest completed maintenance-log entry for this system, for viewers
    /// who can see the log. Nil when there is none or from older servers.
    public var lastService: PlaceSystemService?

    enum CodingKeys: String, CodingKey {
        case key, label, status, source, confidence, note
        case installedYear = "installed_year"
        case ageYears = "age_years"
        case typicalLifeLow = "typical_life_low"
        case typicalLifeHigh = "typical_life_high"
        case lifeRemaining = "life_remaining"
        case sourceLabel = "source_label"
        case sourceRef = "source_ref"
        case lastService = "last_service"
    }
}

/// A system's last recorded service: "2026-03-14", "Your maintenance log", "Furnace tune-up".
public struct PlaceSystemService: Decodable, Sendable, Hashable {
    public let date: String
    public let sourceLabel: String
    public let title: String?

    enum CodingKeys: String, CodingKey {
        case date, title
        case sourceLabel = "source_label"
    }
}

public struct PlaceHomeSystemsSummary: Decodable, Sendable, Hashable {
    public let pastExpectedCount: Int
    public let agingCount: Int
    /// How much of the ledger rests on evidence rather than a prior.
    public let confirmedCount: Int
    public let totalCount: Int
    public let headline: String

    enum CodingKeys: String, CodingKey {
        case headline
        case pastExpectedCount = "past_expected_count"
        case agingCount = "aging_count"
        case confirmedCount = "confirmed_count"
        case totalCount = "total_count"
    }
}

public struct PlaceHomeSystemsData: Decodable, Sendable, Hashable {
    public let systems: [PlaceHomeSystem]
    public let summary: PlaceHomeSystemsSummary
}

// MARK: - Section payload union

/// Typed payload for a section envelope — one case per launch-set id.
public enum PlaceSectionData: Sendable, Hashable {
    case weather(PlaceWeatherData)
    case airQuality(PlaceAirQualityData)
    case alerts(PlaceAlertsData)
    case sunriseSunset(PlaceSunriseSunsetData)
    case goodDayTo(PlaceGoodDayData)
    case addressCalendar(PlaceAddressCalendarData)
    case yourHome(PlaceYourHomeData)
    case homeSystems(PlaceHomeSystemsData)
    case flood(PlaceFloodData)
    case heatCold(PlaceHeatColdData)
    case seismic(PlaceSeismicData)
    case wildfire(PlaceWildfireData)
    case leadRadon(PlaceLeadRadonData)
    case drinkingWater(PlaceDrinkingWaterData)
    case environmentalHazards(PlaceEnvironmentalHazardsData)
    case blockDensity(PlaceBlockDensityData)
    case censusContext(PlaceCensusContextData)
    case billBenchmark(PlaceBillBenchmarkData)
    case incentives(PlaceIncentivesData)
    case rentBand(PlaceRentBandData)
    case realRent(PlaceRealRentData)
    case exemptionCheck(PlaceExemptionCheckData)
    case civicDistricts(PlaceCivicDistrictsData)
    case civicElection(PlaceCivicElectionData)
}

// MARK: - The envelope

/// The section envelope — the contract atom. One per section.
///
/// `data` is non-nil only when `access` allows it AND `status` is one of
/// ready/partial/stale; it is nil for unavailable/error, for locked
/// sections, for `.unknown` section ids, and when the payload itself
/// fails to decode (that one section degrades; the response survives).
public struct PlaceSectionEnvelope: Decodable, Sendable, Hashable {
    public let id: PlaceSectionID
    public let group: PlaceGroup
    public let band: PlaceBand
    public let access: PlaceSectionAccess
    public internal(set) var status: PlaceSectionStatus
    /// ISO 8601 timestamp of the underlying data.
    public let asOf: String?
    /// Provider label, e.g. "FEMA National Flood Hazard Layer".
    public let source: String?
    public let coverage: PlaceCoverage
    /// Why there is no data — a coverage gap or a lock reason.
    public let unavailableReason: String?
    public internal(set) var data: PlaceSectionData?
    /// Risk and environment: the area the result covers ("Clark County (EPA
    /// radon zone)") and what kind of evidence it is ("Area classification"),
    /// worded by the server. Nil when unknown and from older servers.
    public var scope: PlaceLabeledKind?
    public var evidence: PlaceLabeledKind?
    /// Where a Home's record came from, once it names its source.
    public var provenance: RecordProvenanceDTO?

    private enum CodingKeys: String, CodingKey {
        case id, group, band, access, status, source, coverage, data, scope, evidence, provenance
        case asOf = "as_of"
        case unavailableReason = "unavailable_reason"
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(PlaceSectionID.self, forKey: .id)
        group = try container.decode(PlaceGroup.self, forKey: .group)
        band = try container.decode(PlaceBand.self, forKey: .band)
        access = try container.decode(PlaceSectionAccess.self, forKey: .access)
        status = try container.decode(PlaceSectionStatus.self, forKey: .status)
        asOf = try container.decodeIfPresent(String.self, forKey: .asOf)
        source = try container.decodeIfPresent(String.self, forKey: .source)
        coverage = try container.decode(PlaceCoverage.self, forKey: .coverage)
        unavailableReason = try container.decodeIfPresent(String.self, forKey: .unavailableReason)
        data = Self.decodePayload(id: id, from: container)
        // A malformed label never fails the section.
        scope = try? container.decodeIfPresent(PlaceLabeledKind.self, forKey: .scope)
        evidence = try? container.decodeIfPresent(PlaceLabeledKind.self, forKey: .evidence)
        provenance = try? container.decodeIfPresent(RecordProvenanceDTO.self, forKey: .provenance)
    }

    /// Decode the id-specific payload; a malformed payload degrades this
    /// one section to nil instead of failing the whole response (the
    /// fixture tests are the drift alarm, not production decoding).
    private static func decodePayload(
        id: PlaceSectionID,
        from container: KeyedDecodingContainer<CodingKeys>
    ) -> PlaceSectionData? {
        func payload<T: Decodable>(_: T.Type) -> T? {
            (try? container.decodeIfPresent(T.self, forKey: .data))
        }
        switch id {
        case .weather: return payload(PlaceWeatherData.self).map(PlaceSectionData.weather)
        case .airQuality: return payload(PlaceAirQualityData.self).map(PlaceSectionData.airQuality)
        case .alerts: return payload(PlaceAlertsData.self).map(PlaceSectionData.alerts)
        case .sunriseSunset: return payload(PlaceSunriseSunsetData.self).map(PlaceSectionData.sunriseSunset)
        case .goodDayTo: return payload(PlaceGoodDayData.self).map(PlaceSectionData.goodDayTo)
        case .addressCalendar: return payload(PlaceAddressCalendarData.self).map(PlaceSectionData.addressCalendar)
        case .yourHome: return payload(PlaceYourHomeData.self).map(PlaceSectionData.yourHome)
        case .homeSystems: return payload(PlaceHomeSystemsData.self).map(PlaceSectionData.homeSystems)
        case .flood: return payload(PlaceFloodData.self).map(PlaceSectionData.flood)
        case .heatCold: return payload(PlaceHeatColdData.self).map(PlaceSectionData.heatCold)
        case .seismic: return payload(PlaceSeismicData.self).map(PlaceSectionData.seismic)
        case .wildfire: return payload(PlaceWildfireData.self).map(PlaceSectionData.wildfire)
        case .leadRadon: return payload(PlaceLeadRadonData.self).map(PlaceSectionData.leadRadon)
        case .drinkingWater: return payload(PlaceDrinkingWaterData.self).map(PlaceSectionData.drinkingWater)
        case .environmentalHazards:
            return payload(PlaceEnvironmentalHazardsData.self).map(PlaceSectionData.environmentalHazards)
        case .blockDensity: return payload(PlaceBlockDensityData.self).map(PlaceSectionData.blockDensity)
        case .censusContext: return payload(PlaceCensusContextData.self).map(PlaceSectionData.censusContext)
        case .billBenchmark: return payload(PlaceBillBenchmarkData.self).map(PlaceSectionData.billBenchmark)
        case .incentives: return payload(PlaceIncentivesData.self).map(PlaceSectionData.incentives)
        case .rentBand: return payload(PlaceRentBandData.self).map(PlaceSectionData.rentBand)
        case .realRent: return payload(PlaceRealRentData.self).map(PlaceSectionData.realRent)
        case .exemptionCheck: return payload(PlaceExemptionCheckData.self).map(PlaceSectionData.exemptionCheck)
        case .civicDistricts: return payload(PlaceCivicDistrictsData.self).map(PlaceSectionData.civicDistricts)
        case .civicElection: return payload(PlaceCivicElectionData.self).map(PlaceSectionData.civicElection)
        case .unknown: return nil
        }
    }
}

/// A server-worded label with its machine kind: `{ kind: "county", label: "Clark County (EPA radon zone)" }`.
public struct PlaceLabeledKind: Decodable, Sendable, Hashable {
    public let kind: String
    public let label: String
}

// MARK: - Typed payload accessors

public extension PlaceSectionEnvelope {
    var weather: PlaceWeatherData? {
        if case let .weather(d) = data { return d }
        return nil
    }

    var goodDayTo: PlaceGoodDayData? {
        if case let .goodDayTo(d) = data { return d }
        return nil
    }

    var addressCalendar: PlaceAddressCalendarData? {
        if case let .addressCalendar(d) = data { return d }
        return nil
    }

    var homeSystems: PlaceHomeSystemsData? {
        if case let .homeSystems(d) = data { return d }
        return nil
    }

    var heatCold: PlaceHeatColdData? {
        if case let .heatCold(d) = data { return d }
        return nil
    }

    var airQuality: PlaceAirQualityData? {
        if case let .airQuality(d) = data { return d }
        return nil
    }

    var alerts: PlaceAlertsData? {
        if case let .alerts(d) = data { return d }
        return nil
    }

    var sunriseSunset: PlaceSunriseSunsetData? {
        if case let .sunriseSunset(d) = data { return d }
        return nil
    }

    var yourHome: PlaceYourHomeData? {
        if case let .yourHome(d) = data { return d }
        return nil
    }

    var flood: PlaceFloodData? {
        if case let .flood(d) = data { return d }
        return nil
    }

    var seismic: PlaceSeismicData? {
        if case let .seismic(d) = data { return d }
        return nil
    }

    var wildfire: PlaceWildfireData? {
        if case let .wildfire(d) = data { return d }
        return nil
    }

    var leadRadon: PlaceLeadRadonData? {
        if case let .leadRadon(d) = data { return d }
        return nil
    }

    var drinkingWater: PlaceDrinkingWaterData? {
        if case let .drinkingWater(d) = data { return d }
        return nil
    }

    var environmentalHazards: PlaceEnvironmentalHazardsData? {
        if case let .environmentalHazards(d) = data { return d }
        return nil
    }

    var blockDensity: PlaceBlockDensityData? {
        if case let .blockDensity(d) = data { return d }
        return nil
    }

    var censusContext: PlaceCensusContextData? {
        if case let .censusContext(d) = data { return d }
        return nil
    }

    var billBenchmark: PlaceBillBenchmarkData? {
        if case let .billBenchmark(d) = data { return d }
        return nil
    }

    var incentives: PlaceIncentivesData? {
        if case let .incentives(d) = data { return d }
        return nil
    }

    var rentBand: PlaceRentBandData? {
        if case let .rentBand(d) = data { return d }
        return nil
    }

    var realRent: PlaceRealRentData? {
        if case let .realRent(d) = data { return d }
        return nil
    }

    var exemptionCheck: PlaceExemptionCheckData? {
        if case let .exemptionCheck(d) = data { return d }
        return nil
    }

    var civicDistricts: PlaceCivicDistrictsData? {
        if case let .civicDistricts(d) = data { return d }
        return nil
    }

    var civicElection: PlaceCivicElectionData? {
        if case let .civicElection(d) = data { return d }
        return nil
    }
}

// MARK: - Response root

public struct PlaceAddressRef: Decodable, Sendable, Hashable {
    /// Display label, e.g. "1421 SE Oak St, Portland".
    public let label: String
    public let line1: String
    public let city: String
    public let state: String
    public let postalCode: String?

    private enum CodingKeys: String, CodingKey {
        case label, line1, city, state
        case postalCode = "postal_code"
    }
}

public struct PlaceGroupBlock: Decodable, Sendable, Hashable {
    public let group: PlaceGroup
    /// Server-rendered group label, e.g. "Risk & readiness".
    public let label: String
    public internal(set) var sections: [PlaceSectionEnvelope]
}

/// `GET /api/homes/:id/intelligence` — grouped section envelopes for an
/// address. `regionSupported: false` drives the "coming to your region"
/// state for non-US addresses.
public struct PlaceIntelligence: Decodable, Sendable, Hashable {
    public let place: PlaceAddressRef
    public let tier: PlaceTier
    /// Whether this viewer can start residency verification here; false for
    /// guests and service providers. Nil from older servers.
    public var verifyAvailable: Bool?
    public let regionSupported: Bool
    /// ISO 8601.
    public let generatedAt: String
    public internal(set) var groups: [PlaceGroupBlock]
    /// Who is looking; sections that don't apply to the role are left out.
    /// Nil from older servers.
    public var viewer: PlaceViewer?
    /// `Home.move_in_date` (YYYY-MM-DD) for the movers card; nil without
    /// household access (a private setup) and from older servers.
    public var moveInDate: String?
    /// The place's IANA time zone (`America/Los_Angeles`): Today turns over
    /// at midnight there. Nil without coordinates and from older servers.
    public var timeZone: String?
    /// The Home Money Check's cards for the money page, the confirmed
    /// owner's. Nil when there are none and from older servers.
    public var moneyCards: [PlaceMoneyCard]?

    private enum CodingKeys: String, CodingKey {
        case place, tier, groups, viewer
        case moneyCards = "money_cards"
        case moveInDate = "move_in_date"
        case timeZone = "time_zone"
        case verifyAvailable = "verify_available"
        case regionSupported = "region_supported"
        case generatedAt = "generated_at"
    }
}

/// One card of the Home Money Check on the money page, in words to draw as
/// they come: the server writes every line, so a new check needs no app
/// release. Tones and ids are strings, and a missing list reads as empty,
/// so a new value never fails the decode.
public struct PlaceMoneyCard: Decodable, Sendable, Hashable, Identifiable {
    public struct Chip: Decodable, Sendable, Hashable {
        /// "warning", "success" or "neutral".
        public let tone: String
        public let text: String
    }

    public struct Row: Decodable, Sendable, Hashable, Identifiable {
        public let id: String
        public let label: String
        public let value: String
    }

    /// One next step: an https page, or an app link in the words notifications use ("/place?section=money").
    public struct Action: Decodable, Sendable, Hashable {
        public let label: String
        public let url: String
    }

    /// "property_tax_check" today; an id this build doesn't know is still drawn.
    public let id: String
    public let title: String
    public let chip: Chip?
    public let lead: String?
    public let rows: [Row]
    public let notes: [String]
    /// Where the figures come from, with their date.
    public let source: String?
    public let action: Action?

    private enum CodingKeys: String, CodingKey {
        case id, title, chip, lead, rows, notes, source, action
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        title = try container.decode(String.self, forKey: .title)
        chip = try? container.decodeIfPresent(Chip.self, forKey: .chip)
        lead = try? container.decodeIfPresent(String.self, forKey: .lead)
        rows = (try? container.decodeIfPresent([Row].self, forKey: .rows)) ?? []
        notes = (try? container.decodeIfPresent([String].self, forKey: .notes)) ?? []
        source = try? container.decodeIfPresent(String.self, forKey: .source)
        action = try? container.decodeIfPresent(Action.self, forKey: .action)
    }
}

/// Who is looking at a Home's Place. `role` picks which sections apply:
/// "owner" (value and the exemption check), "renter" (the rent sections),
/// "member" (the Home's facts) or "nonresident" (guests and service
/// providers: public facts only). `stage` is "setup" (set up, not
/// verified), "claimed" or "verified"; `ownership` is "confirmed",
/// "pending" or "none". Strings, so a new value never fails the decode.
public struct PlaceViewer: Decodable, Sendable, Hashable {
    public let role: String
    public let stage: String
    public let ownership: String
}

// MARK: - Anonymous T0 preview (`GET /api/public/place`)

/// The preview endpoint does NOT return the full envelope. It returns a
/// deliberately small, sanitized shape (the §4 anti-leak rule): only the
/// free Band-A subset live (flood, density bucket, area teaser) plus
/// locked descriptors for everything recurring/exact, so the client can
/// render the locked cards + the soft wall.
public enum PlacePreviewStatus: String, Sendable, Hashable {
    case ready
    case partial
    /// We could not read an address out of what was typed. NOT the same
    /// as `unsupportedRegion` — rendering the two alike told every US
    /// visitor during a geocoder outage that the product was not for them.
    case couldNotPlace = "could_not_place"
    case unsupportedRegion = "unsupported_region"
    case unknown
}

extension PlacePreviewStatus: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlacePreviewStatus(rawValue: raw) ?? .unknown
    }
}

/// ready / unavailable for the free preview mini-sections.
public enum PlacePreviewSectionStatus: String, Sendable, Hashable {
    case ready
    case unavailable
}

extension PlacePreviewSectionStatus: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlacePreviewSectionStatus(rawValue: raw) ?? .unavailable
    }
}

public struct PlacePreviewFlood: Decodable, Sendable, Hashable {
    public let status: PlacePreviewSectionStatus
    public let zone: String?
    public let description: String?
    public let source: String
}

public struct PlacePreviewDensity: Decodable, Sendable, Hashable {
    public let status: PlacePreviewSectionStatus
    /// k-anon bucket only — never a count (§4.1).
    public let bucket: PlaceDensityBucket
    public let label: String
    public let source: String
}

public struct PlacePreviewArea: Decodable, Sendable, Hashable {
    public let status: PlacePreviewSectionStatus
    public let medianYearBuilt: Int?
    public let medianHomeValue: Double?
    public let note: String
    public let source: String

    private enum CodingKeys: String, CodingKey {
        case status, note, source
        case medianYearBuilt = "median_year_built"
        case medianHomeValue = "median_home_value"
    }
}

/// What tier opens a locked preview section: account = T1, claim = T3.
public enum PlacePreviewUnlock: String, Sendable, Hashable {
    case account
    case claim
    case unknown
}

extension PlacePreviewUnlock: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlacePreviewUnlock(rawValue: raw) ?? .unknown
    }
}

/// A gated section descriptor — drives a LockedCard + the soft wall.
public struct PlacePreviewLockedSection: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let group: PlaceGroup
    public let title: String
    public let band: PlaceBand
    public let unlock: PlacePreviewUnlock
    public let reason: String
}

/// Sanitized area-level place identity (no exact coords).
public struct PlacePreviewPlaceRef: Decodable, Sendable, Hashable {
    public let address: String?
    public let city: String?
    public let state: String?
    public let zipcode: String?
    /// Where the address is; nil from an older server.
    public let latitude: Double?
    public let longitude: Double?

    /// The whole address as the preview shows it: "616 Northeast 4th Avenue, Camas, WA 98607". Nil without a street line.
    var oneLine: String? {
        func said(_ part: String?) -> String? {
            let trimmed = part?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return trimmed.isEmpty ? nil : trimmed
        }
        guard let street = said(address) else { return nil }
        let region = [said(state), said(zipcode)].compactMap(\.self).joined(separator: " ")
        return [street, said(city), said(region)].compactMap(\.self).joined(separator: ", ")
    }
}

/// The free demonstration subset (present on ready/partial).
public struct PlacePreviewFree: Decodable, Sendable, Hashable {
    public let flood: PlacePreviewFlood
    public let density: PlacePreviewDensity
    public let area: PlacePreviewArea
}

/// `GET /api/public/place?address=` — the anonymous, address-only
/// preview. Non-persistent (no DB writes): close and reopen still hits
/// the wall.
/// Which real figure the preview's money lead is built from.
public enum PlaceMoneyLeadKind: String, Sendable, Hashable {
    case floodPremium = "flood_premium"
    /// LOOKUPORDER (SPEC 1.5): the area's typical home value. A client that
    /// draws the `money` block draws the value there instead.
    case homeValue = "home_value"
    case rentBand = "rent_band"
    case unknown
}

extension PlaceMoneyLeadKind: Decodable {
    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlaceMoneyLeadKind(rawValue: raw) ?? .unknown
    }
}

/// The preview's lead figure (Wave 4) — a real dollar band from FEMA's
/// NFIP policies or HUD's fair market rents, carrying the SCOPE it is
/// actually true at ("census tract", "county"), because a county
/// estimate sold as this home's bill is the easiest overclaim on the
/// page. `money_lead` is null when no figure was available, and the
/// tiles then carry the preview exactly as before. NEVER synthesize one
/// client-side: the whole point is that this figure is real.
public struct PlaceMoneyLead: Decodable, Sendable, Hashable {
    public let kind: PlaceMoneyLeadKind
    public let headline: String
    public let detail: String
    public let low: Int
    public let high: Int
    /// "census tract" or "county" — how specific the figure really is.
    public let scope: String
    public let source: String

    private enum CodingKeys: String, CodingKey {
        case kind, headline, detail, low, high, scope, source
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        kind = try container.decodeIfPresent(PlaceMoneyLeadKind.self, forKey: .kind) ?? .unknown
        headline = try container.decodeIfPresent(String.self, forKey: .headline) ?? ""
        detail = try container.decodeIfPresent(String.self, forKey: .detail) ?? ""
        low = try container.decodeIfPresent(Int.self, forKey: .low) ?? 0
        high = try container.decodeIfPresent(Int.self, forKey: .high) ?? 0
        scope = try container.decodeIfPresent(String.self, forKey: .scope) ?? ""
        source = try container.decodeIfPresent(String.self, forKey: .source) ?? ""
    }

    /// The server writes the sentence; we only decide whether there is
    /// one to show. An empty headline is nothing to lead with.
    public var isRenderable: Bool {
        !headline.isEmpty
    }
}

/// The aha card (Wedge v2 D1): the one most surprising READY fact for
/// this address, chosen server-side (`placePreviewService.pickAha`) and
/// written in the server's words. `tone` is an open set — an unknown
/// tone renders as `.info`; the card is never dropped for it.
public enum PlacePreviewAhaTone: String, Decodable, Sendable, Hashable {
    case alert, watch, info, calm

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = PlacePreviewAhaTone(rawValue: raw) ?? .info
    }
}

public struct PlacePreviewAha: Decodable, Sendable, Hashable {
    /// The section the fact came from (nil for the calm fallback).
    public let sectionId: String?
    public let tone: PlacePreviewAhaTone
    public let grade: String
    public let headline: String
    public let detail: String
    public let followUp: String

    private enum CodingKeys: String, CodingKey {
        case tone, grade, headline, detail
        case sectionId = "section_id"
        case followUp = "follow_up"
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        sectionId = try container.decodeIfPresent(String.self, forKey: .sectionId)
        tone = try container.decodeIfPresent(PlacePreviewAhaTone.self, forKey: .tone) ?? .info
        grade = try container.decodeIfPresent(String.self, forKey: .grade) ?? ""
        headline = try container.decodeIfPresent(String.self, forKey: .headline) ?? ""
        detail = try container.decodeIfPresent(String.self, forKey: .detail) ?? ""
        followUp = try container.decodeIfPresent(String.self, forKey: .followUp) ?? ""
    }

    /// An empty headline is nothing to lead with.
    public var isRenderable: Bool {
        !headline.isEmpty
    }
}

public struct PlacePreview: Decodable, Sendable, Hashable {
    public let status: PlacePreviewStatus
    /// Always "preview".
    public let tier: String
    /// "US" or nil (nil on unsupported region).
    public let region: String?
    /// Present on `unsupportedRegion`.
    public let message: String?
    public let place: PlacePreviewPlaceRef?
    /// nil ⇒ no figure was available. Fall back to the tiles; never
    /// invent one.
    public let moneyLead: PlaceMoneyLead?
    /// Wedge v2 D1: the card that leads the page. nil on older backends.
    public let aha: PlacePreviewAha?
    /// Wedge v2 D1: every Band-A section as a one-shot snapshot, in the
    /// same envelope the claimed dashboard renders. nil on older
    /// backends, in which case `free` carries the page as before.
    public let sections: [PlaceSectionEnvelope]?
    public let free: PlacePreviewFree?
    public let locked: [PlacePreviewLockedSection]?
    public let disclaimer: String?
    /// LOOKUPORDER (SPEC 1.1): the order the server draws the page in. nil
    /// from older servers; the page then keeps `PlacePreviewLayout.builtInOrder`.
    public let layout: PlacePreviewLayout?
    /// SPEC 1.2: one row per check that has an answer, worst first.
    public let glance: [PlacePreviewGlanceRow]?
    /// SPEC 1.3: the sections that could not be checked today.
    public let notChecked: [PlacePreviewNotChecked]?
    /// SPEC 1.7: the area's home value, property tax and price curve.
    public let money: PlacePreviewMoney?
    /// SPEC 1.5: the flood cost band, whatever `money_lead` is; the first card of Risk & readiness.
    public let floodCost: PlaceMoneyLead?
    /// SPEC 5.1a: a signed ticket for the reading of this lookup, sent back with the reading's request.
    public let readingTicket: String?

    private enum CodingKeys: String, CodingKey {
        case status, tier, region, message, place, aha, sections, free, locked, disclaimer
        case layout, glance, money
        case moneyLead = "money_lead"
        case notChecked = "not_checked"
        case floodCost = "flood_cost"
        case readingTicket = "reading_ticket"
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        status = try container.decode(PlacePreviewStatus.self, forKey: .status)
        tier = try container.decode(String.self, forKey: .tier)
        region = try container.decodeIfPresent(String.self, forKey: .region)
        message = try container.decodeIfPresent(String.self, forKey: .message)
        place = try container.decodeIfPresent(PlacePreviewPlaceRef.self, forKey: .place)
        moneyLead = try container.decodeIfPresent(PlaceMoneyLead.self, forKey: .moneyLead)
        aha = try container.decodeIfPresent(PlacePreviewAha.self, forKey: .aha)
        sections = try container.decodeIfPresent([PlaceSectionEnvelope].self, forKey: .sections)
        free = try container.decodeIfPresent(PlacePreviewFree.self, forKey: .free)
        locked = try container.decodeIfPresent([PlacePreviewLockedSection].self, forKey: .locked)
        disclaimer = try container.decodeIfPresent(String.self, forKey: .disclaimer)
        // The new blocks never fail the page: a malformed one is left out.
        layout = try? container.decodeIfPresent(PlacePreviewLayout.self, forKey: .layout)
        // A malformed glance row is skipped; the rest of the card stays.
        glance = container.lenient(LossyList<PlacePreviewGlanceRow>.self, forKey: .glance)?.items
        notChecked = try? container.decodeIfPresent([PlacePreviewNotChecked].self, forKey: .notChecked)
        money = try? container.decodeIfPresent(PlacePreviewMoney.self, forKey: .money)
        floodCost = try? container.decodeIfPresent(PlaceMoneyLead.self, forKey: .floodCost)
        readingTicket = container.lenient(String.self, forKey: .readingTicket)
    }
}

// MARK: - LOOKUPORDER: the lookup's order, glance and money (SPEC 1.1-1.7)

/// The order the page is drawn in: `aha`, `glance`, `money`, `record`, `ask`,
/// `ballot`, `group:<id>`, `section:<id>`, `locked`, `not_checked`, `privacy`.
/// A block the app does not know, or one with nothing to draw, is skipped.
public struct PlacePreviewLayout: Decodable, Sendable, Hashable {
    public let version: String?
    public let order: [String]

    private enum CodingKeys: String, CodingKey {
        case version, order
    }

    public init(version: String?, order: [String]) {
        self.version = version
        self.order = order
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        version = try container.decodeIfPresent(String.self, forKey: .version)
        order = (try? container.decodeIfPresent([String].self, forKey: .order)) ?? []
    }

    /// An older server's answer is drawn in this order (SPEC 1.1).
    public static let builtInOrder: [String] = [
        "aha", "glance", "money", "record", "ask", "group:risk_readiness", "group:health_environment",
        "section:census_context", "group:today", "group:money_signals", "group:civic",
        "section:block_density", "locked", "not_checked", "privacy"
    ]
}

/// One "At a glance" row: a toned dot, the check and the server's few words.
public struct PlacePreviewGlanceRow: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public let value: String
    public let tone: PlacePreviewAhaTone
    /// The section card a tap scrolls to.
    public let sectionId: String?

    private enum CodingKeys: String, CodingKey {
        case id, label, value, tone
        case sectionId = "section_id"
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        label = try container.decodeIfPresent(String.self, forKey: .label) ?? ""
        value = try container.decodeIfPresent(String.self, forKey: .value) ?? ""
        tone = (try? container.decodeIfPresent(PlacePreviewAhaTone.self, forKey: .tone)) ?? .info
        sectionId = try container.decodeIfPresent(String.self, forKey: .sectionId)
    }
}

/// A section that could not be checked today, by its label ("Homes here").
public struct PlacePreviewNotChecked: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
}

/// "Money here": area figures, never this home's (SPEC 1.7). Every part is optional.
public struct PlacePreviewMoney: Decodable, Sendable, Hashable {
    public struct Figure: Decodable, Sendable, Hashable {
        /// Whole dollars.
        public let amount: Double
        public let label: String
        public let scope: String?
        public let source: String?
    }

    /// FHFA's yearly price index for the county, as percent change since the
    /// first year. Never dollars.
    public struct Trend: Decodable, Sendable, Hashable {
        /// `county` or `zip`: where `lastChangePct` is from.
        public let scope: String?
        /// "Clark County", or "ZIP 98607" where `scope` is `zip`.
        public let areaName: String?
        /// The county the curve is drawn for, and its own last yearly change: the curve's labels are always the county's.
        public let countyName: String?
        public let countyLastChangePct: Double?
        public let year: Int?
        public let lastChangePct: Double?
        public let sinceYear: Int?
        public let sinceChangePct: Double?
        public let years: [Int]
        public let changeSinceFirstPct: [Double]
        public let source: String?

        private enum CodingKeys: String, CodingKey {
            case scope, year, years, source
            case areaName = "area_name"
            case countyName = "county_name"
            case countyLastChangePct = "county_last_change_pct"
            case lastChangePct = "last_change_pct"
            case sinceYear = "since_year"
            case sinceChangePct = "since_change_pct"
            case changeSinceFirstPct = "change_since_first_pct"
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            scope = try container.decodeIfPresent(String.self, forKey: .scope)
            areaName = try container.decodeIfPresent(String.self, forKey: .areaName)
            countyName = try container.decodeIfPresent(String.self, forKey: .countyName)
            countyLastChangePct = try container.decodeIfPresent(Double.self, forKey: .countyLastChangePct)
            year = try container.decodeIfPresent(Int.self, forKey: .year)
            lastChangePct = try container.decodeIfPresent(Double.self, forKey: .lastChangePct)
            sinceYear = try container.decodeIfPresent(Int.self, forKey: .sinceYear)
            sinceChangePct = try container.decodeIfPresent(Double.self, forKey: .sinceChangePct)
            years = (try? container.decodeIfPresent([Int].self, forKey: .years)) ?? []
            changeSinceFirstPct = (try? container.decodeIfPresent([Double].self, forKey: .changeSinceFirstPct)) ?? []
            source = try container.decodeIfPresent(String.self, forKey: .source)
        }

        /// A curve needs two points or more.
        public var hasCurve: Bool {
            changeSinceFirstPct.count >= 2
        }
    }

    public let value: Figure?
    public let trend: Trend?
    public let tax: Figure?
    public let recordLine: String?

    private enum CodingKeys: String, CodingKey {
        case value, trend, tax
        case recordLine = "record_line"
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        // One malformed part leaves the rest of the card.
        value = try? container.decodeIfPresent(Figure.self, forKey: .value)
        trend = try? container.decodeIfPresent(Trend.self, forKey: .trend)
        tax = try? container.decodeIfPresent(Figure.self, forKey: .tax)
        recordLine = try? container.decodeIfPresent(String.self, forKey: .recordLine)
    }

    /// Nothing to draw without a figure or a curve.
    public var isRenderable: Bool {
        value != nil || tax != nil || trend?.hasCurve == true
    }
}

// MARK: - Weather alerts that can't be trusted as "none"

extension PlaceIntelligence {
    /// The copy with an alerts check that found nothing, but is out of date
    /// (the server says stale) or `tooOld` for this phone to show, turned into
    /// an error: it says it couldn't load and offers Try again, and Today's
    /// Pulse says alerts are unavailable. A check is never shown as "no
    /// alerts" (contract section 4); one that found active alerts keeps them.
    func markingUncheckedAlerts(tooOld: Bool) -> PlaceIntelligence {
        var copy = self
        copy.groups = groups.map { block in
            var block = block
            block.sections = block.sections.map { section in
                guard section.id == .alerts, section.alerts?.active.isEmpty ?? true,
                      section.status == .stale || (tooOld && (section.status == .ready || section.status == .partial))
                else { return section }
                var unchecked = section
                unchecked.status = .error
                unchecked.data = nil
                return unchecked
            }
            return block
        }
        return copy
    }
}

// MARK: - LOOKUPORDER: the reading (SPEC 5.1)

/// Pantopus AI's reading of a looked-up address's page, written from the
/// public records the page shows. Never given the street address.
public struct PlaceReading: Decodable, Sendable, Hashable {
    public struct Step: Decodable, Sendable, Hashable {
        public let text: String
        /// The agency the step comes from ("EPA").
        public let source: String

        private enum CodingKeys: String, CodingKey {
            case text, source
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            text = try container.decodeIfPresent(String.self, forKey: .text) ?? ""
            source = try container.decodeIfPresent(String.self, forKey: .source) ?? ""
        }
    }

    public struct Question: Decodable, Sendable, Hashable {
        public let question: String
        public let answer: String

        private enum CodingKeys: String, CodingKey {
            case question = "q"
            case answer = "a"
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            question = try container.decodeIfPresent(String.self, forKey: .question) ?? ""
            answer = try container.decodeIfPresent(String.self, forKey: .answer) ?? ""
        }
    }

    public let matters: String
    public let steps: [Step]
    public let cannotTell: String
    public let questions: [Question]

    private enum CodingKeys: String, CodingKey {
        case matters, steps, questions
        case cannotTell = "cannot_tell"
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        matters = try container.decodeIfPresent(String.self, forKey: .matters) ?? ""
        steps = try container.decodeIfPresent([Step].self, forKey: .steps)?.filter { !$0.text.isEmpty } ?? []
        cannotTell = try container.decodeIfPresent(String.self, forKey: .cannotTell) ?? ""
        questions = try container.decodeIfPresent([Question].self, forKey: .questions)?
            .filter { !$0.question.isEmpty && !$0.answer.isEmpty } ?? []
    }

    /// Never a half reading: what matters, and something to do or to ask.
    public var isRenderable: Bool {
        !matters.isEmpty && (!steps.isEmpty || !questions.isEmpty)
    }
}

/// `POST /api/public/place/reading`: the reading itself, or under `reading`.
public struct PlaceReadingResponse: Decodable, Sendable {
    public let reading: PlaceReading?

    private enum CodingKeys: String, CodingKey {
        case reading
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        if let nested = try? container.decodeIfPresent(PlaceReading.self, forKey: .reading) {
            reading = nested
        } else {
            reading = try? PlaceReading(from: decoder)
        }
    }
}
