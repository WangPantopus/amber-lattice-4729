//
//  DispatchNeedModel.swift
//  Pantopus
//
//  "What do you need?" (Track A Sub-Wave 2A, spec §4 2A steps 1–3): the person's words go to the server, which
//  drafts the job (category, whether it needs a licensed pro, the home's allowed facts) and suggests where it goes: a
//  1-tap rebook of a business they paid before, 2–3 claimed local businesses to ask privately, or a local shop's
//  storefront (Wave D, never a second checkout). Nothing is sent to any business until the person approves the list.
//  One `client_request_id` goes with a draft across its retries, so a lost answer never makes two.
//

import Foundation
import Observation

@Observable
@MainActor
final class DispatchNeedModel {
    enum Step: Equatable {
        /// Writing what they need.
        case asking
        /// The server is drafting it.
        case drafting
        /// The draft, the person's to check and approve.
        case drafted
        /// Sent: the businesses were asked.
        case sent(DispatchDTO)
    }

    /// When the person would like it done (spec §5.1 `preferred_window`).
    enum When: String, CaseIterable, Identifiable {
        case soon
        case thisWeek
        case nextWeek
        case flexible

        var id: String {
            rawValue
        }

        var label: String {
            switch self {
            case .soon: "As soon as possible"
            case .thisWeek: "This week"
            case .nextWeek: "Next week"
            case .flexible: "No rush"
            }
        }

        func window(from now: Date = Date(), calendar: Calendar = .autoupdatingCurrent) -> DispatchWindowDTO {
            let day = calendar.startOfDay(for: now)
            func plus(_ days: Int) -> Date {
                calendar.date(byAdding: .day, value: days, to: day) ?? day
            }
            let iso = ISO8601DateFormatter()
            switch self {
            case .soon: return DispatchWindowDTO(startAt: iso.string(from: now), endAt: iso.string(from: plus(3)), label: label)
            case .thisWeek: return DispatchWindowDTO(startAt: iso.string(from: now), endAt: iso.string(from: plus(7)), label: label)
            case .nextWeek: return DispatchWindowDTO(startAt: iso.string(from: plus(7)), endAt: iso.string(from: plus(14)), label: label)
            case .flexible: return DispatchWindowDTO(label: label)
            }
        }
    }

    /// The most businesses one ask goes to from the picker (spec §4 2A: "2–3").
    static let mostPicked = 3

    private(set) var step: Step = .asking
    var prompt = ""
    private(set) var draft: DispatchDraftResponse?
    /// The businesses ticked in the picker.
    private(set) var picked: Set<String> = []
    /// The picker shows beside the 1-tap rebook only when asked for.
    private(set) var showsOthers = false
    var when: When?
    private(set) var isSending = false
    /// What went wrong, in the server's words when it sent some.
    var problem: String?
    /// What went wrong is that they have no verified home yet: the sheet offers the way to one.
    private(set) var needsHome = false
    /// The routes are off for this person (404): the sheet closes.
    private(set) var isOff = false
    /// Photos for the ask (optional), already sent and stripped of their location.
    let photos = DispatchPhotoTray()
    /// The want made for something to buy or borrow, with what is near (2C).
    private(set) var want: GoodsWantAnswer?
    /// 2B paid help: what the person offers, in dollars as typed.
    var offerText = ""
    /// 2B: one crew asked for a set day that others near them may join.
    var startsCrewDay = false
    /// 2B: the Crew Day's date (one day within five days, 8 AM to 4 PM).
    var crewDate = Calendar.current.date(byAdding: .day, value: 1, to: Date()) ?? Date()
    /// 2B: the person chose to ask businesses instead of people.
    private(set) var asksBusinesses = false

    let homeId: String?
    private let api: APIClient
    /// The words a request id was made for: a retry of the same words keeps it.
    @ObservationIgnored private var pending: (prompt: String, id: String)?

    init(homeId: String?, prompt: String = "", api: APIClient = .shared) {
        self.homeId = homeId
        self.prompt = prompt
        self.api = api
    }

    var canDraft: Bool {
        prompt.trimmingCharacters(in: .whitespacesAndNewlines).count >= 3 && step != .drafting && !photos.isSending
    }

    // MARK: - Drafting

    func makeDraft() async {
        let words = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard words.count >= 3, step != .drafting else { return }
        let key = ([words] + photos.fileIds).joined(separator: "|")
        if pending?.prompt != key { pending = (key, UUID().uuidString.lowercased()) }
        guard let requestId = pending?.id else { return }
        problem = nil
        needsHome = false
        step = .drafting
        let body = DispatchDraftBody(
            prompt: String(words.prefix(2000)),
            dispatchKind: nil,
            homeId: homeId,
            photoFileIds: photos.fileIds.isEmpty ? nil : photos.fileIds,
            rebookBusinessId: nil,
            clientRequestId: requestId
        )
        do {
            let answer: DispatchDraftResponse = try await api.request(DispatchEndpoints.draft(body))
            draft = answer
            showsOthers = answer.rebook == nil
            picked = Self.firstPicks(answer.rebook == nil ? answer.businesses : [])
            want = nil
            if answer.goods?.hasContent != true, answer.suggestedRoute == "wave_d_storefront" { await lookNearby(words) }
            step = .drafted
        } catch {
            step = .asking
            if DispatchFailure.isOff(error) {
                DispatchFlags.shared.noteOff()
                isOff = true
                return
            }
            needsHome = DispatchFailure.needsHome(error)
            problem = DispatchFailure.message(error, fallback: "Couldn't read that. Try again.")
        }
    }

    /// Back to the words, to say it differently.
    func editWords() {
        step = .asking
        problem = nil
    }

    /// The server's own picks (`preselected`), up to three; none when it suggested none.
    private static func firstPicks(_ businesses: [DispatchCandidateDTO.Business]) -> Set<String> {
        Set(businesses.filter(\.preselected).map(\.id).prefix(mostPicked))
    }

    // MARK: - Choosing

    var businesses: [DispatchCandidateDTO.Business] {
        draft?.businesses ?? []
    }

    /// Businesses to pick from beside the rebook: the rebook business is its own card.
    var otherBusinesses: [DispatchCandidateDTO.Business] {
        businesses.filter { $0.id != draft?.rebook?.id }
    }

    /// The list the picker shows: everyone, or everyone but the rebook business once "Ask others" was tapped.
    var pickable: [DispatchCandidateDTO.Business] {
        draft?.rebook == nil ? businesses : otherBusinesses
    }

    func isPicked(_ id: String) -> Bool {
        picked.contains(id)
    }

    func canPick(_ id: String) -> Bool {
        picked.contains(id) || picked.count < Self.mostPicked
    }

    func toggle(_ id: String) {
        if picked.contains(id) {
            picked.remove(id)
        } else if picked.count < Self.mostPicked {
            picked.insert(id)
        }
    }

    func showOthers() {
        showsOthers = true
        picked = Set(otherBusinesses.prefix(Self.mostPicked).map(\.id))
    }

    /// The draft says the job's time already ("this week"): the app doesn't ask again.
    var draftWindowLabel: String? {
        draft?.dispatch?.scope?.preferredWindow?.shown
    }

    // MARK: - Sending

    /// Sends the draft privately to `ids` (the rebook alone, or the ticked businesses).
    func send(to ids: [String]) async {
        guard let dispatch = draft?.dispatch, !ids.isEmpty, !isSending else { return }
        problem = nil
        isSending = true
        defer { isSending = false }
        let body = DispatchRouteBody(selectedBusinessIds: ids, preferredWindow: when?.window())
        do {
            let answer: DispatchEnvelope = try await api.request(DispatchEndpoints.route(id: dispatch.id, body: body))
            step = .sent(answer.dispatch ?? dispatch)
        } catch {
            if DispatchFailure.isOff(error) {
                DispatchFlags.shared.noteOff()
                isOff = true
                return
            }
            // It may have gone through before the answer was lost: what the server says now decides.
            if let now = try? await api.request(DispatchEndpoints.dispatch(id: dispatch.id), as: DispatchEnvelope.self).dispatch,
               now.status != "drafting" {
                step = .sent(now)
                return
            }
            problem = DispatchFailure.message(error, fallback: "Couldn't send it. Try again.")
        }
    }

    func sendPicked() async {
        await send(to: pickable.map(\.id).filter { picked.contains($0) })
    }

    func sendRebook() async {
        guard let rebook = draft?.rebook else { return }
        await send(to: [rebook.id])
    }
}

// MARK: - 2B: asking people, and Crew Days

extension DispatchNeedModel {
    /// How many people near them could help (only ever a count; given at 3 or more, capped at 10).
    var peopleCount: Int? {
        for candidate in draft?.candidates ?? [] {
            if case let .people(count) = candidate { return count }
        }
        return nil
    }

    /// The draft suggests asking people (`favor` or `individual_paid`) and they haven't chosen businesses instead.
    var asksPeople: Bool {
        guard !asksBusinesses, peopleCount != nil else { return false }
        return draft?.suggestedRoute == "favor" || draft?.suggestedRoute == "individual_paid"
    }

    var isPaidHelp: Bool {
        draft?.suggestedRoute == "individual_paid"
    }

    /// Times people can be asked for: soon, within the hold's life for paid help (no "No rush").
    var peopleWhens: [When] {
        isPaidHelp ? [.soon, .thisWeek] : [.soon, .thisWeek, .nextWeek]
    }

    var offerCents: Int? {
        BusinessMoneyFormat.cents(fromDollars: offerText).flatMap { (500...50000).contains($0) ? $0 : nil }
    }

    var canAskPeople: Bool {
        guard when != nil || draftWindowLabel != nil, !isSending else { return false }
        return !isPaidHelp || offerCents != nil
    }

    func chooseBusinesses() {
        asksBusinesses = true
        showsOthers = true
    }

    /// Asks people privately. Paid help holds the card first: nobody is asked for a job that isn't funded.
    func askPeople() async {
        guard let dispatch = draft?.dispatch, canAskPeople else { return }
        var body = DispatchPeopleRouteBody(routeMode: isPaidHelp ? "individual_paid" : "favor")
        body.offerCents = isPaidHelp ? offerCents : nil
        body.preferredWindow = (when ?? .thisWeek).window()
        await routeWithHold(dispatch: dispatch, body: body)
    }

    /// Joins the Crew Day a crew already has near them: same crew, same window.
    func joinCrewDay(_ groupId: String) async {
        guard let dispatch = draft?.dispatch, !isSending else { return }
        await routeWithHold(dispatch: dispatch, body: DispatchPeopleRouteBody(crewDayGroupId: groupId))
    }

    /// Asks the one picked crew for a set day others near them may join (a window is required).
    func startCrewDay() async {
        guard let dispatch = draft?.dispatch, let id = pickable.map(\.id).first(where: { picked.contains($0) }) else { return }
        var body = DispatchPeopleRouteBody(selectedBusinessIds: [id], crewDay: true)
        body.preferredWindow = crewWindow
        await routeWithHold(dispatch: dispatch, body: body)
    }

    /// Route; when the server answers with a card hold to authorize first, the payment sheet, then the same body again.
    private func routeWithHold(dispatch: DispatchDTO, body: DispatchPeopleRouteBody) async {
        problem = nil
        isSending = true
        defer { isSending = false }
        do {
            var answer: DispatchPayAnswer = try await api.dispatchPayCall(DispatchEndpoints.routePeople(id: dispatch.id, body: body))
            if let sheet = answer.sheet {
                switch await CheckoutCoordinator().present(sheet.sheetParams) {
                case .paid:
                    answer = try await api.dispatchPayCall(DispatchEndpoints.routePeople(id: dispatch.id, body: body))
                case .canceled:
                    problem = "Nothing was held and nobody was asked."
                    return
                case let .declined(message), let .failed(message):
                    problem = message
                    return
                }
            }
            step = .sent(answer.dispatch ?? dispatch)
        } catch {
            if DispatchFailure.isOff(error) {
                DispatchFlags.shared.noteOff()
                isOff = true
                return
            }
            problem = DispatchFailure.message(error, fallback: "Couldn't ask. Try again.")
        }
    }

    /// One day, 8 AM to 4 PM on the device's clock (a Crew Day is one day of 12 hours at most within five days).
    var crewWindow: DispatchWindowDTO {
        let calendar = Calendar.current
        let day = calendar.startOfDay(for: crewDate)
        let start = calendar.date(bySettingHour: 8, minute: 0, second: 0, of: day) ?? day
        let end = calendar.date(bySettingHour: 16, minute: 0, second: 0, of: day) ?? day
        let iso = ISO8601DateFormatter()
        return DispatchWindowDTO(startAt: iso.string(from: start), endAt: iso.string(from: end))
    }

    // MARK: - 2C: items

    /// Something to buy or borrow: things people near them put up, matched privately (2C.13). A server whose draft
    /// already answers with them, or has no goods, leaves the draft as it is. What went wrong, when it did.
    @discardableResult
    private func lookNearby(_ words: String) async -> (any Error)? {
        let body = GoodsWantBody(prompt: String(words.prefix(2000)), homeId: homeId, clientRequestId: UUID().uuidString.lowercased())
        do {
            want = try await GigAdultAsk.send(DispatchGoodsEndpoints.want(body), api: api)
            return nil
        } catch {
            want = nil
            return error
        }
    }

    /// "Find one near me": the words go straight to the goods want (buy, rent or borrow), no job draft.
    func findNearby() async {
        let words = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard words.count >= 3, step != .drafting else { return }
        problem = nil
        needsHome = false
        draft = nil
        step = .drafting
        guard let failure = await lookNearby(words) else {
            step = .drafted
            return
        }
        step = .asking
        needsHome = DispatchFailure.needsHome(failure)
        problem = DispatchFailure.message(failure, fallback: "Couldn't look right now. Try again.")
    }

    /// The goods part of the answer: the draft's own, else the want's.
    var goods: DispatchDraftGoodsExtras? {
        draft?.goods?.hasContent == true ? draft?.goods : want?.goods
    }

    /// A want with nothing near: Demand Watch, a quiet heads-up when one comes up (D2-INV-4).
    func watchForOne() async {
        guard let dispatch = want?.dispatch ?? draft?.dispatch, !isSending else { return }
        problem = nil
        isSending = true
        defer { isSending = false }
        do {
            let answer: DispatchEnvelope = try await GigAdultAsk.send(DispatchGoodsEndpoints.watch(wantId: dispatch.id), api: api)
            step = .sent(answer.dispatch ?? dispatch)
        } catch {
            problem = DispatchFailure.message(error, fallback: "Couldn't set that up. Try again.")
        }
    }
}
