//
//  NotificationPreferencesDTOs.swift
//  Pantopus
//
//  T2 — hub notification / briefing preferences. Shape mirrors the
//  `UserNotificationPreferences` row the backend returns from
//  `GET /api/hub/preferences` (`backend/routes/hub.js:648-691`) and
//  echoes back from `PUT /api/hub/preferences`
//  (`backend/routes/hub.js:716-750`).
//
//  Every field is optional on the wire: the handler returns the raw DB
//  row when one exists (columns can be null) and a hand-built default
//  object when it doesn't. The defaults applied here are byte-for-byte
//  the handler's own defaults (`hub.js:666-684`) so a partially-populated
//  row renders the same as a missing one.
//
//  Fields are `var` because the view-model mutates them optimistically
//  before the debounced PUT lands.
//

import Foundation

/// Envelope for both `GET` and `PUT /api/hub/preferences`.
public struct NotificationPreferencesResponseDTO: Decodable, Sendable, Hashable {
    public let preferences: NotificationPreferencesDTO

    public init(preferences: NotificationPreferencesDTO) {
        self.preferences = preferences
    }
}

/// Where the briefing pulls weather / nearby context from.
/// Validated server-side against this exact set (`hub.js:710`).
public enum BriefingLocationMode: String, Sendable, Hashable, CaseIterable {
    case primaryHome = "primary_home"
    case viewingLocation = "viewing_location"
    case deviceLocation = "device_location"
    case custom
}

public struct NotificationPreferencesDTO: Decodable, Sendable, Hashable {
    /// Morning briefing (`daily_*` on the wire — the backend never
    /// renamed the column when the evening briefing was added).
    public var dailyBriefingEnabled: Bool
    /// `HH:mm`, 24-hour. Server validates `/^\d{2}:\d{2}$/` (`hub.js:699`).
    public var dailyBriefingTimeLocal: String
    /// IANA zone the briefing times are interpreted in.
    public var dailyBriefingTimezone: String?
    public var dailyBriefingPromptedAt: String?
    public var eveningBriefingEnabled: Bool
    /// `HH:mm`, 24-hour.
    public var eveningBriefingTimeLocal: String
    public var weatherAlertsEnabled: Bool
    public var aqiAlertsEnabled: Bool
    public var mailSummaryEnabled: Bool
    public var gigUpdatesEnabled: Bool
    public var beaconPushEnabled: Bool
    public var homeRemindersEnabled: Bool
    /// "Moments from your connections" (Moments contract v3): a push when a connection adds a Moment.
    /// Nil from a server that doesn't send the field: the switch is hidden then.
    public var momentsEnabled: Bool?
    /// "Review reminders", a day after paying a business. Nil from a server that doesn't send it: the switch is hidden.
    public var reviewRemindersEnabled: Bool?
    /// `HH:mm` or nil. Nil on *either* end means quiet hours are off.
    public var quietHoursStartLocal: String?
    public var quietHoursEndLocal: String?
    /// Raw wire value — kept as a string so an unknown server-side mode
    /// round-trips instead of being coerced to a default.
    public var locationMode: String
    /// "Suggestions from Pantopus" (the morning brief with buttons and the
    /// capped nudges, AI assistant phase 2 contract §3.4). Nil means never
    /// set, which counts as off and brings the one-time notice.
    public var suggestionsEnabled: Bool?
    /// The server sent `suggestions_enabled` at all. A server from before
    /// phase 2 doesn't, and then the app offers neither the switch nor the
    /// notice.
    public var suggestionsSupported: Bool
    /// "Fewer like this": each muted kind and when its mute ends (ISO 8601).
    public var suggestionsMuted: [String: String]

    /// Typed projection of `locationMode`; nil when the server sent a
    /// value this build doesn't know.
    public var briefingLocationMode: BriefingLocationMode? {
        BriefingLocationMode(rawValue: locationMode)
    }

    /// Quiet hours are on when the server holds a start time.
    /// Mirrors RN (`notification-preferences.tsx:205`).
    public var quietHoursEnabled: Bool {
        quietHoursStartLocal != nil
    }

    /// The kinds "Fewer like this" still holds back at `now`.
    public func activeSuggestionMutes(now: Date = Date()) -> [String] {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        return suggestionsMuted.compactMap { kind, until in
            guard let end = fractional.date(from: until) ?? plain.date(from: until), end > now else { return nil }
            return kind
        }
        .sorted()
    }

    public init(
        dailyBriefingEnabled: Bool = false,
        dailyBriefingTimeLocal: String = "07:30",
        dailyBriefingTimezone: String? = "America/Los_Angeles",
        eveningBriefingEnabled: Bool = true,
        eveningBriefingTimeLocal: String = "18:00",
        weatherAlertsEnabled: Bool = true,
        aqiAlertsEnabled: Bool = true,
        mailSummaryEnabled: Bool = true,
        gigUpdatesEnabled: Bool = true,
        beaconPushEnabled: Bool = true,
        homeRemindersEnabled: Bool = true,
        quietHoursStartLocal: String? = nil,
        quietHoursEndLocal: String? = nil,
        locationMode: String = BriefingLocationMode.primaryHome.rawValue,
        dailyBriefingPromptedAt: String? = nil,
        suggestionsEnabled: Bool? = nil,
        suggestionsSupported: Bool = false,
        suggestionsMuted: [String: String] = [:],
        momentsEnabled: Bool? = nil,
        reviewRemindersEnabled: Bool? = nil
    ) {
        self.dailyBriefingEnabled = dailyBriefingEnabled
        self.dailyBriefingTimeLocal = dailyBriefingTimeLocal
        self.dailyBriefingTimezone = dailyBriefingTimezone
        self.dailyBriefingPromptedAt = dailyBriefingPromptedAt
        self.eveningBriefingEnabled = eveningBriefingEnabled
        self.eveningBriefingTimeLocal = eveningBriefingTimeLocal
        self.weatherAlertsEnabled = weatherAlertsEnabled
        self.aqiAlertsEnabled = aqiAlertsEnabled
        self.mailSummaryEnabled = mailSummaryEnabled
        self.gigUpdatesEnabled = gigUpdatesEnabled
        self.beaconPushEnabled = beaconPushEnabled
        self.homeRemindersEnabled = homeRemindersEnabled
        self.momentsEnabled = momentsEnabled
        self.reviewRemindersEnabled = reviewRemindersEnabled
        self.quietHoursStartLocal = quietHoursStartLocal
        self.quietHoursEndLocal = quietHoursEndLocal
        self.locationMode = locationMode
        self.suggestionsEnabled = suggestionsEnabled
        self.suggestionsSupported = suggestionsSupported
        self.suggestionsMuted = suggestionsMuted
    }

    private enum CodingKeys: String, CodingKey {
        case dailyBriefingEnabled = "daily_briefing_enabled"
        case dailyBriefingTimeLocal = "daily_briefing_time_local"
        case dailyBriefingTimezone = "daily_briefing_timezone"
        case dailyBriefingPromptedAt = "daily_briefing_prompted_at"
        case eveningBriefingEnabled = "evening_briefing_enabled"
        case eveningBriefingTimeLocal = "evening_briefing_time_local"
        case weatherAlertsEnabled = "weather_alerts_enabled"
        case aqiAlertsEnabled = "aqi_alerts_enabled"
        case mailSummaryEnabled = "mail_summary_enabled"
        case gigUpdatesEnabled = "gig_updates_enabled"
        case beaconPushEnabled = "beacon_push_enabled"
        case homeRemindersEnabled = "home_reminders_enabled"
        case momentsEnabled = "moments_enabled"
        case reviewRemindersEnabled = "review_reminders_enabled"
        case quietHoursStartLocal = "quiet_hours_start_local"
        case quietHoursEndLocal = "quiet_hours_end_local"
        case locationMode = "location_mode"
        case suggestionsEnabled = "suggestions_enabled"
        case suggestionsMuted = "suggestions_muted"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        try self.init(
            dailyBriefingEnabled: container.decodeIfPresent(Bool.self, forKey: .dailyBriefingEnabled) ?? false,
            dailyBriefingTimeLocal: container.decodeIfPresent(String.self, forKey: .dailyBriefingTimeLocal)
                ?? "07:30",
            dailyBriefingTimezone: container.decodeIfPresent(String.self, forKey: .dailyBriefingTimezone),
            eveningBriefingEnabled: container.decodeIfPresent(Bool.self, forKey: .eveningBriefingEnabled) ?? true,
            eveningBriefingTimeLocal: container.decodeIfPresent(String.self, forKey: .eveningBriefingTimeLocal)
                ?? "18:00",
            weatherAlertsEnabled: container.decodeIfPresent(Bool.self, forKey: .weatherAlertsEnabled) ?? true,
            aqiAlertsEnabled: container.decodeIfPresent(Bool.self, forKey: .aqiAlertsEnabled) ?? true,
            mailSummaryEnabled: container.decodeIfPresent(Bool.self, forKey: .mailSummaryEnabled) ?? true,
            gigUpdatesEnabled: container.decodeIfPresent(Bool.self, forKey: .gigUpdatesEnabled) ?? true,
            beaconPushEnabled: container.decodeIfPresent(Bool.self, forKey: .beaconPushEnabled) ?? true,
            homeRemindersEnabled: container.decodeIfPresent(Bool.self, forKey: .homeRemindersEnabled) ?? true,
            quietHoursStartLocal: container.decodeIfPresent(String.self, forKey: .quietHoursStartLocal),
            quietHoursEndLocal: container.decodeIfPresent(String.self, forKey: .quietHoursEndLocal),
            locationMode: container.decodeIfPresent(String.self, forKey: .locationMode)
                ?? BriefingLocationMode.primaryHome.rawValue,
            dailyBriefingPromptedAt: container.decodeIfPresent(String.self, forKey: .dailyBriefingPromptedAt),
            suggestionsEnabled: container.decodeIfPresent(Bool.self, forKey: .suggestionsEnabled),
            suggestionsSupported: container.contains(.suggestionsEnabled),
            // A mute map of another shape reads as nothing muted.
            suggestionsMuted: (try? container.decodeIfPresent([String: String].self, forKey: .suggestionsMuted)) ?? [:],
            momentsEnabled: container.decodeIfPresent(Bool.self, forKey: .momentsEnabled),
            reviewRemindersEnabled: container.decodeIfPresent(Bool.self, forKey: .reviewRemindersEnabled)
        )
    }
}
