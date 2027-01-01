//
//  HolidayCardDoors.swift
//  Pantopus
//
//  The ways into a Christmas card outside Mail (TABCARD, founder 2026-11-13):
//  the Mail tab's red envelope, Today's countdown, "Send a card" on a
//  person's page and in a chat's details, and the side menu's row. Each
//  shows exactly while Mail's own "Send a Christmas card" row does: the
//  `holiday_cards` and `mailbox` keys on and `GET /api/mailbox/cards`
//  answering `open`. Every door opens the one send flow, in the Mail tab.
//  The last answer is remembered per account, so the bar has the right icon
//  on the first frame after a relaunch; a failed check keeps it.
//

import Foundation
import Observation

/// Whether Christmas cards are open for the signed-in account, and who a card
/// can go to.
@Observable
@MainActor
final class HolidayCardDoors {
    static let shared = HolidayCardDoors()

    /// Cards are open: Mail's "Send a Christmas card" row shows.
    private(set) var isOpen = false
    /// The last read said Christmas cards are over for the year (thank-you cards may still go): a Christmas card the
    /// assistant drafted can't be sent any more. False until something is read.
    private(set) var christmasOver = false
    /// The way in's words: "Send a Christmas card", or the server's `thank_you.entry` once only thank-you cards are
    /// open (Wave 5).
    private(set) var entryTitle = HolidayCardDoors.christmasEntry
    /// The side menu's line under it: "Until December 31", or the last day of the thank-you cards (nil when they
    /// have none).
    private(set) var entryUntil: String? = HolidayCardDoors.christmasUntil
    /// The card round's switch (`improved`, `CARD_IMPROVEMENTS`) on the last read, for the screens that open from a
    /// piece of mail rather than from the cards' read: the card table's wide layouts on iPad (cards on big screens,
    /// 2026-11-29). Remembered per account like `isOpen`; false signed out.
    private(set) var improved = false

    /// The sheet ("What's it for?", December 23, 2026): every occasion there is a card for, and its search. As the server
    /// last sent it, kept on this phone per account, so it opens at once and offline; nil while the server has none.
    private(set) var sheet: CardSheetSearch?
    /// How many cards were made on this phone by link, as their pages last said (`CardPageModel`): only it has their links.
    private(set) var cardsMade = 0

    /// The side menu's row was put away with its ✕, for this season on this phone; Mail keeps its own (2026-12-21).
    private(set) var menuRowHidden = false

    static let christmasEntry = "Send a Christmas card"
    static let christmasUntil = "Until December 31"

    /// Checks closer together than this reuse the last answer.
    static let recheckAfter: TimeInterval = 60

    @ObservationIgnored private var account: String?
    @ObservationIgnored private var lastChecked: Date?
    @ObservationIgnored private var inFlight: Task<Void, Never>?
    /// Who a card can go to, by account id, as the send flow's "Who it's for" finds them.
    @ObservationIgnored private var recipients: [String: (canSend: Bool, at: Date)] = [:]
    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        menuRowHidden = defaults.string(forKey: Self.hiddenSeasonKey) == season
    }

    /// The doors' launch keys: Mail's row needs both.
    static var keysOn: Bool {
        LaunchFeatures.holidayCards && LaunchFeatures.mailbox
    }

    /// Reads `GET /api/mailbox/cards` again for `account` (the signed-in user
    /// id); nil closes every door. `force` skips the minute's reuse.
    func refresh(account newAccount: String?, force: Bool = false) async {
        guard Self.keysOn, let newAccount else {
            account = nil
            lastChecked = nil
            recipients = [:]
            if isOpen { isOpen = false }
            if christmasOver { christmasOver = false }
            if improved { improved = false }
            if sheet != nil { sheet = nil }
            if cardsMade != 0 { cardsMade = 0 }
            return
        }
        if newAccount != account {
            account = newAccount
            lastChecked = nil
            recipients = [:]
            if christmasOver { christmasOver = false }
            let remembered = defaults.bool(forKey: Self.key(newAccount))
            if isOpen != remembered { isOpen = remembered }
            let wasImproved = defaults.bool(forKey: Self.improvedKey(newAccount))
            if improved != wasImproved { improved = wasImproved }
            showEntry(defaults.string(forKey: Self.entryKey(newAccount)).map { ($0, defaults.string(forKey: Self.untilKey(newAccount))) })
            let kept = defaults.data(forKey: Self.sheetKey(newAccount))
            sheet = kept.flatMap { try? JSONDecoder().decode(CardSheetList.self, from: $0) }.map(CardSheetSearch.init)
            cardsMade = defaults.integer(forKey: Self.madeKey(newAccount))
        }
        if !force, let lastChecked, Date().timeIntervalSince(lastChecked) < Self.recheckAfter { return }
        if let inFlight {
            await inFlight.value
            return
        }
        let task = Task { await check(account: newAccount) }
        inFlight = task
        await task.value
        inFlight = nil
    }

    /// Mail read the same answer for its row: the doors follow it.
    func note(_ cards: HolidayCardsResponse, account noted: String?) {
        guard Self.keysOn, let noted, noted == account else { return }
        lastChecked = Date()
        apply(cards, account: noted)
    }

    /// Whether a card can go to this person: the send flow's own check
    /// (`GET /api/mailbox/cards/arrivals`: a person, not yourself, no block
    /// either way, and someone "Who it's for" finds by name). False while
    /// cards are closed or the answer can't be read.
    func canSend(to userId: String) async -> Bool {
        guard isOpen, let asking = account, !userId.isEmpty else { return false }
        if let known = recipients[userId], Date().timeIntervalSince(known.at) < Self.recheckAfter { return known.canSend }
        do {
            let _: HolidayCardArrivalsFor = try await APIClient.shared.request(HolidayCardEndpoints.arrivals(toUserId: userId))
            guard account == asking else { return false }
            recipients[userId] = (true, Date())
            return true
        } catch {
            guard account == asking else { return false }
            // A refusal (403 / 404) is an answer; anything else is asked again next time.
            switch error as? APIError {
            case .forbidden, .notFound, .clientError: recipients[userId] = (false, Date())
            default: break
            }
            return false
        }
    }

    /// A card's page says how many it keeps for `noted`.
    func noteCardsMade(_ count: Int, account noted: String) {
        defaults.set(count, forKey: Self.madeKey(noted))
        if noted == account, cardsMade != count { cardsMade = count }
    }

    /// Signed out: the count goes. False for an account that never opened a card's page, which has nothing else to forget.
    func forgetCardPages(account gone: String) -> Bool {
        let key = Self.madeKey(gone)
        guard defaults.object(forKey: key) != nil else { return false }
        defaults.removeObject(forKey: key)
        if gone == account, cardsMade != 0 { cardsMade = 0 }
        return true
    }

    /// Puts the side menu's row away until next Christmas's cards.
    func hideMenuRow() {
        defaults.set(season, forKey: Self.hiddenSeasonKey)
        menuRowHidden = true
    }

    /// Which Christmas the cards are for, as the server last said; before it has, the last one that came or is coming.
    private var season: String {
        if let said = defaults.string(forKey: Self.seasonKey) { return said }
        let day = Calendar.current.dateComponents([.year, .month], from: ChristmasClock.now)
        let year = day.year ?? 0
        return "christmas_\((day.month ?? 12) >= 7 ? year : year - 1)"
    }

    private func check(account checked: String) async {
        let answer: HolidayCardsResponse? = try? await APIClient.shared.request(HolidayCardEndpoints.cards())
        // An account switch while the check ran: its answer isn't this account's.
        guard account == checked, let answer else { return }
        lastChecked = Date()
        apply(answer, account: checked)
    }

    private func apply(_ cards: HolidayCardsResponse, account: String) {
        let open = cards.open
        if isOpen != open { isOpen = open }
        if christmasOver == cards.christmasOpen { christmasOver = !cards.christmasOpen }
        if !open { recipients = [:] }
        defaults.set(open, forKey: Self.key(account))
        if improved != cards.improved { improved = cards.improved }
        defaults.set(cards.improved, forKey: Self.improvedKey(account))
        if sheet?.sheet != cards.sheet {
            sheet = cards.sheet.map(CardSheetSearch.init)
            defaults.set(cards.sheet.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.sheetKey(account))
        }
        // Only thank-you cards open: their words, kept for the first frame after a relaunch.
        let thanks = cards.onlyThankYou.map { ($0.entry, $0.closesOn.map { "Until \(HolidayCardWords.monthDay($0))" }) }
            // Only the year-round photo card open (G5.3): its entry, and no last day.
            ?? cards.onlyEverydayPhoto.map { ($0.entry, nil) }
        showEntry(thanks)
        defaults.set("\(cards.holiday)_\(cards.year)", forKey: Self.seasonKey)
        let hidden = defaults.string(forKey: Self.hiddenSeasonKey) == season
        if menuRowHidden != hidden { menuRowHidden = hidden }
        defaults.set(thanks?.0, forKey: Self.entryKey(account))
        defaults.set(thanks?.1, forKey: Self.untilKey(account))
    }

    /// The thank-you entry's words and line, or nil for the Christmas ones.
    private func showEntry(_ thanks: (String, String?)?) {
        let title = thanks?.0 ?? Self.christmasEntry
        let until = thanks == nil ? Self.christmasUntil : thanks?.1
        if entryTitle != title { entryTitle = title }
        if entryUntil != until { entryUntil = until }
    }

    private static let seasonKey = "pantopus.holidayCards.season"
    private static let hiddenSeasonKey = "pantopus.holidayCards.menuRowHidden"

    private static func key(_ account: String) -> String {
        "pantopus.holidayCards.open.\(account)"
    }

    private static func improvedKey(_ account: String) -> String {
        "pantopus.holidayCards.improved.\(account)"
    }

    private static func sheetKey(_ account: String) -> String {
        "pantopus.holidayCards.sheet.\(account)"
    }

    private static func madeKey(_ account: String) -> String {
        "pantopus.holidayCards.made.\(account)"
    }

    private static func entryKey(_ account: String) -> String {
        "pantopus.holidayCards.entry.\(account)"
    }

    private static func untilKey(_ account: String) -> String {
        "pantopus.holidayCards.entryUntil.\(account)"
    }
}

// MARK: - The season's dates

/// The Mail tab wears the red envelope from November 1 through December 25,
/// on the device's clock (founder 2026-11-13: "make that right now").
func isChristmasMailSeason(_ now: Date, calendar: Calendar = .current) -> Bool {
    let day = calendar.dateComponents([.month, .day], from: now)
    return day.month == 11 || (day.month == 12 && (day.day ?? 32) <= 25)
}

/// Whole calendar days from today to December 25 of this year, on the
/// device's local date: 1 on Christmas Eve, 0 on the day, negative after.
func daysToChristmas(_ now: Date, calendar: Calendar = .current) -> Int {
    let today = calendar.startOfDay(for: now)
    let year = calendar.component(.year, from: now)
    guard let christmas = calendar.date(from: DateComponents(year: year, month: 12, day: 25)) else { return -1 }
    return calendar.dateComponents([.day], from: today, to: calendar.startOfDay(for: christmas)).day ?? -1
}

/// The date the season's doors are drawn for: the device's clock. A Debug
/// build can be moved to another day with `PANTOPUS_DEBUG_TODAY=YYYY-MM-DD`
/// (a launch argument `-PANTOPUS_DEBUG_TODAY 2026-12-26`, or the environment,
/// `SIMCTL_CHILD_PANTOPUS_DEBUG_TODAY` from `simctl launch`); the clock keeps
/// running from there. A Release build has no such override.
enum ChristmasClock {
    static var now: Date {
        #if DEBUG
        if let debugShift { return Date().addingTimeInterval(debugShift) }
        #endif
        return Date()
    }

    #if DEBUG
    /// How far the override moves today, read once at launch.
    private static let debugShift: TimeInterval? = {
        let process = ProcessInfo.processInfo
        let flag = "-PANTOPUS_DEBUG_TODAY"
        var raw = process.environment["PANTOPUS_DEBUG_TODAY"]
        if let index = process.arguments.firstIndex(of: flag), index + 1 < process.arguments.count {
            raw = process.arguments[index + 1]
        }
        guard let raw else { return nil }
        let parts = raw.split(separator: "-").compactMap { Int($0) }
        let calendar = Calendar.current
        guard parts.count == 3,
              let day = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])) else { return nil }
        return day.timeIntervalSince(calendar.startOfDay(for: Date()))
    }()
    #endif
}
