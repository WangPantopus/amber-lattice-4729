//
//  LocationRecheck.swift
//  Pantopus
//
//  "We check once more on another day when you open Pantopus at home."
//  (FASTVERIFY phase 5): when Place opens and a location check waits for its
//  second day, or ends within 30 days (a match then renews it for a year), the
//  app reads the location once more, quietly. Only when Pantopus may already
//  use the location: it never asks for it here. Once a day per Home.
//
//  With the newer screens (VERIFY2) the second reading counts only at night, so
//  it is taken when the app is opened between 9 PM and 6 AM in the home's time
//  zone, whichever tab it opens on (`runAtNight`). The app remembers on this
//  device that a reading is waiting; nothing is read while it is closed.
//

import CoreLocation
import Foundation

@MainActor
enum LocationRecheck {
    private static var triedToday: Set<String> = []

    /// True when a quiet check counted (the answer changed): read verify-options again.
    static func runIfDue(_ options: HomeVerifyOptions, homeId: String, now: Date = Date()) async -> Bool {
        if options.isV2, let night = options.nightCheck {
            // Another reading by day changes nothing: only the night's counts.
            guard isNight(night, firstMatch: options.firstLocationMatch, now: now) else { return false }
            return await readAtNight(homeId: homeId, now: now)
        }
        guard options.level == .fast, let fast = options.fast, fast.kind == "location" else { return false }
        let awaitingSecondDay = fast.recheckDueAt != nil && !isToday(fast.at, now: now)
        let endingSoon = PlacePresentation.parseISO(fast.expiresAt).map { $0.timeIntervalSince(now) < 30 * 86400 } ?? false
        guard awaitingSecondDay || endingSoon else { return false }
        guard mayRead() else { return false }
        let key = "\(homeId.lowercased())|\(Calendar.current.startOfDay(for: now).timeIntervalSince1970)"
        guard !triedToday.contains(key) else { return false }
        triedToday.insert(key)
        let check = LocationCheckViewModel(homeId: homeId, address: "")
        await check.check()
        return check.stage == .verified
    }

    // MARK: The night reading (VERIFY2)

    /// When the last night reading was taken here, so opening the app again and again doesn't use up the day's tries.
    private static var lastNightReading: Date?
    private static var isReadingAtNight = false
    private static let nightGap: TimeInterval = 45 * 60

    /// The app was opened: takes the waiting night reading, if this is the time for it and location is already allowed.
    /// Asks the server first, so a mark confirmed on another device, or taken off, costs no reading.
    static func runAtNight(userId: String, now: Date = Date()) async {
        guard let waiting = NightCheckKeeper.waiting(userId: userId),
              isNight(waiting.check, firstMatch: waiting.firstMatch, now: now), mayRead(), !readRecently(now) else { return }
        guard let options = await HomeVerifyOptionsStore.shared.load(homeId: waiting.homeId) else { return }
        guard await runIfDue(options, homeId: waiting.homeId, now: now) else { return }
        await HomeVerifyOptionsStore.shared.load(homeId: waiting.homeId)
    }

    private static func readAtNight(homeId: String, now: Date) async -> Bool {
        guard mayRead(), !readRecently(now), !isReadingAtNight else { return false }
        isReadingAtNight = true
        defer { isReadingAtNight = false }
        lastNightReading = now
        let check = LocationCheckViewModel(homeId: homeId, address: "")
        await check.check()
        return check.stage == .verified
    }

    private static func readRecently(_ now: Date) -> Bool {
        lastNightReading.map { abs(now.timeIntervalSince($0)) < nightGap } ?? false
    }

    /// Between the hours in the home's time zone, on a later night than the first match, and not past the due date. A
    /// night belongs to the date it began on, as on the server: 1 AM after a match at 10 PM is the same night.
    static func isNight(_ night: HomeNightCheck, firstMatch: String?, now: Date) -> Bool {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = night.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
        let hour = calendar.component(.hour, from: now)
        let inHours = night.fromHour <= night.toHour
            ? (night.fromHour..<night.toHour).contains(hour)
            : hour >= night.fromHour || hour < night.toHour
        guard inHours else { return false }
        if let due = PlacePresentation.parseISO(night.dueAt), now > due { return false }
        guard let first = PlacePresentation.parseISO(firstMatch) else { return true }
        let nightOf = { (at: Date) in calendar.startOfDay(for: at.addingTimeInterval(-TimeInterval(night.toHour) * 3600)) }
        return nightOf(now) > nightOf(first)
    }

    /// Location is already allowed. Never asked for here.
    private static func mayRead() -> Bool {
        let status = CLLocationManager().authorizationStatus
        return status == .authorizedWhenInUse || status == .authorizedAlways
    }

    private static func isToday(_ iso: String?, now: Date) -> Bool {
        guard let day = PlacePresentation.parseISO(iso) else { return false }
        return Calendar.current.isDate(day, inSameDayAs: now)
    }
}

extension HomeVerifyOptions {
    /// When the location first matched here: the night reading has to fall on a later date.
    var firstLocationMatch: String? {
        fast?.kind == "location" ? fast?.at : nil
    }
}

/// The night reading a person's home is waiting for, kept on this device so the app knows it on any tab it opens on.
/// Written and cleared by every `verify-options` answer; empty while the switch is off.
enum NightCheckKeeper {
    struct Waiting: Codable {
        let homeId: String
        let check: HomeNightCheck
        let firstMatch: String?
    }

    private static func key(_ userId: String) -> String {
        "homeVerify.nightCheck.\(userId)"
    }

    static func waiting(userId: String) -> Waiting? {
        UserDefaults.standard.data(forKey: key(userId)).flatMap { try? JSONDecoder().decode(Waiting.self, from: $0) }
    }

    /// What this answer says about the Home: waiting, or no longer.
    static func remember(_ options: HomeVerifyOptions?, homeId: String, userId: String) {
        if let options, options.isV2, let check = options.nightCheck {
            let waiting = Waiting(homeId: homeId, check: check, firstMatch: options.firstLocationMatch)
            if let data = try? JSONEncoder().encode(waiting) { UserDefaults.standard.set(data, forKey: key(userId)) }
        } else if let kept = waiting(userId: userId), kept.homeId.caseInsensitiveCompare(homeId) == .orderedSame {
            UserDefaults.standard.removeObject(forKey: key(userId))
        }
    }
}
