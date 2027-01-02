//
//  CrewDayHomeModel.swift
//  Pantopus
//
//  One home for its crew: what it needs, its private conversation, and every step of its visit.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayHomeModel {
    /// The steps that ask for more than a press.
    enum Step: String, Identifiable {
        case quote, decline, release, newTime = "new_time", onTheWay = "on_the_way", cantGetIn = "cant_get_in"
        /// One more photo while a price is worked out, and a home that asks for another day.
        case askPhoto = "ask_photo", agreeDate = "agree_date", keepDate = "keep_date"

        var id: String {
            rawValue
        }
    }

    /// What lies over the page.
    enum Sheet: Hashable, Identifiable {
        case step(Step)
        /// "Report the work done". What it makes is kept on this phone and sent from there (`CrewDayReports`).
        case finish
        /// "What's the problem?"
        case problem
        /// Extra work, with its price for the household or without one for a manager.
        case extra(prices: Bool, suggestion: CrewDayPackageFit? = nil)
        case scope
        /// "What was done?", on stopped work.
        case stopReport
        /// Damage that was there before the crew came.
        case damage
        /// The crew's answer to a report.
        case answer(CrewDayCaseStep)
        /// "Take this photo out?", of the work report or of a return visit's.
        case takeOut(CrewDayPhotoReview)

        var id: Self {
            self
        }
    }

    let homeId: String
    let workStart = CrewDayWorkStart()
    private(set) var phase = CrewDayPhase<CrewDayHomePageDTO>.loading
    private(set) var busy: String?
    let calendarReview = CrewDayCalendarReview()
    var problem: String?
    /// The code of the last refusal, where more than its words helps.
    private(set) var problemCode: String?
    /// What the server says is left to do about it: `new_time` or `release`.
    private(set) var problemNext: String?
    var toast: ToastMessage?
    var sheet: Sheet?
    private var readNumber = 0
    private let openedFor = CrewDayReports.shared.asked
    private var session: Int {
        openedFor.session
    }

    private(set) var photoReader: CrewDayAsked?
    private(set) var needsReplacement: [CrewDayPhotoReport: Set<String>] = [:]
    /// What the page was opened for comes up by itself, once.
    private var opening: CrewDayHomeOpening?

    init(homeId: String, opens: CrewDayHomeOpening?) {
        self.homeId = homeId
        opening = opens
    }

    var page: CrewDayHomePageDTO? {
        guard let home = phase.value, canShow(home) else { return nil }
        return home
    }

    private func canShow(_ home: CrewDayHomePageDTO) -> Bool {
        home.id == homeId && CrewDayReports.shared.mayWork(on: home.day.id, since: openedFor)
    }

    func load() async {
        _ = await readHome()
    }

    /// A cached page can stay visible through a bad connection, but can't authorize an irreversible photo change.
    private func readHome(forPhoto: Bool = false) async -> Bool {
        guard busy == nil, session == CrewDayReports.shared.asked.session else { return false }
        readNumber += 1
        let number = readNumber
        let session = session
        do {
            let answer: CrewDayHomeAnswer = try await CrewDayReports.shared.current {
                try await APIClient.shared.request(CrewDayCrewEndpoints.read(home: homeId), expectedSessionGeneration: session)
            }
            guard number == readNumber, busy == nil, session == CrewDayReports.shared.asked.session else { return false }
            guard !Task.isCancelled else { throw CancellationError() }
            guard answer.home.id == homeId, !homeId.isEmpty else { throw APIError.notFound }
            guard canShow(answer.home) else {
                clearPage()
                return false
            }
            CrewDayReports.shared.heard(manager: answer.home.home.managerPhone, dayId: answer.home.day.id)
            let before = page?.home.state
            phase = .loaded(answer.home)
            CrewDayReports.shared.follow([answer.home.home])
            let reader = CrewDayReports.shared.asked
            photoReader = reader.account == nil || answer.home.photoOut == nil ? nil : reader
            needsReplacement = needsReplacement.filter { $0.key.reader == photoReader && $0.key.matches(answer.home) }
            if case let .takeOut(review) = sheet, photoReader != review.report.reader || !review.matches(answer.home) {
                forgetPhotoReview()
                toast = ToastMessage(text: "The report changed. Check the photos again.")
            }
            // The household answered: the route beside this page reads again too.
            if let before, before != answer.home.home.state {
                NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            }
        } catch {
            guard !denied(error), number == readNumber, busy == nil, session == CrewDayReports.shared.asked.session else { return false }
            let wasReviewing = isReviewingPhoto
            forgetPhotoReview()
            if error is CancellationError { return false }
            if forPhoto || wasReviewing { toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error) }
            phase = .after(error, showing: phase)
            return false
        }
        if let asked = opening, let page {
            opening = nil
            start(asked, on: page)
        }
        return true
    }

    /// Only what the server still offers for this home.
    func start(_ asked: CrewDayHomeOpening, on page: CrewDayHomePageDTO) {
        let steps: [CrewDayHomeOpening: String] = [
            .report: "done", .cantGetIn: "cant_get_in", .newTime: "new_time", .release: "release", .stopReport: "stop_report"
        ]
        sheet = nil
        if asked == .damage, page.home.offers("stop") { return open(.damage) }
        // Extra work is priced by whoever may, and told to them by everybody else.
        let keys = asked == .extra ? ["extra", "extra_note"] : [steps[asked]].compactMap { $0 }
        guard let key = keys.first(where: { key in page.home.actions.contains { $0.key == key } }) else { return }
        perform(key)?()
    }

    func open(_ next: Step) {
        problem = nil
        sheet = .step(next)
    }

    func open(_ next: CrewDayCaseStep) {
        problem = nil
        sheet = .answer(next)
    }

    func openExtra(prices: Bool) {
        open(.extra(prices: prices))
    }

    func open(_ next: Sheet) {
        problem = nil
        sheet = next
    }

    func close() {
        sheet = nil
    }

    /// `said` where the words depend on what the server made of it.
    func run(
        _ key: String,
        _ endpoint: Endpoint,
        done: String? = nil,
        said: (@MainActor (CrewDayHomePageDTO) -> String)? = nil
    ) async {
        guard busy == nil, let before = page, session == CrewDayReports.shared.asked.session else { return }
        readNumber += 1
        let number = readNumber
        busy = key
        problem = nil
        problemCode = nil
        defer { busy = nil }
        do {
            let answer: CrewDayHomeAnswer = try await calendarReview.request(endpoint)
            guard number == readNumber, session == CrewDayReports.shared.asked.session else { return }
            guard answer.home.id == homeId else { throw APIError.notFound }
            guard canShow(answer.home), page != nil else { throw CancellationError() }
            phase = .loaded(answer.home)
            CrewDayReports.shared.follow([answer.home.home])
            sheet = nil
            if let words = said?(answer.home) ?? done { toast = ToastMessage(text: words, kind: .success) }
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            guard !denied(error), number == readNumber else { return }
            problemCode = CrewDayErrors.code(error)
            problemNext = CrewDayErrors.next(error)
            // Outside its hours the home was asked instead: nothing went wrong, and it answers by itself.
            if problemCode == "HOME_ASKED" {
                sheet = nil
                toast = ToastMessage(text: CrewDayErrors.message(error), kind: .neutral)
                NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            } else {
                problem = CrewDayErrors.message(error)
            }
            if ["CHANGED", "HOME_ASKED", "ASK_CLOSED", "ALREADY_ASKED", "NOT_ASKABLE", "TIME_TAKEN"]
                .contains(problemCode) {
                Task { await self.load() }
            } else if CrewDayErrors.leavesOpen(error) {
                Task { await self.lookAfter(key, since: before) }
            }
        }
    }

    /// The step may have arrived although its answer didn't: then its sheet closes, and the page says the rest.
    private func lookAfter(_ key: String, since before: CrewDayHomePageDTO) async {
        let (said, asked) = (problem, sheet)
        await load()
        guard busy == nil, let said, problem == said, sheet == asked, let page, CrewDayArrived.home(key, before, page) else { return }
        problem = nil
        sheet = nil
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }

    /// Answers what went wrong, or nil.
    func send(_ text: String) async -> String? {
        guard busy == nil, page != nil, session == CrewDayReports.shared.asked.session else { return "Check the home again." }
        readNumber += 1
        let number = readNumber
        busy = "message"
        defer { busy = nil }
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(
                CrewDayCrewEndpoints.message(home: homeId, text: text), expectedSessionGeneration: session
            )
            guard number == readNumber, session == CrewDayReports.shared.asked.session else { throw CancellationError() }
            guard answer.home.id == homeId else { throw APIError.notFound }
            guard canShow(answer.home), page != nil else { throw CancellationError() }
            phase = .loaded(answer.home)
            CrewDayReports.shared.follow([answer.home.home])
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return nil
        } catch {
            _ = denied(error)
            return CrewDayErrors.message(error)
        }
    }

    /// What an action of the server's does here; nil for one this app doesn't know, which is left out.
    func perform(_ key: String) -> (@MainActor () -> Void)? {
        if let step = Step(rawValue: key) { return { self.open(step) } }
        switch key {
        case "done": return { self.sheet = .finish }
        case "extra", "extra_note": return { self.openExtra(prices: key == "extra") }
        case "start":
            return {
                guard let home = self.page?.home,
                      let endpoint = self.workStart.request(home, while: { self.page?.home == home && self.sheet == nil }) else { return }
                Task { await self.run(key, endpoint) }
            }
        case "withdraw_extra": return { Task { await self.run(key, CrewDayCrewEndpoints.withdrawExtra(home: self.homeId)) } }
        case "ask_address":
            return {
                Task { await self.run(key, CrewDayCrewEndpoints.ask(home: self.homeId, kind: "address"), done: "Asked. They decide.") }
            }
        case "stop_report": return { self.open(.stopReport) }
        default:
            // "stop" is the red button's, which asks why first.
            guard let tap = CrewDayTap(key) else { return nil }
            return { Task { await self.run(key, tap.endpoint(home: self.homeId), done: tap.said) } }
        }
    }

    /// Tells a home when to expect the crew: from then, for half an hour.
    static func onTheWay(home id: String, minutes: Int) -> Endpoint {
        let from = Date().addingTimeInterval(TimeInterval(minutes * 60))
        return CrewDayCrewEndpoints.onTheWay(home: id, from: from, to: from.addingTimeInterval(30 * 60))
    }
}

extension CrewDayHomeModel {
    private func denied(_ error: any Error) -> Bool {
        guard CrewDayErrors.deniesAccess(error) else { return false }
        clearPage()
        if session == CrewDayReports.shared.asked.session { CrewDayReports.shared.lost(home: homeId) }
        phase = .after(error, showing: .loading)
        return true
    }

    /// For what a sheet over this page sends by itself: a refusal takes the home away, also when no read follows.
    /// A 404 can be about one thing in it, like a photo somebody took out meanwhile. Then the home's own read decides, and
    /// without an answer nothing of it stays on screen. True: it closed.
    @discardableResult
    func heardNo(_ error: any Error) async -> Bool {
        guard CrewDayErrors.deniesAccess(error), page != nil else { return page == nil }
        guard CrewDayErrors.isGone(error) else { return denied(error) }
        if await readHome() { return false }
        if page != nil {
            // Nobody said that the home is gone, so what is kept for it stays. The page waits for an answer without its contents.
            clearPage()
            phase = .failed("We couldn't check this home. Check your connection and try again.")
        }
        return true
    }

    /// What a package's questions say of this home. It saves nothing. Nil where the page went on meanwhile.
    func check(_ package: CrewDayPackageDTO, _ answers: CrewDayFit) async throws -> CrewDayPackageFit? {
        do {
            let found: CrewDayPackageFit = try await APIClient.shared.request(
                CrewDayCrewEndpoints.scope(home: homeId, answers: answers), expectedSessionGeneration: session
            )
            return !Task.isCancelled && sheet == .scope && page?.home.package == package ? found : nil
        } catch {
            if await heardNo(error) { return nil }
            throw error
        }
    }

    func closeIfAffected(_ refusal: CrewDayAccessLoss) {
        switch refusal {
        case let .day(id), let .route(id): guard phase.value?.day.id == id else { return }
        case let .home(id): guard homeId == id else { return }
        }
        clearPage()
    }

    func clearPage() {
        forgetPhotoReview()
        workStart.moved()
        toast = nil
        phase = .gone
        needsReplacement.removeAll()
        sheet = nil
        problem = nil
        opening = nil
        calendarReview.answer(false)
    }

    private var isReviewingPhoto: Bool {
        if case .takeOut = sheet { return true }
        return false
    }

    func forgetPhotoReview() {
        readNumber += 1
        photoReader = nil
        if isReviewingPhoto { close() }
    }

    func checkPhotoReader() {
        guard let photoReader, photoReader != CrewDayReports.shared.asked else { return }
        needsReplacement.removeAll()
        forgetPhotoReview()
    }

    func reviewPhoto(_ review: CrewDayPhotoReview) async {
        let reader = review.report.reader
        guard sheet == nil, photoReader == reader, reader == CrewDayReports.shared.asked,
              let page, review.matches(page) else { return }
        guard await readHome(forPhoto: true), sheet == nil, !Task.isCancelled, reader == CrewDayReports.shared.asked else { return }
        guard photoReader == reader, let fresh = self.page, review.matches(fresh) else {
            toast = ToastMessage(text: "The report changed. Check the photos again.")
            return
        }
        open(.takeOut(review))
    }

    /// Closing while checking, changing account or losing this home cancels the tap, including a delayed dispatch.
    func takeOut(_ review: CrewDayPhotoReview, tray: CrewDayPhotoTray) async {
        let reader = review.report.reader
        guard reader == photoReader, sheet == .takeOut(review), review.accepts(tray),
              reader == CrewDayReports.shared.asked else { return }
        let replacement = tray.paths.first
        guard await readHome(forPhoto: true), busy == nil else { return }
        let stillHere: @MainActor @Sendable () -> Bool = {
            self.sheet == .takeOut(review) && reader == CrewDayReports.shared.asked && self.photoReader == reader
                && self.page.map(review.matches) == true && tray.paths.first == replacement && review.accepts(tray)
        }
        guard stillHere(), !Task.isCancelled else { return }
        busy = "photo_out"
        defer { busy = nil }
        let endpoint = CrewDayCrewEndpoints.takeOutPhoto(home: homeId, path: review.photo.path, instead: replacement) {
            guard stillHere(), !Task.isCancelled else { throw CancellationError() }
        }
        do {
            let answer: CrewDayHomeAnswer = try await APIClient.shared.request(endpoint, expectedSessionGeneration: reader.session)
            guard stillHere() else { return }
            guard answer.home.id == homeId, answer.home.day.id == review.report.dayId else { throw CancellationError() }
            needsReplacement.removeValue(forKey: review.report)
            forgetPhotoReview()
            phase = .loaded(answer.home)
            CrewDayReports.shared.follow([answer.home.home])
            toast = ToastMessage(text: "Photo taken out.", kind: .success)
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            if CrewDayErrors.isGone(error) {
                // The photo, or the home: the read says which.
                forgetPhotoReview()
                Task {
                    guard await !self.heardNo(error) else { return }
                    self.toast = ToastMessage(text: "That photo isn't in the report any more.", kind: .error)
                }
                return
            }
            guard !denied(error), stillHere() else { return }
            // A listed survivor might no longer be readable. A new review must then include a replacement.
            if CrewDayErrors.code(error) == "LAST_PHOTO" {
                needsReplacement[review.report, default: []].insert(review.photo.path)
            }
            // PHOTO_GONE and every other refusal discard this tray. Never resend an uncertain request.
            forgetPhotoReview()
            toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
            Task { await self.load() }
        }
    }
}

extension CrewDayHomeDTO {
    /// The server offers this step here now.
    func offers(_ step: String) -> Bool {
        actions.contains { $0.key == step }
    }
}

/// A step that a tap does, with nothing to write, and what is said after it.
enum CrewDayTap: String {
    case here, skip, accessRestored = "access_restored", resume

    init?(_ key: String) {
        self.init(rawValue: key)
    }

    var said: String {
        switch self {
        case .here: "They know you're here."
        case .skip: "Skipped for now. It's last on today's route."
        case .accessRestored: "You can go back in."
        case .resume: "Work goes on."
        }
    }

    func endpoint(home id: String) -> Endpoint {
        switch self {
        case .here: CrewDayStopEndpoints.here(home: id)
        case .skip: CrewDayStopEndpoints.skip(home: id)
        case .accessRestored: CrewDayStopEndpoints.accessRestored(home: id)
        case .resume: CrewDayStopEndpoints.resume(home: id)
        }
    }
}

/// Starting a visit still belongs to the same tap if the session or calendar check took time.
@MainActor
final class CrewDayWorkStart {
    private var appearance: UUID?

    func show() {
        appearance = UUID()
    }

    func leave() {
        appearance = nil
    }

    func moved() {
        if appearance != nil { show() }
    }

    func request(_ home: CrewDayHomeDTO, while matches: @escaping @MainActor @Sendable () -> Bool) -> Endpoint? {
        let reader = CrewDayReports.shared.asked
        let away = CrewDayAway.count()
        guard let appearance, reader.account != nil, home.offers("start"), matches() else { return nil }
        return CrewDayCrewEndpoints.start(home: home.id) {
            guard !Task.isCancelled, appearance == self.appearance, away == CrewDayAway.count(),
                  reader == CrewDayReports.shared.asked, !CrewDayReports.shared.stops.waits(home.id),
                  matches() else { throw CancellationError() }
        }
    }
}
