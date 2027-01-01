//
//  PlaceDashboardViewModel.swift
//  Pantopus
//
//  Drives the Place dashboard (C1 verified / C1a claimed). Fetches the
//  living section-envelope payload for a home, derives tier + the
//  Today's Pulse hero, and exposes the four render states. Mirrors the
//  `HomeDashboardViewModel` lifecycle and the Android
//  `PlaceDashboardViewModel`.
//

import SwiftUI

@Observable
@MainActor
final class PlaceDashboardViewModel {
    enum State {
        case loading
        case loaded(PlaceIntelligence)
        case error(message: String)
    }

    private(set) var state: State = .loading
    /// The error is the server refusing this account the place (403): a
    /// retry can't change it, so the view drops its Try again.
    private(set) var accessDenied = false
    /// Set when a refresh fails while the dashboard is on screen: it stays
    /// and this shows as a toast. The view clears it after display.
    var refreshFailureMessage: String?
    let homeId: String
    /// `Home.move_in_date`, carried by the intelligence; nil when the home
    /// has none or this account has no household access. Drives `JustMovedCard`.
    private(set) var moveInDate: String?
    /// A re-read of a loaded dashboard is in flight (pull to refresh or a
    /// section's "Try again").
    private(set) var isRefreshing = false
    /// Unread personal notifications, the Hub bell's count; the header
    /// bell shows a dot while it is above zero.
    private(set) var unreadCount = 0
    /// The household shortcuts under Home tools that the person's access at
    /// this Home allows (`refreshHomeShortcuts`).
    private(set) var homeShortcuts: [PlaceHomeShortcut] = []
    /// The person's claim in review on a Home they can't open yet: the server
    /// sends its public view, and its status leads the dashboard (`refreshClaim`).
    private(set) var claim: OwnershipClaimDTO?
    /// Somebody at Pantopus is reading the bill or lease the person sent for this Home, which they can open already.
    private(set) var isReadingDocument = false
    /// The household's tasks this viewer may read, for "Worth a look"'s overdue
    /// ones. Household roles only; a refusal leaves none and shows no error.
    private(set) var tasks: [HomeTaskDTO] = []
    /// The open ones due before today and due today at the home, soonest first (`sortTasks`).
    private(set) var overdueTasks: [HomeTaskDTO] = []
    private(set) var tasksDueToday: [HomeTaskDTO] = []
    /// The tasks list answered and this viewer may add a task (Today's radon
    /// question needs both); a refusal or a guest leaves it false.
    private(set) var canAddTasks = false
    /// This Home is the person's default Home, the one the Today tab shows.
    private(set) var isTodayHome = false
    /// Faster verification (FASTVERIFY): the person's level here and the ways to verify. Nil while the switch is
    /// off (the server answers 404), and Place stays as it was.
    private(set) var verifyOptions: HomeVerifyOptions?
    /// A mailed card is waiting for its code (FASTVERIFY): Place offers "Enter mailed code", as the card says.
    private(set) var hasPendingPostcard = false
    private var taskAccess: HomeTaskAccess?
    /// When the server last confirmed what shows, its weather alerts check included.
    private(set) var checkedAt: Date?
    /// What changed since the last visit, newest first, and how many in all.
    private(set) var changes: [PlaceChange] = []
    private(set) var changesTotal = 0
    /// A source couldn't be read for this answer, so the list may be missing changes.
    private(set) var changesIncomplete = false
    /// This visit's `since` and when it began: changes are read once a visit
    /// (a pull to refresh reads them again from the same time).
    private var visitSince: String?
    private var visitStartedAt: Date?
    /// The reads the store doesn't keep, and when each was last asked with an answer (`stands`).
    private enum OwnRead { case access, options, tasks }
    @ObservationIgnored private var answered: [OwnRead: Date] = [:]

    private let api: APIClient
    private var reloadPending = false
    private var copyRevision = 0
    let onOpenDetail: (PlaceDetailGroup) -> Void
    /// "Tax appeal" for this Home.
    let onOpenTaxAppeal: () -> Void
    /// Open the full Today's Pulse stream (the hero taps here).
    let onOpenPulse: () -> Void
    /// Switch the dashboard to another of the user's homes.
    let onSelectHome: (String) -> Void
    /// Claim/verify another address (the homes sheet's "Add a home").
    let onAddPlace: () -> Void
    /// The full Home list (the homes sheet's "Manage homes" and pending rows).
    let onManageHomes: () -> Void
    /// The homes sheet made another Home the default.
    let onDefaultHomeChanged: () -> Void
    /// Begin verification with the chosen method + address (pushes B2).
    let onStartVerify: (PlaceVerifyMethod, String) -> Void
    /// The status of a residency document already in review (the Waiting Room).
    let onOpenVerificationStatus: () -> Void
    /// W7 — compose a verified-neighbor heads-up (carries the address for
    /// the composer header). Surfaced only for verified (T4) residents.
    let onComposeMessage: (String) -> Void
    /// W7 — open the verified-neighbor inbox.
    let onOpenInbox: () -> Void
    /// "Verified homes nearby": the density window, the meter and the invite.
    let onOpenVerifiedHomes: () -> Void
    /// Wedge v2 §2 — the privacy mirror ("see what others see").
    let onOpenPrivacyMirror: () -> Void
    let onOpenHubHome: () -> Void
    /// A household shortcut under Home tools opens its screen.
    let onOpenHomeShortcut: (PlaceHomeShortcut) -> Void
    /// The header bell opens the notifications list.
    let onOpenNotifications: () -> Void
    /// "I moved out", after a recorded sale: the existing leave-this-home step.
    let onMovedOut: () -> Void
    /// "Do you still live here?" after the county recorded a sale (VERIFY2).
    let sale: SaleQuestionModel

    init(
        homeId: String,
        api: APIClient = .shared,
        onOpenDetail: @escaping (PlaceDetailGroup) -> Void = { _ in },
        onOpenTaxAppeal: @escaping () -> Void = {},
        onOpenPulse: @escaping () -> Void = {},
        onSelectHome: @escaping (String) -> Void = { _ in },
        onAddPlace: @escaping () -> Void = {},
        onManageHomes: @escaping () -> Void = {},
        onDefaultHomeChanged: @escaping () -> Void = {},
        onStartVerify: @escaping (PlaceVerifyMethod, String) -> Void = { _, _ in },
        onOpenVerificationStatus: @escaping () -> Void = {},
        onComposeMessage: @escaping (String) -> Void = { _ in },
        onOpenInbox: @escaping () -> Void = {},
        onOpenVerifiedHomes: @escaping () -> Void = {},
        onOpenPrivacyMirror: @escaping () -> Void = {},
        onOpenHubHome: @escaping () -> Void = {},
        onOpenHomeShortcut: @escaping (PlaceHomeShortcut) -> Void = { _ in },
        onOpenNotifications: @escaping () -> Void = {},
        onMovedOut: @escaping () -> Void = {}
    ) {
        self.homeId = homeId
        self.api = api
        self.onOpenDetail = onOpenDetail
        self.onOpenTaxAppeal = onOpenTaxAppeal
        self.onOpenPulse = onOpenPulse
        self.onSelectHome = onSelectHome
        self.onAddPlace = onAddPlace
        self.onManageHomes = onManageHomes
        self.onDefaultHomeChanged = onDefaultHomeChanged
        self.onStartVerify = onStartVerify
        self.onOpenVerificationStatus = onOpenVerificationStatus
        self.onComposeMessage = onComposeMessage
        self.onOpenInbox = onOpenInbox
        self.onOpenVerifiedHomes = onOpenVerifiedHomes
        self.onOpenPrivacyMirror = onOpenPrivacyMirror
        self.onOpenHubHome = onOpenHubHome
        self.onOpenHomeShortcut = onOpenHomeShortcut
        self.onOpenNotifications = onOpenNotifications
        self.onMovedOut = onMovedOut
        sale = SaleQuestionModel(homeId: homeId, api: api)
        verifyOptions = HomeVerifyOptionsStore.shared.cached(homeId: homeId)
        sale.follow(verifyOptions)
        // An owner's or household member's last copy is the first frame, as a
        // Home's is; `load()` re-checks it when the screen activates.
        if let copy = PlaceStoreReads.peek(homeId: homeId) {
            apply(copy)
            showKeptShortcuts()
        }
    }

    /// Showing the dashboard: the store's copy at once (another screen may
    /// have loaded it), then a quiet refresh only when it is out of date.
    func load() async {
        if case .loaded = state {
            markOldAlerts()
            sortTasks()
        } else if let copy = PlaceStoreReads.peek(homeId: homeId) {
            apply(copy)
        }
        let force = reloadPending
        reloadPending = false
        async let claimRead: Void = refreshClaim()
        async let shortcuts: Void = refreshHomeShortcuts(force: force)
        async let options: Void = refreshVerifyOptions(force: force)
        await fetch(force: force)
        await claimRead
        // Tasks and changes need the place and the claim, not each other nor the reads still running.
        async let tasksRead: Void = refreshTasks(force: force)
        async let changesRead: Void = refreshChanges(again: false)
        async let documentRead: Void = refreshDocument(force: force)
        await tasksRead
        await changesRead
        await documentRead
        await shortcuts
        await options
    }

    /// Coming back within two minutes asks for none of these again, as for the store's copies of a Home, unless a
    /// change signal has named this Home since. Anyone whose access must be checked first is asked about each time.
    private func stands(_ read: OwnRead) -> Bool {
        guard PlaceStoreReads.allowsCopy(homeId: homeId), let asked = answered[read],
              Date().timeIntervalSince(asked) < ScreenDataKind.homes.freshFor else { return false }
        let topics: Set<String> = [ScreenTopic.homes, ScreenTopic.home(homeId), ScreenTopic.place(homeId)]
        return !ScreenStore.store(for: api).wasMarked(topics: topics, kind: .homes, since: asked)
    }

    /// Home tools can change the privacy projection while this view is
    /// retained: the next showing re-reads it, keeping the dashboard on screen.
    func reloadOnReturn() {
        reloadPending = true
    }

    func refresh() async {
        isRefreshing = true
        defer { isRefreshing = false }
        async let unread: Void = refreshUnread()
        async let claimRead: Void = refreshClaim(force: true)
        async let shortcuts: Void = refreshHomeShortcuts(force: true)
        async let options: Void = refreshVerifyOptions(force: true)
        await fetch(force: true)
        await claimRead
        async let tasksRead: Void = refreshTasks(force: true)
        async let changesRead: Void = refreshChanges(again: true)
        async let documentRead: Void = refreshDocument(force: true)
        await tasksRead
        await changesRead
        await documentRead
        await unread
        await shortcuts
        await options
    }

    /// A visit is this dashboard showing loaded data, coming back within the
    /// hour included. The first visit only remembers its time; later ones ask
    /// what changed since the last, and remember the server's `until` once it
    /// answers. An error or an older server (404) shows nothing and keeps the
    /// last visit's time for the next one.
    private func refreshChanges(again: Bool) async {
        guard case let .loaded(intel) = state else { return }
        let fresh = visitStartedAt.map { Date().timeIntervalSince($0) < 3600 } ?? false
        if fresh, !again { return }
        if !fresh {
            visitStartedAt = Date()
            visitSince = PlaceLastVisit.read(homeId: homeId)
        }
        guard let since = visitSince else {
            changes = []
            changesTotal = 0
            changesIncomplete = false
            if !fresh { PlaceLastVisit.write(intel.generatedAt, homeId: homeId) }
            return
        }
        do {
            let response: PlaceChangesResponse = try await api.request(PlaceEndpoints.changes(homeId: homeId, since: since))
            guard !Task.isCancelled else { return }
            changes = response.items
            changesTotal = max(response.total ?? 0, response.items.count)
            changesIncomplete = response.incomplete
            PlaceLastVisit.write(response.until ?? intel.generatedAt, homeId: homeId)
        } catch {
            if !again {
                changes = []
                changesTotal = 0
                changesIncomplete = false
            }
        }
    }

    /// The tasks list, as Home tools reads it (`GET /api/homes/:id/tasks`).
    private func refreshTasks(force: Bool) async {
        guard case let .loaded(intel) = state, claim == nil,
              ["owner", "renter", "member"].contains(intel.viewer?.role ?? "owner") else {
            keepTasks([], canAdd: false)
            return
        }
        if taskAccess?.isCurrent != true {
            taskAccess = HomeTaskAccess(homeId: homeId, api: api)
            answered[.tasks] = nil
        }
        guard let taskAccess, force || !stands(.tasks) else { return }
        let asked = Date()
        do {
            let response = try await taskAccess.list()
            answered[.tasks] = asked
            keepTasks(response.tasks, canAdd: response.collectionCapabilities?.canCreate == true)
        } catch is CancellationError {
            return
        } catch {
            if case .forbidden = error as? APIError { keepTasks([], canAdd: false) }
        }
    }

    /// The claim in review on this Home while the person can't open it (My
    /// homes' claims, from the store). A Home they can open has none here; a
    /// failed read keeps what shows.
    private func refreshClaim(force: Bool = false) async {
        guard let homes = try? await HomesStoreReads.myHomes(force: force).value, !Task.isCancelled else { return }
        isTodayHome = homes.defaultHomeId == homeId
        guard !PlaceRootResolver.isOpenable(homeId, in: homes) else {
            claim = nil
            return
        }
        guard let claims = try? await HomesStoreReads.myClaims(force: force).value, !Task.isCancelled else { return }
        claim = claims.claims.first { $0.homeId == homeId && $0.isInReview }
    }

    /// Asked once the page shows, so nothing waits for it, and only where a verify step can show. A failed read
    /// keeps what shows.
    private func refreshDocument(force: Bool) async {
        guard case let .loaded(intel) = state, intel.tier != .t4,
              let claims = try? await HomesStoreReads.myClaims(force: force).value, !Task.isCancelled else { return }
        isReadingDocument = claims.claims.contains { $0.homeId == homeId && $0.isDocumentBeingRead }
    }

    /// The shortcuts follow the person's access at this Home, read the way
    /// Home tools reads it (`GET /api/homes/:id/dashboard-access`) and gated
    /// on the same permissions. The access copy kept for an owner or household
    /// member shows them at once. A refusal leaves none; a failed read keeps
    /// what shows.
    private func refreshHomeShortcuts(force: Bool) async {
        showKeptShortcuts()
        guard force || !stands(.access) else { return }
        let asked = Date()
        guard let snapshot = try? await HomeDashboardAccess(homeId: homeId, api: api).read(),
              !Task.isCancelled else { return }
        answered[.access] = asked
        homeShortcuts = PlaceHomeShortcut.allowed(by: snapshot.access)
        keepAccess(snapshot)
    }

    /// The access copy Home tools keeps, kept from here too so the next launch
    /// draws the shortcuts in its first frame. Only for the people Home tools
    /// keeps it for; anyone else's copy goes, with the dashboard's copies that
    /// show by it, as when Home tools finds the same.
    private func keepAccess(_ snapshot: HomeDashboardAuthoritySnapshot) {
        let store = ScreenStore.store(for: api)
        let endpoint = HomeDashboardAccess.endpoint(homeId: homeId)
        guard let access = snapshot.access, HomeDashboardViewModel.isHousehold(access, expiresAt: snapshot.expiresAt) else {
            if store.peek(endpoint, as: HomeAccessDTO.self) != nil {
                HomeDashboardViewModel.dropCopy(homeId: homeId, store: store)
            }
            return
        }
        guard store.peek(endpoint, as: HomeAccessDTO.self)?.value != access else { return }
        store.put(endpoint, data: snapshot.body, kind: .homes, topics: [ScreenTopic.home(homeId)], showsBeforeRecheck: true)
    }

    /// Re-read the bell's count whenever the dashboard shows again (for
    /// example after the user read their notifications). A failed read
    /// keeps the last count.
    func refreshUnread() async {
        // The store's count (Notifications: 30 seconds; reading notifications marks it out of date).
        guard let unread = try? await ScreenStore.store(for: api).load(
            NotificationsEndpoints.unreadCount,
            as: NotificationUnreadCountResponse.self,
            kind: .notifications,
            topics: [ScreenTopic.notifications]
        ).value else { return }
        unreadCount = unread.personalBellCount
    }

    @discardableResult
    func discardTemporaryCopy() -> Bool {
        guard !PlaceStoreReads.allowsCopy(homeId: homeId) else { return false }
        copyRevision += 1
        state = .loading
        checkedAt = nil
        moveInDate = nil
        return true
    }

    private func fetch(force: Bool) async {
        discardTemporaryCopy()
        let revision = copyRevision
        do {
            let snapshot = try await PlaceStoreReads.load(homeId: homeId, kind: .place, force: force)
            guard revision == copyRevision, !Task.isCancelled else { return }
            apply(snapshot)
        } catch is CancellationError {
            return
        } catch {
            guard revision == copyRevision, !Task.isCancelled else { return }
            let apiError = error as? APIError
            let message = apiError?.errorDescription ?? "Couldn't load your place."
            switch apiError {
            case .forbidden, .notFound:
                // Access ended: the store dropped its copy; show the server's answer.
                if case .forbidden = apiError { accessDenied = true } else { accessDenied = false }
                state = .error(message: message)
            default:
                if case .loaded = state, PlaceStoreReads.allowsCopy(homeId: homeId) {
                    // Keep the dashboard on screen; a failed refresh only toasts.
                    if force { refreshFailureMessage = message }
                } else {
                    accessDenied = false
                    state = .error(message: message)
                }
            }
        }
    }

    private func apply(_ copy: ScreenSnapshot<PlaceIntelligence>) {
        checkedAt = copy.fetchedAt
        let intelligence = copy.value
        if case let .loaded(shown) = state, shown == intelligence { return }
        // The move-in date rides on the intelligence (it used to need the
        // whole Home detail, a 403 for a private setup). A failed refresh
        // keeps the last value, so the card does not blink out.
        moveInDate = intelligence.moveInDate
        accessDenied = false
        state = .loaded(intelligence)
        sortTasks()
    }
}

// MARK: - What is kept, old or due

private extension PlaceDashboardViewModel {
    func showKeptShortcuts() {
        guard homeShortcuts.isEmpty, let copy = ScreenStore.store(for: api).peek(
            HomeDashboardAccess.endpoint(homeId: homeId),
            as: HomeAccessDTO.self
        ) else { return }
        homeShortcuts = PlaceHomeShortcut.allowed(by: copy.value)
    }

    /// An alerts check that found none says so for 30 minutes, on a dashboard that stays open too.
    func markOldAlerts() {
        guard case let .loaded(shown) = state, let marked = shown.markingAlerts(checkedAt: checkedAt) else { return }
        state = .loaded(marked)
    }

    func keepTasks(_ read: [HomeTaskDTO], canAdd: Bool) {
        tasks = read
        canAddTasks = canAdd
        sortTasks()
    }

    /// Works out what is overdue and due today, on the home's calendar: when the tasks or the place are read and each
    /// time the dashboard shows, never while it draws.
    func sortTasks(now: Date = Date()) {
        guard case let .loaded(intel) = state else { return }
        let calendar = PlacePresentation.placeCalendar(intel.timeZone.flatMap(TimeZone.init(identifier:)))
        let today = calendar.startOfDay(for: now)
        guard let tomorrow = calendar.date(byAdding: .day, value: 1, to: today) else { return }
        let dated = tasks
            .filter { ["open", "in_progress"].contains($0.status) }
            .compactMap { task in
                (PlacePresentation.parseISO(task.dueAt) ?? RadonToday.date(task.dueAt)).map { (task: task, due: $0) }
            }
            .sorted { $0.due < $1.due }
        overdueTasks = dated.filter { $0.due < today }.map(\.task)
        tasksDueToday = dated.filter { $0.due >= today && $0.due < tomorrow }.map(\.task)
    }
}

// MARK: - The ways to verify

private extension PlaceDashboardViewModel {
    /// The server's verify-options answer (FASTVERIFY); the verify sheet reads the same copy.
    func refreshVerifyOptions(force: Bool) async {
        guard force || !stands(.options) else { return }
        answered[.options] = Date()
        verifyOptions = await HomeVerifyOptionsStore.shared.load(homeId: homeId)
        sale.follow(verifyOptions)
        // A location check waiting for its second day is checked again quietly, when location is already allowed.
        if let options = verifyOptions {
            let id = homeId
            Task { [weak self] in
                guard await LocationRecheck.runIfDue(options, homeId: id) else { return }
                self?.verifyOptions = await HomeVerifyOptionsStore.shared.load(homeId: id)
                self?.sale.follow(self?.verifyOptions)
            }
        }
        guard verifyOptions != nil else {
            hasPendingPostcard = false
            return
        }
        // Only while the switch is on: today's Place never reads the card's status.
        if let raw: JSONValue = try? await api.request(Endpoint(
            method: .get, path: "/api/homes/\(homeId)/postcard-status", cachePolicy: .reloadIgnoringLocalCacheData
        )) {
            hasPendingPostcard = HomePostalStatus(value: raw).canVerify
        }
    }
}
