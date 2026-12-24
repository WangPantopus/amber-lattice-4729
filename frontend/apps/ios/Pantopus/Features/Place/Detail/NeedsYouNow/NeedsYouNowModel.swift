//
//  NeedsYouNowModel.swift
//  Pantopus
//
//  Today's "Needs you" while `taken_care_of` is on: the server's list, read each time Today shows and whenever an order,
//  a bill, a booking, a letter or a task changes. The server says what leads and in which order; the app holds back two
//  things only. A task marked done goes at once, and the server is told when its Undo time ends or the person leaves
//  (telling it tells whoever made the task). And an answer that comes while the person is reading never swaps the thing
//  they are looking at: the new list waits until Today next shows.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class NeedsYouNowModel {
    /// Why it is read: only a change that arrives by itself keeps the thing the person is looking at.
    enum Reason {
        /// Today came up, the app came back, a pull, "Try again".
        case shown
        /// Something changed while Today is on the screen.
        case changed
    }

    /// A task marked done here, its Undo still open.
    struct Finishing: Equatable {
        let thing: NeedsYouThing
        let task: NeedsYouThing.TaskRef
    }

    /// "Can't make it" on a plan: it takes the person out of it.
    struct Leaving: Equatable {
        let thing: NeedsYouThing
        let act: NeedsYouAct
        let planId: String
    }

    private(set) var answer: NeedsYouAnswer?
    /// When the server gave it.
    private(set) var readAt: Date?
    /// The answer came from the server while the app was open, not from the copy kept on the phone.
    private(set) var isLive = false
    private(set) var isReading = false
    /// A read has gone on for more than a moment over an older answer: Today says how old it is.
    private(set) var isSlow = false
    /// The last read failed (offline, an error). What was there still shows.
    private(set) var couldNotRead = false
    private(set) var finishing: Finishing?
    /// The button on its way to the server, as `thing id|button id`.
    private(set) var busy: String?
    var toast: ToastMessage?
    /// "Can't make it" waits for its question to be answered.
    var leaving: Leaving? {
        // Its question closed: a second tap on its button must not land on what is behind it.
        didSet {
            if oldValue != nil, leaving == nil { movedAt = Date() }
        }
    }

    /// The home Today shows.
    @ObservationIgnored var homeId: String?
    /// A thing's time passed while Today was open: what shows is worked out again.
    private var clock = Date()

    /// How long Undo stays; longer for someone who has to find it with VoiceOver or Switch Control.
    static var undoTime: Duration {
        UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning ? .seconds(20) : .seconds(5)
    }

    /// How long a refresh may take before Today says how old it is.
    private static let moment: Duration = .seconds(2)

    @ObservationIgnored private var account: String?
    @ObservationIgnored private var undoWait: Task<Void, Never>?
    @ObservationIgnored private var hideWait: Task<Void, Never>?
    /// Things done here, left out until an answer asked for afterwards no longer has them.
    private var done: Set<String> = []
    /// The household tasks among them, left out of "Coming up at home" until its own list is read again.
    private var finishedTasks: Set<String> = []
    /// Those of them the server has saved.
    @ObservationIgnored private var savedTasks: Set<String> = []
    /// Goes up when something done here is saved: "Coming up at home" reads its list again.
    private(set) var savedCount = 0
    /// "Not today" was said to an idea: none on Today until midnight.
    private var saidNotToday = false
    /// When what shows last moved: the person did something, or another thing came first. A second tap meant for what
    /// was there before does nothing.
    @ObservationIgnored private var movedAt: Date?
    @ObservationIgnored private var lastLead: String?
    /// A newer list with another thing first, kept until Today next shows.
    @ObservationIgnored private var waiting: NeedsYouAnswer?
    @ObservationIgnored private var readNumber = 0
    private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    #if DEBUG
    /// A list for a preview or the gallery: nothing is read for it.
    init(showing answer: NeedsYouAnswer?, readAt: Date = Date(), couldNotRead: Bool = false, isSlow: Bool = false) {
        api = .shared
        self.answer = answer
        self.readAt = readAt
        isLive = answer != nil
        self.couldNotRead = couldNotRead
        self.isSlow = isSlow
    }
    #endif
}

// MARK: - What shows

extension NeedsYouNowModel {
    /// What waits, without what the person just marked done and what is past its time.
    var things: [NeedsYouThing] {
        (answer?.things ?? []).filter { !isGone($0) }
    }

    var lead: NeedsYouThing? {
        things.first
    }

    /// The others, in the server's order.
    var others: [NeedsYouThing] {
        Array(things.dropFirst())
    }

    /// "2 more, next by 7:40". Once the app took one off itself, only how many are left.
    func moreLine(shownBelow: Int = 0) -> String? {
        let left = others.count - shownBelow
        guard left > 0 else { return nil }
        let isWhole = things.count == answer?.things.count && shownBelow == 0
        return (isWhole ? answer?.moreLine : nil) ?? NeedsYouSentences.more(left)
    }

    /// Nothing waits, and everything has answered: the only time Today says "You're all set".
    var quiet: NeedsYouAnswer.Words? {
        guard isLive, !couldNotRead, things.isEmpty, answer?.standing == .quiet else { return nil }
        return answer?.quiet
    }

    /// One plan or event soon, in the place of "You're all set", until "Not today" or its own time.
    var idea: IdeaDTO? {
        guard FindingThingsFlags.shared.isOn, quiet != nil, let idea = answer?.idea, !saidNotToday,
              idea.hideAfter.flatMap(IdeaTime.date).map({ $0 > clock }) ?? true else { return nil }
        return idea
    }

    /// There is more to show than that nothing needs them.
    var hasSomething: Bool {
        lead != nil || problem != nil || elsewhere != nil || answer?.takingCare != nil
    }

    /// What couldn't be checked, with nothing to show instead.
    var problem: NeedsYouAnswer.Words? {
        guard lead == nil else { return nil }
        if couldNotRead { return NeedsYouSentences.unread }
        // An answer with nothing in it that doesn't say why shows nothing (contract, section 3.2): no "You're all set",
        // and no loading shape without an end.
        return answer?.standing == .partial ? answer?.problem ?? NeedsYouSentences.unread : nil
    }

    /// Something shows, but a source couldn't be read.
    var isMissingSome: Bool {
        lead != nil && answer?.standing == .partial
    }

    /// How old the page is, while that matters.
    var ageLine: String? {
        guard answer != nil, let readAt else { return nil }
        if !NetworkMonitor.shared.isOnline { return NeedsYouSentences.offline(from: readAt) }
        return isSlow ? NeedsYouSentences.updating(from: readAt) : nil
    }

    /// A household task that "Needs you" has (or that was just marked done there): "Coming up at home" leaves it out.
    func hasTask(_ id: String) -> Bool {
        finishedTasks.contains(id.lowercased())
            || (answer?.things ?? []).contains { $0.task?.taskId.lowercased() == id.lowercased() }
    }

    /// "Coming up at home" has just read its tasks: what was saved before that is no longer in them.
    func agendaWasRead() {
        guard !savedTasks.isEmpty else { return }
        finishedTasks.subtract(savedTasks)
        savedTasks = []
    }

    /// Something that waits where this app can't open it, and nothing else does.
    var elsewhere: String? {
        guard isLive, lead == nil else { return nil }
        return answer?.elsewhere
    }

    /// Nothing to say yet: the only time the card shows its loading shape.
    var isWaitingForAnswer: Bool {
        finishing == nil && (answer == nil || isReading)
    }

    /// What shows moved less than half a second ago: every row and button of the list, "Undo" included, lets a tap go by.
    var hasJustChanged: Bool {
        movedAt.map { Date().timeIntervalSince($0) < 0.5 } ?? false
    }

    /// `byPerson`: they did something, so the rows moved even where the first one stayed.
    private func noteMove(byPerson: Bool = false) {
        let now = lead?.id
        if byPerson || (lastLead != nil && now != lastLead) { movedAt = Date() }
        lastLead = now
    }

    func busyAct(of thing: NeedsYouThing) -> String? {
        guard let busy, busy.hasPrefix("\(thing.id)|") else { return nil }
        return String(busy.dropFirst(thing.id.count + 1))
    }

    private func isGone(_ thing: NeedsYouThing) -> Bool {
        done.contains(thing.id) || finishing?.thing.id == thing.id || thing.hideAfter.map { $0 <= clock } ?? false
    }
}

// MARK: - Reading

extension NeedsYouNowModel {
    /// Another account: nothing of the last one's stays.
    func signedIn(account newAccount: String?) {
        guard newAccount != account else { return }
        undoWait?.cancel()
        hideWait?.cancel()
        account = newAccount
        saidNotToday = IdeaNotToday.wasSaid(by: newAccount)
        answer = nil
        waiting = nil
        readAt = nil
        isLive = false
        isSlow = false
        isReading = false
        couldNotRead = false
        finishing = nil
        busy = nil
        done = []
        finishedTasks = []
        savedTasks = []
        lastLead = nil
        movedAt = nil
        readNumber += 1
    }

    /// Being read now, or read a moment ago.
    var isRecent: Bool {
        isReading || readAt.map { Date().timeIntervalSince($0) < 3 } ?? false
    }

    /// What has passed its time goes at once, before any read: a timer stands still while a phone sleeps, and offline no
    /// answer comes to take it away.
    func lookAtClock() {
        clock = Date()
        noteMove()
        hideInTime()
    }

    /// The list from earlier in this session at once, then the server's. It names people and bills, so like the
    /// notification list it is never kept on the phone: after a cold start it is read before it shows.
    func load(_ reason: Reason) async {
        guard account != nil else { return }
        let store = ScreenStore.store(for: api)
        let endpoint = AIEndpoints.needsYouToday(homeId: homeId, opens: Self.opens(homeId: homeId))
        lookAtClock()
        saidNotToday = IdeaNotToday.wasSaid(by: account)
        if reason == .shown, let waiting { put(waiting) }
        if answer == nil, let saved = store.peek(endpoint, as: AINeedsYouTodayResponse.self), let kept = NeedsYouAnswer(saved.value) {
            put(kept)
            readAt = saved.fetchedAt
        }
        readNumber += 1
        let read = readNumber
        isReading = true
        let slow = Task { [weak self] in
            try? await Task.sleep(for: Self.moment)
            guard let self, !Task.isCancelled, read == readNumber, answer != nil else { return }
            isSlow = true
        }
        defer {
            slow.cancel()
            if read == readNumber {
                isReading = false
                isSlow = false
            }
        }
        do {
            let fresh = try await store.load(endpoint, as: AINeedsYouTodayResponse.self, kind: .notifications, force: true)
            guard read == readNumber else { return }
            guard let now = NeedsYouAnswer(fresh.value) else {
                // The switch went off for this person: the screens from before it, now.
                TakenCareOfFlags.shared.wentOff()
                return
            }
            take(now, reason: reason)
            readAt = fresh.fetchedAt
            isLive = true
            couldNotRead = false
        } catch is CancellationError {
            return
        } catch {
            guard read == readNumber, !Task.isCancelled else { return }
            couldNotRead = true
        }
    }

    /// An answer that comes by itself with another thing first waits: only the line under the one shown follows it.
    private func take(_ fresh: NeedsYouAnswer, reason: Reason) {
        let first = fresh.things.first { !isGone($0) }
        // Neither is an idea swapped while it is read, nor "You're all set" for one.
        let swapsIdea = lead == nil && first == nil && quiet != nil && fresh.standing == .quiet && fresh.idea?.id != answer?.idea?.id
        if reason == .changed, swapsIdea || (lead.map { first?.id != $0.id } ?? false) {
            waiting = fresh
            answer?.moreLine = fresh.moreLineKept ?? fresh.moreLine
            answer?.takingCare = fresh.takingCare
            answer?.takingCareCount = fresh.takingCareCount
            answer?.isPaused = fresh.isPaused
        } else {
            put(fresh)
        }
        TakenCareOfCount.shared.keep(fresh.takingCareCount, isPaused: fresh.isPaused)
    }

    private func put(_ next: NeedsYouAnswer) {
        waiting = nil
        // Forgotten only with the list that still had them, or a thing done here would come back for a moment.
        done.formIntersection(next.things.map(\.id))
        answer = next
        noteMove()
        hideInTime()
    }

    /// Looks again the moment the next thing's time passes.
    private func hideInTime() {
        hideWait?.cancel()
        let times = (answer?.things.compactMap(\.hideAfter) ?? []) + [answer?.idea?.hideAfter.flatMap(IdeaTime.date)].compactMap(\.self)
        guard let next = times.filter({ $0 > Date() }).min() else { return }
        hideWait = Task { [weak self] in
            try? await Task.sleep(for: .seconds(next.timeIntervalSinceNow + 0.5))
            guard let self, !Task.isCancelled else { return }
            clock = Date()
            noteMove()
            hideInTime()
            // What follows it, or that nothing does, is the server's to say. In a task of its own: a new list ends this one.
            if TakenCareOfFlags.shared.isOn { Task { [weak self] in await self?.load(.changed) } }
        }
    }

    /// What this app opens, by the contract's names (section 3.4): the server leaves out anything else, so it never
    /// leads. A name whose screens are off for the first launch, or for this person, isn't sent.
    static func opens(homeId: String?) -> [String] {
        let id = "00000000-0000-4000-8000-000000000000"
        let links: [(name: String, link: String)] = [
            ("task", "homes/\(id)/tasks/\(id)"),
            ("home_members", "homes/\(id)/members?tab=requests"),
            ("notifications", "notifications"),
            ("connections", "connections?tab=requests"),
            ("assistant", "assistant?nudge=\(id)"),
            ("post", "posts/\(id)"),
            ("dispatch", "dispatch/\(id)"),
            ("business_dispatch", "business/\(id)/dispatch/\(id)"),
            ("business_orders", "businesses/\(id)/orders"),
            ("order", "order/\(id)"),
            ("invoice", "invoice/\(id)"),
            ("activity", "activity?tab=active"),
            ("mailbox", "mailbox")
        ]
        let plans = PlansFlags.shared.plans ? ["plan", "plan_requests"] : []
        let week = YourWeekFlags.shared.isOn ? ["week"] : []
        return plans + week
            + links.filter { DeepLinkRouter.shared.canResolve(path: "pantopus://\($0.link)") }.map(\.name)
            + (homeId == nil ? [] : ["pickup_days"])
    }
}

// MARK: - Buttons

extension NeedsYouNowModel {
    /// Marks a task done here: it goes at once, and "Undo" brings it back. One already waiting is told to the server first.
    func markDone(_ thing: NeedsYouThing, _ task: NeedsYouThing.TaskRef) {
        settle()
        toast = nil
        finishing = Finishing(thing: thing, task: task)
        noteMove(byPerson: true)
        UIAccessibility.post(notification: .announcement, argument: "\(NeedsYouSentences.done). \(NeedsYouSentences.undo)?")
        undoWait = Task { [weak self] in
            try? await Task.sleep(for: Self.undoTime)
            guard !Task.isCancelled else { return }
            self?.settle()
        }
    }

    /// "Not today": no idea on Today until midnight, on this phone, for this account. Nothing is sent.
    func notToday() {
        guard !hasJustChanged else { return }
        IdeaNotToday.say(by: account)
        saidNotToday = true
        noteMove(byPerson: true)
    }

    func undo() {
        guard !hasJustChanged else { return }
        undoWait?.cancel()
        undoWait = nil
        finishing = nil
        noteMove(byPerson: true)
    }

    /// The Undo time ended, or the person left: the server is told now, also as the app goes to the background.
    func settle() {
        undoWait?.cancel()
        undoWait = nil
        guard let finishing else { return }
        done.insert(finishing.thing.id)
        self.finishing = nil
        let taskId = finishing.task.taskId.lowercased()
        finishedTasks.insert(taskId)
        let access = HomeTaskAccess(homeId: finishing.task.homeId, api: api)
        let owner = account
        let background = MomentsBackgroundHold()
        background.id = UIApplication.shared.beginBackgroundTask(withName: "needsYou.done") { background.end() }
        Task {
            let saved = await (try? access.complete(taskId: finishing.task.taskId, status: "done")) != nil
            // Only the telling needs the time iOS gives; reading the list again can wait for the app to come back.
            background.end()
            guard owner == account else { return }
            if saved {
                savedTasks.insert(taskId)
                savedCount += 1
            } else {
                finishedTasks.remove(taskId)
                done.remove(finishing.thing.id)
                noteMove(byPerson: true)
                toast = ToastMessage(text: NeedsYouSentences.notSaved, kind: .error)
            }
            await load(.changed)
        }
    }

    /// "I'm coming" or "Can't make it", asked already.
    func answerStillComing(_ thing: NeedsYouThing, _ act: NeedsYouAct, planId: String, coming: Bool) async {
        await tell(thing, act, PlansEndpoints.stillComing(planId: planId, coming: coming)) {
            PlansStoreReads.changed()
            savedCount += 1
        }
    }

    /// "Not now" to "Your week is ready".
    func leaveWeek(_ thing: NeedsYouThing, _ act: NeedsYouAct, weekId: String) async {
        await tell(thing, act, WeekEndpoints.notNow(weekId: weekId), behind: YourWeekFlags.shared)
    }

    /// "Take Monday" or "Keep Thursday". A no from the server says why, and the list is read again: the time may have
    /// changed, or be taken.
    func answerNewTime(_ thing: NeedsYouThing, _ act: NeedsYouAct, _ answer: BookingNewTimeAnswer) async {
        guard busy == nil else { return }
        busy = "\(thing.id)|\(act.id)"
        defer { busy = nil }
        let outcome = await answer.send(api: api)
        if outcome.isDone {
            done.insert(thing.id)
            NotificationCenter.default.post(name: .bookingsChanged, object: nil)
        }
        toast = ToastMessage(text: outcome.words, kind: outcome.isDone ? .success : .neutral)
        noteMove(byPerson: true)
        await load(.changed)
    }

    /// Something changed at home on a page over Today: "Coming up at home" reads its list again.
    func homeChanged() {
        savedCount += 1
    }

    /// Sends a button's answer; the thing goes once it is saved.
    private func tell(
        _ thing: NeedsYouThing,
        _ act: NeedsYouAct,
        _ endpoint: Endpoint,
        behind part: TodaySwitch? = nil,
        saved: () -> Void = {}
    ) async {
        guard busy == nil else { return }
        busy = "\(thing.id)|\(act.id)"
        defer { busy = nil }
        do {
            _ = try await api.request(endpoint, as: EmptyResponse.self)
            done.insert(thing.id)
            noteMove(byPerson: true)
            saved()
            await load(.changed)
        } catch APIError.notFound where part != nil {
            // Its switch went off for this person: the list without it.
            part?.wentOff()
            await load(.shown)
        } catch {
            toast = ToastMessage(text: NeedsYouSentences.notSaved, kind: .error)
        }
    }
}
