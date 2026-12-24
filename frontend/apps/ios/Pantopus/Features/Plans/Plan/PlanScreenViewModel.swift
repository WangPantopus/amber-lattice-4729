//
//  PlanScreenViewModel.swift
//  Pantopus
//
//  One plan, for whoever opens it (boards J1 to J9, H9). The plan is read
//  with the `sensitive` store kind on every open: the exact place, the
//  host's note and the people going are never kept on the phone, so a
//  removed guest never sees them again. A list row seeds the screen (area
//  only) until the read answers.
//

import Foundation
import Observation

/// What the viewer sees on a plan.
enum PlanScreenMode: Equatable {
    /// J1 / J2: not in yet.
    case browsing
    /// J5: asked, waiting for the host.
    case requested
    /// J6: on the waitlist.
    case waitlisted
    /// J7: in.
    case going
    /// J8: declined, removed, or the request expired.
    case notThisTime(PlanRequestStatus)
    /// H9: hosting.
    case hosting
    /// The plan was cancelled or has ended.
    case closed
}

@Observable
@MainActor
final class PlanScreenViewModel {
    enum Phase: Equatable {
        case loading
        case loaded
        /// A playdate shared with someone without a verified address (J9);
        /// `invitedBy` is the host's first name when they invited this person.
        case needsVerification(city: String?, invitedBy: String?)
        case unavailable
        case error(String)
    }

    let planId: String
    private(set) var phase: Phase = .loading
    var plan: PlanDetailDTO? // set by the paid join too (PlanPaySpotSheet)
    private(set) var isWorking = false
    /// A sentence for a failed action, shown under the footer.
    var actionError: String?
    /// A toast for an action a section ran ("Plan cancelled. Everyone has been told."), as on Android.
    var notice: String?
    /// The plan's one link for everyone was refused (contract 6.9): an unreadable plan says the invitation is gone.
    private(set) var openLinkRefused = false
    /// A buyer's link (`?spot=`) and what it offers, while the offer is open (PlanSpotOffer.swift).
    var spot: PlanSpotState?
    /// A repeating plan's date skipped (Plans step 2): the date posted in its place, for the screen to open.
    var nextPlanId: String?
    var tableQuestion: TableQuestionDTO?
    /// The plan became "in" while this screen was open: play the reveal.
    private(set) var revealToken = 0
    /// Other plans nearby, for J8.
    private(set) var otherPlans: [PlanCardDTO] = []
    /// The host's pending and waitlisted requests (names on H9's card).
    private(set) var hostRequests: PlanRequestsResponse? {
        didSet { if hostRequests == nil { hostInvites = nil } }
    }

    /// Plans for the holidays: the host's invitation list, for "Remind" (`remind`) on a plan that takes answers.
    var hostInvites: PlanInviteListDTO?
    private(set) var isLoadingDetails = false
    private var readGeneration = 0
    private var isOnScreen = true
    var payHoldExpires: Date? // B2: when a held paid spot is let go

    let api: APIClient
    let store: ScreenStore

    init(planId: String, seed: PlanCardDTO? = nil, api: APIClient = .shared) {
        self.planId = planId
        self.api = api
        store = ScreenStore.store(for: api)
        if let seeded = seed.map(PlanDetailDTO.init(card:)) ?? PlansStoreReads.seeded(id: planId, store: store) {
            plan = seeded
            phase = .loaded
        }
    }

    var card: PlanCardDTO? {
        plan?.card
    }

    /// What the viewer sent, for "Change who's coming".
    var askPrefill: PlanAskPrefill? {
        guard let mine = card?.myRequest else { return nil }
        return PlanAskPrefill(
            partySize: mine.partySize ?? 1,
            note: mine.note,
            kidsCount: mine.kidsCount,
            kidsAgeBands: mine.kidsAgeBands ?? []
        )
    }

    var mode: PlanScreenMode {
        guard let card else { return .browsing }
        if card.viewer?.isHost == true { return .hosting }
        if card.state == .cancelled || card.state == .ended { return .closed }
        let status = plan?.myRequest?.status ?? card.viewer?.requestStatus
        switch status {
        case .accepted: return .going
        case .pending: return .requested
        case .waitlisted: return .waitlisted
        case .declined, .removed, .expired: return .notThisTime(status ?? .declined)
        case .withdrawn, .left, .paying, nil: return .browsing
        }
    }

    // MARK: - Reading

    /// `quietly`: a re-read nobody asked for (waiting on the host) says nothing when it fails.
    func load(quietly: Bool = false) async {
        guard isOnScreen else { return }
        readGeneration += 1
        let generation = readGeneration
        isLoadingDetails = true
        defer { if generation == readGeneration { isLoadingDetails = false } }
        let wasIn = mode == .going
        do {
            let detail = try await PlansStoreReads.detail(id: planId, store: store)
            guard generation == readGeneration, !Task.isCancelled else { return }
            plan = detail
            phase = .loaded
            // The reveal plays when the plan turns "in" here, or the first
            // time the viewer opens it after a yes that came by push.
            if mode == .going, detail.place != nil, !wasIn || !PlanReveal.hasPlayed(planId) {
                PlanReveal.markPlayed(planId)
                revealToken += 1
            }
            if case .notThisTime = mode { await loadOtherPlans(generation: generation) }
            if mode == .hosting {
                let requests = try? await PlansStoreReads.requests(planId: planId, store: store)
                let invites = detail.card.answerCounts == nil ? nil : try? await hostInviteList()
                guard generation == readGeneration, !Task.isCancelled else { return }
                hostRequests = requests
                hostInvites = invites
            }
        } catch is CancellationError {
            return
        } catch let error as APIError {
            await showLoadFailure(error, generation: generation, quietly: quietly)
        } catch {
            guard generation == readGeneration else { return }
            if plan == nil { phase = .error("We couldn't load this plan.") }
        }
    }

    private func showLoadFailure(_ error: APIError, generation: Int, quietly: Bool) async {
        guard generation == readGeneration else { return }
        if case .notFound = error {
            plan = nil
            hostRequests = nil
            let nextPhase = await publicPlaydate() ?? .unavailable
            guard generation == readGeneration else { return }
            phase = nextPhase
        } else if ScreenStore.isRefusal(error) {
            plan = nil
            hostRequests = nil
            phase = .unavailable
        } else if plan == nil {
            phase = .error(error.errorDescription ?? "We couldn't load this plan.")
        } else if !quietly {
            notice = "Couldn't refresh this plan. Pull down to try again."
        }
    }

    /// Exact places, guest lists and private times must be checked again after
    /// leaving the screen. Replies started before leaving cannot restore them.
    func suspend() {
        isOnScreen = false
        readGeneration += 1
        isLoadingDetails = false
        plan = nil
        hostRequests = nil
        otherPlans = []
        actionError = nil
        phase = .loading
    }

    func resume() async {
        if !isOnScreen {
            // A write may have finished while away; it is not fresh authority.
            plan = nil
            hostRequests = nil
            phase = .loading
            isOnScreen = true
        }
        await load()
    }

    /// A 404 for a playdate the viewer can't see yet (no verified address)
    /// says so, with only the kind and the city (J9).
    private func publicPlaydate() async -> Phase? {
        guard let reply = try? await api.requestDataResponse(PlansEndpoints.detail(id: planId), includingNotFound: true),
              reply.response.statusCode == 404,
              let body = try? JSONDecoder().decode(PlanNotFoundDTO.self, from: reply.data),
              body.error == "needs_verified_address" else { return nil }
        return .needsVerification(city: body.plan?.city, invitedBy: body.invitedBy)
    }

    private func loadOtherPlans(generation: Int) async {
        // Opened from a link or a push, the map may not have set a center yet:
        // the viewer's home, else a fix when location is already allowed.
        var center = PlansStoreReads.lastCenter
        if center == nil, let home = try? await HomesStoreReads.myHomes(store: store).value.homes.lazy.compactMap(\.location).first {
            center = UserCoordinate(latitude: home.latitude, longitude: home.longitude, accuracyMeters: 50)
        }
        let location = DeviceLocationProvider.shared
        if center == nil, location.canLocateWithoutAsking { center = await location.requestCurrent(timeoutSeconds: 4) }
        guard let center else { return }
        if let snapshot = try? await PlansStoreReads.list(
            latitude: center.latitude,
            longitude: center.longitude,
            window: .week,
            kinds: [],
            store: store
        ) {
            guard generation == readGeneration, !Task.isCancelled else { return }
            otherPlans = Array(snapshot.value.items.filter { $0.id != planId && $0.viewer?.canAsk == true }.prefix(2))
        }
    }

    // MARK: - Joining

    /// J1 "Share your location to join": one fix, then the plan again from
    /// there (the server measures the distance band; as on Android).
    func shareLocation() async {
        isWorking = true
        actionError = nil
        defer { isWorking = false }
        guard let fix = await DeviceLocationProvider.shared.requestCurrent(timeoutSeconds: 6) else {
            actionError = "Couldn't find your location. Check that location is on."
            return
        }
        PlansStoreReads.lastCenter = fix
        PlansStoreReads.lastFix = (fix, Date())
        await load()
    }

    /// J3 / J4 "Send request". Returns true when it went through.
    func ask(_ body: AskToJoinBody) async -> Bool {
        await perform {
            var request = body
            let location = DeviceLocationProvider.shared
            if location.canLocateWithoutAsking, let fix = await location.requestCurrent(timeoutSeconds: 4) {
                request.gps = PlanGPSBody(latitude: fix.latitude, longitude: fix.longitude, timestamp: Date())
            }
            let reply: PlanAskResponse = try await api.request(PlansEndpoints.ask(planId: planId, request))
            let wasIn = mode == .going
            plan = reply.plan
            if reply.request.status == .accepted, !wasIn {
                // A rule let them in at once: read the private half now (the reveal plays there).
                await load()
            }
        }
    }

    /// J5 "Withdraw request", J6 "Leave the waitlist", J7 "Can't make it".
    func withdraw() async -> Bool {
        await perform {
            _ = try await api.request(PlansEndpoints.withdraw(planId: planId), as: EmptyResponse.self)
            await load()
        }
    }

    /// "On my way": a line in the plan's chat, no push.
    func onMyWay() async -> Bool {
        await perform {
            _ = try await api.request(PlansEndpoints.onMyWay(planId: planId), as: EmptyResponse.self)
            await load()
        }
    }

    /// "Still coming?" (H11 / the PLAN_CHANGED push). False leaves the plan.
    func stillComing(_ coming: Bool) async -> Bool {
        let done = await perform {
            _ = try await api.request(PlansEndpoints.stillComing(planId: planId, coming: coming), as: EmptyResponse.self)
            await load()
        }
        // "Can't make it" shows its own "We told Sam" (PlanConfirmation).
        if done, coming { notice = "Thanks. The host knows you're still coming." }
        return done
    }

    // MARK: - Invitations

    /// The viewer's invitation while it's still theirs to answer (not answered, or "Can't make it"): the footer
    /// offers "I'm in". Nil once they've said yes (they're in, waiting or on the waitlist).
    var openInvite: PlanMyInviteDTO? {
        guard let invite = card?.myInvite, invite.isOpen, mode == .browsing else { return nil }
        return invite
    }

    /// "Can't make it" to an invitation (someone already in or waiting is taken out first).
    func declineInvite() async -> Bool {
        await perform {
            let reply: PlanInvitePlanResponse = try await api.request(PlansEndpoints.declineInvite(planId: planId))
            plan = reply.plan
            await load()
        }
    }

    // MARK: - Hosting

    /// `keepRepeating`: a repeating plan's date only ("Skip Thursday", "Cancel this date"); the date the server
    /// posts in its place opens next. Without it a repeating plan stops repeating too.
    func cancelPlan(note: String?, keepRepeating: Bool = false) async -> Bool {
        var next: String?
        let wasLast = card.map { $0.isRepeating && !$0.seriesGoesOn } ?? false
        let done = await perform {
            let reply: PlanCancelResponse = try await api.request(PlansEndpoints.cancel(
                id: planId,
                note: note,
                keepRepeating: keepRepeating
            ))
            (next, tableQuestion) = (reply.nextPlanId, reply.tableQuestion)
            await load()
        }
        guard done else { return false }
        if !keepRepeating {
            notice = "Plan cancelled. Everyone has been told."
        } else if next == nil {
            notice = wasLast ? PlanRepeatCopy.lastDateToast : PlanRepeatCopy.notPostedToast
        } else {
            // The next date's screen opens at once and says it (PlanScreen.openNext).
            nextPlanId = next
        }
        return true
    }

    func remove(requestId: String) async -> Bool {
        await perform {
            _ = try await api.request(PlansEndpoints.remove(planId: planId, requestId: requestId), as: EmptyResponse.self)
            await load()
        }
    }

    func update(_ body: UpdatePlanBody) async -> Bool {
        await perform {
            let updated: PlanDetailDTO = try await api.request(PlansEndpoints.update(id: planId, body))
            plan = updated
        }
    }

    /// Plans for the holidays B1: staff mark a guest's free thing used. It can't be undone.
    func markDealUsed(requestId: String) async -> Bool {
        await perform {
            _ = try await api.request(PlansEndpoints.dealUsed(planId: planId, requestId: requestId), as: PlanDealUsedResponse.self)
            await load()
        }
    }

    /// The request behind someone going, for "Remove from plan".
    func requestId(for person: PlanPersonDTO) -> String? {
        person.requestId
    }

    // MARK: - Safety

    /// Files a report on the plan's post (the existing post report queue).
    func report(reason: String) async -> Bool {
        await perform {
            _ = try await api.request(PlansEndpoints.report(planId: planId, reason: reason), as: EmptyResponse.self)
        }
    }

    /// Blocks the host: their plans and requests disappear both ways.
    func blockHost() async -> Bool {
        guard let hostId = card?.host.userId else { return false }
        return await perform {
            _ = try await api.request(BlocksEndpoints.block(userId: hostId), as: EmptyResponse.self)
            store.markStale(topics: [ScreenTopic.profileMe, ScreenTopic.chats])
        }
    }

    // MARK: - Helpers

    func perform(_ work: () async throws -> Void) async -> Bool {
        isWorking = true
        actionError = nil
        defer { isWorking = false }
        do {
            try await work()
            PlansStoreReads.changed(planId: planId, store: store)
            return true
        } catch {
            actionError = PlanErrors.sentence(for: error)
            return false
        }
    }
}

// MARK: - Claiming an invitation

extension PlanScreenViewModel {
    /// Opened from an email or text invitation (`?invite=`): it becomes this account's. Someone else already used
    /// it, or the host took it back: the plan opens as any shared plan does, with a sentence saying so.
    func claimInvite(token: String) async {
        await claim(PlansEndpoints.claimInvite(planId: planId, token: token), openLink: false)
    }

    /// The plan's one link for everyone, opened in the app (contract 6.9): an invitation for this account, then the
    /// plan as it now reads. Every refusal is `404 invite_unavailable`; the screen then says the invitation is gone.
    func claimOpenLink(token: String) async {
        await claim(PlansEndpoints.claimOpenLink(planId: planId, open: token), openLink: true)
    }

    private func claim(_ endpoint: Endpoint, openLink: Bool) async {
        do {
            let reply: PlanInvitePlanResponse = try await api.request(endpoint)
            plan = reply.plan
            phase = .loaded
            PlansStoreReads.changed(planId: planId, store: store)
        } catch let error as APIError {
            switch error {
            case .notFound where openLink:
                openLinkRefused = true
                notice = "This invitation isn't available anymore."
            case .notFound:
                notice = "This invitation isn't available anymore. You can still ask to join."
            case let .clientError(_, body) where PlanErrors.code(in: body) == "needs_verified_address":
                // A playdate they can't see yet: the invitation is theirs, and the screen says to verify (J9).
                break
            case .clientError:
                notice = error.errorDescription
            default:
                break
            }
        } catch {
            return
        }
    }
}

/// A plan's 404: `{ error, message, plan? }`; for a playdate the viewer
/// can't see yet, `plan` holds only its kind and city.
struct PlanNotFoundDTO: Decodable {
    struct Teaser: Decodable {
        let kind: String?
        let city: String?
    }

    let error: String?
    let plan: Teaser?
    /// The host's first name when the viewer holds an invitation to the playdate.
    let invitedBy: String?

    enum CodingKeys: String, CodingKey {
        case error
        case plan
        case invitedBy = "invited_by"
    }
}

/// An earlier request, to start "Change who's coming" from.
struct PlanAskPrefill: Equatable {
    let partySize: Int
    let note: String?
    let kidsCount: Int?
    let kidsAgeBands: [PlanKidsAgeBand]
}

/// Which plans already played their reveal for this account.
@MainActor
enum PlanReveal {
    static func hasPlayed(_ planId: String) -> Bool {
        played.contains(planId.lowercased())
    }

    static func markPlayed(_ planId: String) {
        var ids = played
        ids.insert(planId.lowercased())
        UserDefaults.standard.set(Array(ids.suffix(200)), forKey: key)
    }

    private static var played: Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: key) ?? [])
    }

    private static var key: String {
        "pantopus.plans.revealed.\(ScreenStore.accountKey)"
    }
}

extension ScreenStore {
    /// The signed-in account, for per-account keys on the phone.
    static var accountKey: String {
        account(of: AuthManager.shared) ?? "anon"
    }
}
