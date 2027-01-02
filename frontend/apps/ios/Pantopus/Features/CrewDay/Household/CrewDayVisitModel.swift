//
//  CrewDayVisitModel.swift
//  Pantopus
//
//  One household's visit: what the server says of it, and each step the household takes. Every step answers with the
//  page as it stands after it.
//

import Foundation
import Observation

/// Another account, even when reopening the same route, needs its own private read and new consent.
struct CrewDayVisitIdentity: Hashable {
    let visitId: String
    let session: Int
    private let userId: String?

    @MainActor
    init(_ visitId: String) {
        self.visitId = visitId
        session = AuthManager.shared.requestSessionGeneration
        if case let .signedIn(user) = AuthManager.shared.state { userId = user.id } else { userId = nil }
    }

    @MainActor var isCurrent: Bool {
        userId?.isEmpty == false && self == Self(visitId)
    }
}

@Observable
@MainActor
final class CrewDayVisitModel {
    enum Sheet: String, Identifiable {
        case reserve, card, details, access, dates, report, leave, dropDates, calendar, appeal, anotherDay

        var id: String {
            rawValue
        }
    }

    let id: String
    let identity: CrewDayVisitIdentity
    var bankIsOld = false
    private(set) var phase = CrewDayPhase<CrewDayVisitDTO>.loading
    /// The step on its way.
    private(set) var busy: String?
    var problem: String?
    /// The card said no to the extra alone: another one can be tried until the time to answer is up.
    private(set) var extraNeedsCard = false
    var toast: ToastMessage?
    var sheet: Sheet? {
        didSet {
            if oldValue != sheet, oldValue == .reserve || oldValue == .card { card.forget() }
        }
    }

    /// Counts the steps that changed where the visit stands: the page goes back to its top, which says so.
    var stepped = 0
    let card = CrewDayCardFlow()
    let moving = CrewDayMoving()
    /// A tap that takes money without a clear answer (`unsure`), and the server's own sentence for it or what the last look brought.
    var pending: CrewDayUnsure?
    var pendingWords: String?
    /// The bank's approval whose number the server closed and allows once more: the next press may take money, and says so.
    var asksOnceMore: UUID?
    /// The tap that is on its way.
    @ObservationIgnored var noted: CrewDayUnsure? {
        didSet { CrewDayUnsure.went(oldValue, noted) }
    }

    /// What the last answer said of its tap.
    @ObservationIgnored var came: CrewDayTryDTO?
    /// Counts the taps and what they brought: a visit asked for before one of them is older than it.
    @ObservationIgnored var turn = 0
    /// The same words as `visit.firstPayment`, from the refusal of a card that came after the visit was paid.
    var firstPaid: String?
    /// What the card sheet asks for: the terms as they were when it opened, and others only after the server refused these.
    var cardTerms = CrewDayCardTerms()
    /// The reservation opens by itself once, right after a price was asked for.
    private var opensReview: Bool

    init(id: String, reviews: Bool) {
        self.id = id
        identity = CrewDayVisitIdentity(id)
        opensReview = reviews
        pending = CrewDayUnsure.kept(for: id)
    }

    var visit: CrewDayVisitDTO? {
        phase.value
    }

    /// A step is on its way, or the person is deciding on what the page said: it doesn't change under them.
    private var isWorking: Bool {
        busy != nil || cardTerms.isReading || card.isWorking || sheet == .reserve || sheet == .card
    }

    func load() async {
        guard !isWorking else { return }
        catchUp()
        guard await read(opening: true) else { return }
        await settleQuietly { isWorking }
        if opensReview, let visit {
            opensReview = false
            if visit.canReserve { open(.reserve) }
        }
    }

    /// Only a new visit read started after a refusal can restore the private page.
    private func read(opening: Bool = false) async -> Bool {
        guard identity.isCurrent, opening || visit != nil else { return false }
        turn += 1
        let asked = turn
        do {
            let answer: CrewDayVisitAnswer = try await APIClient.shared.request(
                CrewDayEndpoints.read(visit: id, fresh: true), expectedSessionGeneration: identity.session
            )
            guard asked == turn, !Task.isCancelled, !opening || !isWorking else { return false }
            show(answer.booking, opening: opening)
            return visit != nil
        } catch is CancellationError {
            return false
        } catch {
            guard !denied(error), asked == turn, identity.isCurrent else { return false }
            bankIsOld = true
            phase = .after(error, showing: phase)
            return false
        }
    }

    /// Discard the old card and terms. A paid or held visit is no proof about this particular setup.
    func readCardStatus() async {
        clearVisit()
        toast = nil
        phase = .loading
        guard await read(opening: true) else { return }
        let requested = turn
        let mark = pending
        await settleQuietly()
        guard requested == turn, identity.isCurrent, visit?.id == id else { return }
        if unsure == nil { problem = wordsOnceRead(mark) }
        stepped += 1
    }

    func refreshBank() async {
        _ = await read()
    }

    func show(_ visit: CrewDayVisitDTO, opening: Bool = false) {
        guard opening || self.visit != nil else { return }
        guard identity.isCurrent, visit.id == id else { return clearVisit() }
        // Whatever kept it from being paid is over.
        if visit.status == "paid", self.visit?.status != "paid" { (problem, caseProblem) = (nil, nil) }
        // The bank has said yes since: what was said of the press before is old.
        if visit.paymentApproved == true, self.visit?.paymentApproved != true { problem = nil }
        // What was said about moving is over once the visit is on another day.
        if let before = self.visit?.visit.date, before != visit.visit.date { moving.problem = nil }
        // The extra work is closed: nothing offers another card for it, nor says so.
        if extraNeedsCard, visit.extra == nil { (problem, extraNeedsCard) = (nil, false) }
        phase = .loaded(visit)
        bankIsOld = false
        termsAreOld = false
        // Somebody else in the home answered meanwhile: a sheet with nothing left to ask closes, and the page says the rest.
        if let sheet, sheet.isAnswered(in: visit) { settled(sheet, in: visit) }
        clearUnsure(visit)
        // Another window may have a tap of its own on its way.
        if pending == nil, noted == nil { pending = CrewDayUnsure.kept(for: id) }
    }

    /// A look at the visit that the person asked for: nothing else is pressed meanwhile.
    func checking(_ look: () async -> Void) async {
        busy = "check"
        turn += 1
        defer { busy = nil }
        await look()
    }

    /// The question whose answer was refused last: the reason stands with it.
    private(set) var failedAsk: String?
    /// What went wrong with an answer to a report: it stands with the report's own buttons, not at the foot of the page.
    private(set) var caseProblem: String?
    /// The card said no to another day: a different one can be used, and the same yes given again.
    private(set) var askNeedsCard = false
    /// What the page said when "Ask for another day" was opened: the sheet stays while the page reads itself again.
    private(set) var mayAskDate: CrewDayCanAskDateDTO?

    /// A yes was refused because something changed, and what stands now couldn't be read: no button goes with the old terms.
    var termsAreOld = false

    /// The last step was refused for what was left out: an older server wants a report's words with it.
    @ObservationIgnored private var wantsWordsFirst = false

    /// Nothing is on its way, neither a step nor a card: its answer would come into a sheet opened meanwhile.
    var isFree: Bool {
        busy == nil && !card.isWorking
    }

    func open(_ next: Sheet) {
        guard visit != nil, identity.isCurrent else { return }
        if next == .card {
            guard isFree, mayUseAnotherCard else { return }
            cardTerms = CrewDayCardTerms(visit)
        }
        (problem, caseProblem) = (nil, nil)
        card.problem = nil
        // Another opening is for another card: one saved before is never used without asking.
        card.forget()
        sheet = next
    }

    func close() {
        sheet = nil
    }

    /// Runs one step and shows what the server answered.
    @discardableResult
    func run(_ key: String, _ endpoint: Endpoint, done: String? = nil, isFree costsNothing: Bool = false) async -> Bool {
        let pays = !costsNothing && CrewDayUnsure.notes(key, visit)
        // Only a yes to a lower price follows an older tap, and only one its bank has answered for.
        let older = key == "case_accept" && unsure?.bankAnswered == true ? unsure?.id : nil
        guard mayRun(key), !pays || unsure == nil || older != nil else { return false }
        let before = visit
        turn += 1
        busy = key
        (problem, caseProblem) = (nil, nil)
        failedAsk = nil
        askNeedsCard = false
        wantsWordsFirst = false
        defer { busy = nil }
        do {
            let answer: CrewDayVisitAnswer = try await APIClient.shared.request(
                pays ? noted(key, endpoint, after: older) : endpoint, expectedSessionGeneration: identity.session
            )
            if pays, leavesOpen(answer.attempt) {
                await lost(nil, says: answer.attempt?.text)
                return false
            }
            if pays {
                came = answer.attempt
                ended(answer.attempt)
            }
            // A question that was just asked or answered stands at the top too.
            if answer.booking.state != visit?.state || answer.booking.asks != visit?.asks { stepped += 1 }
            // It was heard, and the card or the bank said no all the same: then that is what the page says.
            took(answer.booking, done: pays && answer.attempt?.text != nil ? nil : done)
            if pays { problem = words(of: answer.attempt) }
            return true
        } catch {
            let closed = denied(error)
            if pays, leavesOpen(error) {
                await lost(error)
                return false
            }
            if pays { refused(error) }
            if closed { return false }
            problem = CrewDayErrors.message(error)
            if case .clientError(status: 422, _) = error as? APIError { wantsWordsFirst = true }
            let code = CrewDayErrors.code(error) ?? ""
            extraNeedsCard = code == "EXTRA_CARD_FAILED"
            askNeedsCard = code == "CARD_DECLINED" && key == "yes"
            let hasArrived = await lookAfter(key, error, pays: pays, since: before)
            if pays, unsure != nil { sheet = nil }
            return hasArrived
        }
    }

    /// What the page showed isn't so any more: it reads again under the reason.
    static let changed: Set<String> = [
        "CHANGED", "QUOTE_CHANGED", "DEADLINE_PASSED", "QUOTE_EXPIRED", "EXTRA_EXPIRED", "EXTRA_NO_TIME", "EXTRA_CLOSED",
        "ASK_CLOSED", "TIME_TAKEN", "NOT_ASKABLE", "ALREADY_ASKED", "OFFER_CLOSED", "NO_OPEN_PROBLEM", "NOTHING_DECIDED",
        "NO_PROPOSAL",
        "ALREADY_APPEALED",
        "NOTHING_TO_PAY", "REVIEW_PAYMENT", "HOLD_CHANGING",
        "CARD_DECLINED", "BANK_SILENT"
    ]

    /// One press pauses the charge; what is wrong is asked after. A server that wants the words first still gets them first.
    func pauseAndReport() async {
        guard visit?.status == "done", visit?.problem?.status != "open" else { return open(.report) }
        let isPaused = await run("report", CrewDayEndpoints.pause(visit: id))
        // Not paused: the page says why, and nothing claims that the charge waits.
        if isPaused || wantsWordsFirst { open(.report) }
    }

    /// The household's answer to what the crew offers: `accept`, `decline` or `help`.
    /// `shown` is the sentence that stood beside a yes, where it asks the card anew.
    func answer(_ offer: CrewDayProblemDTO.Offer?, _ answer: String, shown: CrewDayPayDTO? = nil) async {
        let costsNothing = answer != "accept" || costsNothing(offer, shown)
        await runOnCase(
            "case_\(answer)",
            CrewDayEndpoints.answerOffer(visit: id, offer: offer, answer: answer, shown: shown),
            isFree: costsNothing
        )
    }

    /// A step on a report: what went wrong is said beside its button, as the page's other steps stand far below it.
    private func runOnCase(_ key: String, _ endpoint: Endpoint, done: String? = nil, isFree costsNothing: Bool = false) async {
        await run(key, endpoint, done: done, isFree: costsNothing)
        if let problem, visit?.problem?.can != nil { (caseProblem, self.problem) = (problem, nil) }
    }

    func askForAnotherDay() {
        mayAskDate = visit?.canAskDate
        open(.anotherDay)
    }

    /// An answer to what is asked, or the household's own question taken back. A yes goes with the card and the sum beside it.
    func answer(_ ask: CrewDayAskDTO, _ answer: String) async {
        let endpoint = answer == "end"
            ? CrewDayEndpoints.endAsk(visit: id, ask: ask.id)
            : CrewDayEndpoints.answerAsk(visit: id, .init(ask, answer: answer, shown: ask.asksCard ? visit?.yes?.date : nil))
        if await !run(answer, endpoint, isFree: !ask.asksCard) { failedAsk = ask.id }
    }

    /// A photo that comes the usual way answers the crew too.
    func sendPhotos(_ paths: [String], for ask: CrewDayAskDTO) async {
        let had = Set((visit?.request?.photos ?? []).compactMap(\.path))
        let done = Set(paths).isSubset(of: had) ? "Removed, for the crew too." : "Sent to the crew."
        if await !run("photos", CrewDayEndpoints.photos(visit: id, paths: paths), done: done) { failedAsk = ask.id }
    }

    /// Approves a payment that waits: this sum, on this card, as the page said it.
    func pay(_ shown: CrewDayPayDTO) async {
        guard isFree, unsure == nil, visit?.payBeside("pay") == shown else { return }
        busy = "pay"
        (problem, caseProblem) = (nil, nil)
        card.problem = nil
        defer { busy = nil }
        do {
            let away = CrewDayAway.count()
            let answer = try await told(APIClient.shared.request(noted("pay", CrewDayEndpoints.pay(visit: id, shown: shown))))
            let booking = try await card.finish(answer, visitId: id, bank: bank("pay"), since: away)
            // A server without numbers says nothing of what the bank just allowed.
            if came == nil, card.bankSaidYes, booking.status == "payment_failed" { return await lost(nil) }
            ended(came)
            stepped += 1
            took(booking, done: nil)
            // The bank's own approval may have failed: its words stand over what the visit says now, else the server's.
            problem = afterBank(card.problem) ?? words(of: came)
        } catch {
            _ = denied(error)
            if leavesOpen(error) { return await lost(error) }
            refused(error)
            problem = CrewDayErrors.message(error)
            if await readAgain(), error is CrewDayNotStarted { problem = afterBank(problem) }
            if visit?.status == "paid" || problem?.isEmpty == true { problem = nil }
        }
    }

    /// The report was a mistake: the charge goes on, with the time to look it had left.
    func takeBackReport() async {
        await runOnCase("case_withdraw", CrewDayEndpoints.takeBackProblem(visit: id), done: "Taken back. Your time to look goes on.")
    }

    /// Approves the extra with another card, for the extra alone: the first hold stays as it is.
    func approveExtraWithAnotherCard() async {
        guard let extra = visit?.extra, isFree, unsure == nil else { return }
        let visitId = id
        (problem, caseProblem) = (nil, nil)
        let wanted = { @MainActor in self.visit?.id == visitId && self.visit?.extra == extra && self.sheet == nil }
        let booking = await card.run(visitId: visitId, isWanted: wanted, bank: bank("approve_extra")) { setupId in
            let tap = CrewDayEndpoints.answerExtra(visit: visitId, extra: extra, approve: true, setupIntentId: setupId)
            return try await self.told(APIClient.shared.request(self.noted("approve_extra", tap)))
        }
        if let error = card.lastError {
            _ = denied(error)
            if leavesOpen(error) { return await lost(error) }
            refused(error)
        } else { ended(came) }
        if let booking {
            extraNeedsCard = false
            stepped += 1
            took(booking, done: nil)
            problem = card.problem ?? words(of: came)
        } else if card.lastError != nil || card.problem != nil {
            await readAgain()
            problem = card.problem
        }
    }

    /// False when nothing came: the page is as old as before.
    @discardableResult
    func readAgain() async -> Bool {
        catchUp()
        guard await read() else { return false }
        await settleQuietly()
        return true
    }
}

extension CrewDayVisitModel {
    /// One step of another file's: nothing else begins meanwhile.
    func whileBusy(_ key: String, _ step: () async -> Void) async {
        guard mayRun(key), unsure == nil else { return }
        turn += 1
        busy = key
        (problem, caseProblem, failedAsk) = (nil, nil, nil)
        defer { busy = nil }
        await step()
    }

    func took(_ visit: CrewDayVisitDTO, done: String?) {
        guard self.visit != nil, identity.isCurrent else { return }
        turn += 1
        show(visit)
        sheet = nil
        if let done { toast = ToastMessage(text: done, kind: .success) }
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }

    /// Answers what went wrong, or nil.
    func send(_ text: String) async -> String? {
        guard visit != nil, isFree, identity.isCurrent else { return "Check the visit again." }
        turn += 1
        let asked = turn
        busy = "message"
        defer { busy = nil }
        do {
            let answer: CrewDayVisitAnswer = try await APIClient.shared.request(
                CrewDayEndpoints.message(visit: id, text: text), expectedSessionGeneration: identity.session
            )
            guard asked == turn else { throw CancellationError() }
            show(answer.booking)
            return nil
        } catch {
            _ = denied(error)
            return CrewDayErrors.message(error)
        }
    }
}

extension CrewDayVisitModel {
    /// What an action of the server's does here; nil for one this app doesn't know, which is left out.
    func step(for key: String) -> (@MainActor () -> Void)? {
        let sheets: [String: Sheet] = [
            "check_price": .details, "edit_details": .details, "reserve": .reserve, "fix_card": .card, "access": .access,
            "pick_date": .dates, "add_to_report": .report, "leave": .leave, "cancel_dates": .dropDates
        ]
        if key == "reserve", termsAreOld || visit?.canReserve != true { return nil }
        if key == "looks_good", visit?.waitsForBank == true || bankIsOld && visit?.bank != nil { return nil }
        if key == "fix_card", visit?.mayChangeCard != true { return nil }
        if unsure != nil, CrewDayUnsure.buttons.contains(key) { return nil }
        if let sheet = sheets[key] { return { self.open(sheet) } }
        guard let visit else { return nil }
        switch key {
        case "gate_ready":
            return step(key, CrewDayEndpoints.gateReady(visit: id), done: "We told the crew.")
        case "report":
            return { Task { await self.pauseAndReport() } }
        case "looks_good":
            return step(key, CrewDayEndpoints.looksGood(visit: id, shown: visit.payBeside("looks_good")))
        case "approve_extra", "decline_extra":
            guard let extra = visit.extra, key == "approve_extra" || mayDecline(extra) else { return nil }
            return step(key, CrewDayEndpoints.answerExtra(visit: id, extra: extra, approve: key == "approve_extra"))
        default:
            return nil
        }
    }

    private func step(_ key: String, _ endpoint: Endpoint, done: String? = nil) -> @MainActor () -> Void {
        { Task { await self.run(key, endpoint, done: done) } }
    }
}

extension CrewDayVisitModel {
    private func mayRun(_ key: String) -> Bool {
        guard isFree, let visit, identity.isCurrent else { return false }
        if key != "looks_good" { return true }
        guard !visit.waitsForBank, !bankIsOld || visit.bank == nil else { return false }
        return visit.actions.contains { $0.key == key }
    }

    func denied(_ error: any Error) -> Bool {
        guard CrewDayErrors.deniesAccess(error) else { return false }
        clearVisit()
        phase = .after(error, showing: .loading)
        return true
    }

    /// A pending payment keeps its original record until its own answer is known.
    func clearVisit() {
        turn += 1
        phase = .gone
        sheet = nil
        opensReview = false
        mayAskDate = nil
        bankIsOld = true
        termsAreOld = true
        cardTerms = CrewDayCardTerms()
        card.forget()
        moving.forget()
        (problem, caseProblem, firstPaid) = (nil, nil, nil)
    }
}
