//
//  OrderReminderModel.swift
//  Pantopus
//
//  "Remind me to order this again" (docs/product/order-again-reminder/api.md) on the page of a picked-up order: what was
//  chosen, one change at a time, and the refusals. Every answer is the whole state, so the card shows what came back.
//  After a lost answer the very same request is sent again: the server takes it as one.
//

import Foundation
import Observation
import UIKit

@Observable
@MainActor
final class OrderReminderModel {
    struct Problem: Equatable {
        let words: String
        var canRetry = false
        /// The server's code, when it was the one that said no.
        var code: String?

        /// "Choose how often, a day, and an end within 90 days.": the end is what it is about.
        var isAboutEnd: Bool {
            code == "REMINDER_TERMS"
        }
    }

    struct Often: Identifiable {
        let days: Int
        let words: String
        var id: Int {
            days
        }
    }

    static let often = [
        Often(days: 7, words: "Every week"),
        Often(days: 14, words: "Every two weeks"),
        Often(days: 28, words: "Every four weeks")
    ]
    /// In the server's order: 1 is Monday.
    static let dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    static let again = "We couldn\u{2019}t do that right now. Please try again."

    let orderId: String
    /// Nil until it was read; a read that failed shows nothing of this.
    private(set) var answer: OrderReminderAnswer?
    private(set) var isChoosing = false
    // A refresh may update the card but must never authorize an older draft to overwrite it.
    private var editVersion: String?
    var every = 7 {
        didSet {
            if every != oldValue { edited() }
        }
    }

    var weekday = 1 {
        didSet {
            if weekday != oldValue { edited() }
        }
    }

    /// Nil: as late as it may be.
    var endsOn: String? {
        didSet {
            guard (endsOn ?? latestEnd) != (oldValue ?? latestEnd) else { return }
            edited()
            if problem?.isAboutEnd == true { problem = nil }
        }
    }

    private(set) var isBusy = false
    private(set) var problem: Problem? {
        didSet {
            if let problem { UIAccessibility.post(notification: .announcement, argument: problem.words) }
        }
    }

    /// "That was the last one."
    private(set) var ended = false
    /// The person's own reminders, shown with the refusal at five.
    private(set) var five: [OrderReminder] = []

    @ObservationIgnored private var lastTry: Endpoint?
    /// Counts the changes sent, so a read that started before one is dropped.
    @ObservationIgnored private var changes = 0
    @ObservationIgnored private var hasDay = false
    @ObservationIgnored private let api: APIClient

    init(orderId: String, api: APIClient = .shared) {
        self.orderId = orderId
        self.api = api
    }

    /// What the card shows: nothing unless the server says this order can have one.
    var shown: OrderReminderAnswer? {
        answer?.can == true && answer?.offer != nil ? answer : nil
    }

    var reminder: OrderReminder? {
        shown?.reminder
    }

    /// The day of the week they picked it up, where the shop is: the day they are likely to want again.
    func pickedUp(at completedAt: String?, zone: String?) {
        guard !hasDay else { return }
        hasDay = true
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone.flatMap(TimeZone.init(identifier:)) ?? .current
        let day = StorefrontTime.date(completedAt) ?? Date()
        // The calendar counts from Sunday, the server from Monday.
        weekday = (calendar.component(.weekday, from: day) + 5) % 7 + 1
    }

    func read() async {
        guard !isBusy else { return }
        let before = changes
        let now = try? await StorefrontAPI.send(
            OrderReminderEndpoints.read(orderId: orderId),
            as: OrderReminderAnswer.self,
            api: api
        )
        if let now, !isBusy, changes == before { answer = now }
    }

    // MARK: - Choosing

    func choose() {
        editVersion = answer?.version
        if let reminder {
            every = reminder.everyDays
            weekday = reminder.weekday
        }
        // Without one, the end starts as late as it may be again: an old one is often before the first date.
        endsOn = reminder?.endsOn
        problem = nil
        ended = false
        five = []
        isChoosing = true
    }

    func cancel() {
        isChoosing = false
        problem = nil
        five = []
    }

    /// Changing only the end keeps the date that comes next.
    private var keeps: Bool {
        reminder.map { $0.everyDays == every && $0.weekday == weekday } ?? false
    }

    /// The first date this choice gives; nil where a paused one keeps its own.
    var firstDate: String? {
        keeps ? reminder?.nextOn : shown?.offer?.firstOn[String(every)]?[String(weekday)]
    }

    /// The earliest end the picker offers: the first date of this choice, also for a paused one.
    var earliestEnd: String? {
        firstDate ?? shown?.offer?.firstOn[String(every)]?[String(weekday)]
    }

    var latestEnd: String {
        shown?.offer?.latestEnd ?? ""
    }

    var chosenEnd: String {
        endsOn ?? latestEnd
    }

    /// Under the choice: when the first notice would come.
    var firstLine: String {
        guard reminder?.isPaused != true, let firstDate else { return "It stays paused until you resume it." }
        return "\(keeps ? "Next" : "First") notice: \(OrderReminderDay.said(firstDate))"
    }

    // MARK: - Changing

    /// "Try again" sends what was asked before, so it goes once the choice is another.
    private func edited() {
        if problem?.canRetry == true { problem = nil }
    }

    func remind() async {
        let choice = OrderReminderChoice(everyDays: every, weekday: weekday, endsOn: chosenEnd, version: editVersion)
        await act(OrderReminderEndpoints.set(orderId: orderId, choice: choice))
    }

    func skip() async {
        guard let next = reminder?.nextOn else { return }
        await act(OrderReminderEndpoints.skip(orderId: orderId, nextOn: next))
    }

    func pause() async {
        await act(OrderReminderEndpoints.pause(orderId: orderId))
    }

    func resume() async {
        await act(OrderReminderEndpoints.resume(orderId: orderId))
    }

    func end() async {
        await act(OrderReminderEndpoints.end(orderId: orderId))
    }

    /// "Try again": the very same request.
    func tryAgain() async {
        if let lastTry { await act(lastTry) }
    }

    private func act(_ endpoint: Endpoint) async {
        guard !isBusy else { return }
        isBusy = true
        changes += 1
        problem = nil
        ended = false
        five = []
        lastTry = endpoint
        do {
            let now: OrderReminderAnswer = try await StorefrontAPI.send(endpoint, api: api)
            answer = now
            isChoosing = false
            ended = now.ended
            isBusy = false
        } catch {
            isBusy = false
            await refused(error as? StorefrontFailure)
        }
    }

    private func refused(_ failure: StorefrontFailure?) async {
        guard let refusal = failure?.refusal, refusal.status < 500, refusal.status != 408 else {
            problem = Problem(words: Self.again, canRetry: true)
            return
        }
        if refusal.status == 404 {
            // The order isn't theirs to see any more: nothing of this stays unless a read says so.
            answer = nil
            isChoosing = false
            await read()
            return
        }
        // Changed somewhere else: show how it stands, and keep what was chosen.
        if let now = refusal.details?.reminderNow {
            answer = now
            if isChoosing, refusal.code == "REMINDER_CHANGED" { editVersion = now.version }
        }
        problem = Problem(words: refusal.message ?? Self.again, code: refusal.code)
        if refusal.code == "REMINDER_LIMIT" {
            let list = try? await StorefrontAPI.send(OrderReminderEndpoints.list, as: OrderReminderList.self, api: api)
            // Not if they have closed the choice meanwhile: the list never stands without its refusal.
            if problem?.code == "REMINDER_LIMIT" { five = list?.reminders ?? [] }
        }
    }
}

/// A plain day (`YYYY-MM-DD`): never turned into a time of day, so it is read and written in UTC.
enum OrderReminderDay {
    static let zone = TimeZone(identifier: "UTC") ?? .gmt

    static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar
    }

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = zone
        formatter.dateFormat = format
        return formatter
    }

    static func date(_ day: String) -> Date? {
        formatter("yyyy-MM-dd").date(from: day)
    }

    static func day(_ date: Date) -> String {
        formatter("yyyy-MM-dd").string(from: date)
    }

    /// "Friday, January 8, 2027", as the server's own lines say it.
    static func said(_ day: String) -> String {
        date(day).map { formatter("EEEE, MMMM d, yyyy").string(from: $0) } ?? day
    }
}
