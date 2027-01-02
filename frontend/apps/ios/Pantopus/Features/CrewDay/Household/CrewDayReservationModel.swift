//
//  CrewDayReservationModel.swift
//  Pantopus
//
//  One reservation for a home before a crew has said yes: with one crew, or with any of the crews and days it picked.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayReservationModel {
    enum Mode: String {
        case thisCrew = "this_crew"
        case matchMe = "match_me"
    }

    struct Pick: Hashable {
        /// Nil until the person says what fits: nothing is picked for them that they could overlook.
        var optionId: String?
        var addOns: Set<String> = []
        /// What was reserved, where the server doesn't say which option that was: it is picked again.
        var reserved: String?
    }

    let requestId: String
    /// The offer whose "Reserve" was pressed.
    private let wanted: String?
    private(set) var phase = CrewDayPhase<CrewDayReservationPageDTO>.loading
    private(set) var busy: String?
    /// The words that were just shown; nil while it still picks.
    private(set) var preview: CrewDayReservationPreviewDTO?
    var problem: String?
    var toast: ToastMessage?
    var hasAgreed = false
    /// Only while it changes: a card other than the one it has.
    var wantsOtherCard = false
    let card = CrewDayCardFlow()

    private(set) var mode = Mode.thisCrew
    private(set) var homeId: String?
    /// The home whose offers are on the page.
    private var readHome: String?
    private(set) var picks: [String: Pick] = [:]
    /// What was picked for a day that was let go: tapped again it comes back with its work and extras.
    private var letGo: [String: Pick] = [:]
    private(set) var first: String?
    /// Something new is picked, or what stands is being changed. Otherwise the page shows the reservation there is.
    private(set) var isPicking = false
    private var hasStarted = false
    /// A yes whose answer never came, by its number where it had one: nothing is sent again before its end is known.
    private(set) var unsure: Unsure?
    /// Whoever opened the page: nothing of it is read or agreed to for somebody who signed in meanwhile.
    private let session = AuthManager.shared.requestSessionGeneration
    /// Counts the reads, and the last one that is on the page or was overtaken by a step: an older answer never replaces it.
    private var turn = 0
    private var shown = 0

    struct Unsure: Equatable {
        let number: String?
        let homeId: String?
        let before: CrewDayReservationDTO?
    }

    init(requestId: String, offerId: String?) {
        self.requestId = requestId
        wanted = offerId
    }

    var page: CrewDayReservationPageDTO? {
        phase.value
    }

    /// The reservation on the page; one that ended stays only until something new is picked.
    var mine: CrewDayReservationDTO? {
        isPicking ? nil : page?.mine
    }

    /// The card that stays unless another one is wanted.
    var keptCard: String? {
        isChanging ? page?.mine?.card?.label : nil
    }

    /// What stands is being changed. The server then says that nothing new can be reserved, which isn't what is asked.
    var isChanging: Bool {
        isPicking && CrewDayReservationDTO.isUntouched(page?.mine)
    }

    /// The yes is on its way: nothing leads out of the page until its answer is there.
    var isSending: Bool {
        busy == "reserve" || busy == "leave" || busy == "check" || card.isWorking
    }

    private var reservable: [CrewDayReservationPageDTO.Offer] {
        offers.filter { $0.can?.reserve == true }
    }

    var canPick: Bool {
        page?.can?.reserve == true || (isChanging && page?.mine?.can?.change == true && !reservable.isEmpty)
    }

    /// With fewer than two days to pick from there is only the one crew.
    var canMatch: Bool {
        page?.can?.match == true
    }

    /// What the page is on now: each starts at its top, also when other words take the place of those that were read.
    var step: String {
        mine != nil ? "mine" : preview?.version ?? "picking"
    }

    var offers: [CrewDayReservationPageDTO.Offer] {
        page?.offers ?? []
    }

    var most: Int {
        mode == .matchMe ? max(page?.most ?? 0, 2) : 1
    }

    private var isCurrent: Bool {
        session == AuthManager.shared.requestSessionGeneration
    }

    /// Somebody else signed in, or the request isn't this reader's any more.
    func forget() {
        (phase, shown) = (.gone, turn)
        (picks, letGo, first) = ([:], [:], nil)
        (isPicking, preview, hasAgreed, unsure, problem) = (false, nil, false, nil, nil)
        card.forget()
    }

    // MARK: Reading

    func load() async {
        guard isCurrent else { return forget() }
        guard busy == nil, unsure == nil else { return }
        let asked = homeId
        turn += 1
        let mine = turn
        do {
            // Without a home the server answers for the one that has a reservation.
            let answer: CrewDayReservationAnswer = try await APIClient.shared.request(
                CrewDayEndpoints.reservation(request: requestId, homeId: homeId), expectedSessionGeneration: session
            )
            // Another home was picked meanwhile: its own read is on the way.
            guard busy == nil, asked == homeId, mine > shown else { return }
            let before = page?.mine
            (phase, shown) = (.loaded(answer.reservation), mine)
            if !hasStarted { start(answer.reservation) } else { keepWhatStands(before: before) }
            keepWhatIsThere()
            readHome = homeId
        } catch is CancellationError {
            return
        } catch {
            guard asked == homeId, mine > shown || CrewDayErrors.deniesAccess(error) else { return }
            if CrewDayErrors.deniesAccess(error) { forget() }
            phase = .after(error, showing: phase)
        }
    }

    private func start(_ page: CrewDayReservationPageDTO) {
        hasStarted = true
        homeId = page.mine?.homeId ?? page.homeId ?? page.homes.first?.id
        isPicking = page.mine == nil || (wanted != nil && page.mine?.status == "ended")
        if let wanted, let offer = page.offers.first(where: { $0.id == wanted }) { choose(offer) }
    }

    /// Reserved meanwhile on another phone, or a crew is checking it now: the page shows that instead of the form.
    private func keepWhatStands(before: CrewDayReservationDTO?) {
        guard isPicking, let mine = page?.mine, mine.status != "ended" else { return }
        guard mine.can?.change != true || before == nil || before?.id != mine.id || before?.status == "ended" else { return }
        (isPicking, preview, hasAgreed) = (false, nil, false)
    }

    /// An offer that ended meanwhile isn't picked any more; what else was picked stays.
    private func keepWhatIsThere() {
        if isPicking, mode == .matchMe, !canMatch { use(.thisCrew) }
        let there = Set(reservable.map(\.id))
        guard !Set(picks.keys).isSubset(of: there) else { return }
        picks = picks.filter { there.contains($0.key) }
        if let first, picks[first] == nil { self.first = nil }
        backToPicking()
    }

    // MARK: Picking

    func use(_ mode: Mode) {
        guard mode != self.mode else { return }
        self.mode = mode
        if mode == .thisCrew, picks.count > 1 {
            let kept = first ?? offers.first { picks[$0.id] != nil }?.id
            letGo.merge(picks) { $1 }
            picks = picks.filter { $0.key == kept }
        }
        if mode == .thisCrew { first = nil }
        problem = nil
    }

    func use(home id: String) async {
        guard id != homeId, busy == nil, unsure == nil else { return }
        homeId = id
        (picks, letGo, first) = ([:], [:], nil)
        problem = nil
        await load()
        // Without its answer the offers on the page are still the other home's.
        guard homeId == id, readHome != id, page != nil else { return }
        homeId = readHome
        problem = "We couldn't look up that home. Check your connection and pick it again."
    }

    /// Picks an offer or lets it go. With one crew the new one takes the other's place.
    func choose(_ offer: CrewDayReservationPageDTO.Offer) {
        problem = nil
        if picks[offer.id] != nil {
            // The one crew stays picked, with its work and extras.
            guard mode == .matchMe else { return }
            letGo[offer.id] = picks[offer.id]
            picks[offer.id] = nil
            if first == offer.id { first = nil }
            return
        }
        guard offer.can?.reserve == true, !offer.options.isEmpty else { return }
        if mode == .thisCrew {
            letGo.merge(picks) { $1 }
            picks = [:]
        }
        guard picks.count < most else {
            problem = "Pick \(most) at most."
            return
        }
        picks[offer.id] = letGo[offer.id] ?? Pick(optionId: offer.fitting?.id)
        if mode == .matchMe, offer.works?.isFirst == true, first == nil { first = offer.id }
    }

    /// Opens the form with what stands now, where the server says what was picked.
    func change() {
        guard let mine = page?.mine else { return }
        begin()
        mode = mine.mode == Mode.matchMe.rawValue ? .matchMe : .thisCrew
        homeId = mine.homeId ?? homeId
        (picks, letGo, first) = ([:], [:], nil)
        for one in mine.alternatives where one.state != "over" {
            guard let offer = offers.first(where: { $0.id == one.id }), offer.can?.reserve == true else { continue }
            // What isn't known is asked again. Filling something in would quietly change what this home reserved.
            if let option = one.optionId, let addOns = one.addOnIds, offer.options.contains(where: { $0.id == option }) {
                picks[one.id] = Pick(optionId: option, addOns: Set(addOns))
            } else {
                picks[one.id] = Pick(reserved: one.workText)
            }
            if one.isFirst { first = one.id }
        }
        if mode == .matchMe, !canMatch { use(.thisCrew) }
    }

    func begin() {
        (isPicking, preview, hasAgreed, problem) = (true, nil, false, nil)
        wantsOtherCard = false
    }

    // MARK: The words, the card and the yes

    private var body: CrewDayReservationBody {
        CrewDayReservationBody(
            mode: mode.rawValue,
            homeId: homeId,
            options: offers.compactMap { offer in
                guard let pick = picks[offer.id], let option = pick.optionId else { return nil }
                return .init(offerId: offer.id, optionId: option, addOnIds: pick.addOns.sorted(), isFirst: first == offer.id)
            }
        )
    }

    func showWords() async {
        guard busy == nil else { return }
        guard !picks.isEmpty, mode == .thisCrew || picks.count > 1 else {
            problem = mode == .thisCrew ? "Pick a crew and a day first." : "Pick at least two days, or reserve one crew."
            return
        }
        if let open = offers.first(where: { picks[$0.id] != nil && picks[$0.id]?.optionId == nil }) {
            problem = "Pick what fits your home at \(open.crew?.name ?? "this crew")."
            return
        }
        busy = "preview"
        problem = nil
        do {
            preview = try await words()
            hasAgreed = false
            busy = nil
        } catch {
            busy = nil
            problem = CrewDayErrors.message(error)
            await load()
        }
    }

    private func words() async throws -> CrewDayReservationPreviewDTO {
        let answer: CrewDayReservationPreviewAnswer = try await APIClient.shared.request(
            CrewDayEndpoints.preview(request: requestId, body), expectedSessionGeneration: session
        )
        return answer.preview
    }

    /// The yes to exactly the words on the page. A change keeps the card there is.
    func agree() async {
        guard busy == nil, unsure == nil, isCurrent, let preview, hasAgreed else { return }
        problem = nil
        card.problem = nil
        let keeps = keptCard != nil && !wantsOtherCard
        var yes = body
        (yes.version, yes.consent) = (preview.version, true)
        if !keeps {
            guard let setup = await card.save(
                for: requestId,
                CrewDayEndpoints.reservationCard(request: requestId),
                isWanted: { self.isCurrent && self.preview == preview }
            ) else {
                problem = card.problem
                return
            }
            guard isCurrent, self.preview == preview else { return }
            yes.setupIntentId = setup
        }
        if page?.tries?.contains(isChanging ? "change" : "make") == true { yes.number = UUID().uuidString.lowercased() }
        busy = "reserve"
        do {
            let answer: CrewDayReservationAnswer = try await APIClient.shared.request(
                CrewDayEndpoints.reserve(request: requestId, yes, changes: isChanging), expectedSessionGeneration: session
            )
            card.forget()
            busy = nil
            took(answer.reservation, done: CrewDayReservationDTO.doneText(answer.reservation.mine))
        } catch {
            await refused(error, yes)
        }
    }

    private func refused(_ error: any Error, _ yes: CrewDayReservationBody) async {
        if CrewDayErrors.leavesOpen(error), CrewDayTryDTO.from(error)?.known != true {
            unsure = Unsure(number: yes.number, homeId: yes.homeId, before: page?.mine)
            hasAgreed = false
            busy = nil
            return await checkAgain()
        }
        let code = CrewDayErrors.code(error)
        problem = CrewDayErrors.message(error)
        // A form that was open too long is over as well: the next press opens a fresh one.
        if ["PAYMENT_METHOD_INVALID", "WALLET_FORM_OLD"].contains(code ?? "") { card.forget() }
        // That card is never sent again, and the next form takes a typed one only.
        if code == "WALLET_NOT_HERE" { card.requireTypedReview() }
        hasAgreed = false
        // Other words now: they are shown and asked again. Never a yes to words that weren't on the page.
        if code == "CHANGED" {
            problem = "A price or a day just changed. Read it again before you reserve."
            preview = try? await words()
            busy = nil
            return
        }
        busy = nil
        await load()
    }

    /// What a step brought. A read that began before it is older.
    private func show(_ page: CrewDayReservationPageDTO) {
        (phase, shown) = (.loaded(page), turn)
    }

    private func took(_ page: CrewDayReservationPageDTO, done: String) {
        show(page)
        (picks, letGo, first) = ([:], [:], nil)
        (isPicking, preview, hasAgreed) = (page.mine == nil, nil, false)
        toast = ToastMessage(text: done, kind: .success)
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }
}

// MARK: - Leaving, and an answer that never came

extension CrewDayReservationModel {
    func leave() async {
        guard busy == nil else { return }
        (busy, problem) = ("leave", nil)
        do {
            let answer: CrewDayReservationAnswer = try await APIClient.shared.request(
                CrewDayEndpoints.leaveReservation(request: requestId, homeId: page?.mine?.homeId), expectedSessionGeneration: session
            )
            busy = nil
            took(answer.reservation, done: "You left. Nothing was held or charged.")
        } catch {
            busy = nil
            await load()
            // It may have arrived with only its answer lost: the page says so then, and only one that still stands is a fault.
            let mayBeOut = CrewDayErrors.leavesOpen(error) || CrewDayErrors.code(error) == "NO_RESERVATION"
            guard mayBeOut, let page, (page.mine?.status ?? "ended") == "ended" else { return problem = CrewDayErrors.message(error) }
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        }
    }

    /// What became of a yes whose answer never came. With a number the server says it for certain, and closes one that never
    /// arrived. Without one only a reservation that stands by now is an answer.
    func checkAgain() async {
        guard busy == nil, isCurrent, let unsure else { return }
        busy = "check"
        problem = nil
        defer { busy = nil }
        let endpoint = unsure.number.map {
            CrewDayEndpoints.settleReservation(request: requestId, number: $0, homeId: unsure.homeId)
        } ?? CrewDayEndpoints.reservation(request: requestId, homeId: unsure.homeId)
        do {
            let answer: CrewDayReservationAnswer = try await APIClient.shared.request(endpoint, expectedSessionGeneration: session)
            if unsure.number != nil { settled(answer, unsure) } else { looked(answer.reservation, unsure) }
        } catch {
            guard !CrewDayErrors.deniesAccess(error) else { return forget() }
            problem = Self.unknown
        }
    }

    private static let unknown = "We don't know yet whether that worked. Check again in a moment."

    private func settled(_ answer: CrewDayReservationAnswer, _ unsure: Unsure) {
        guard let attempt = answer.attempt, attempt.id.lowercased() == unsure.number, attempt.known else {
            problem = Self.unknown
            return
        }
        self.unsure = nil
        if attempt.outcome == "done" {
            card.forget()
            return took(answer.reservation, done: CrewDayReservationDTO.doneText(answer.reservation.mine))
        }
        show(answer.reservation)
        preview = nil
        problem = attempt.text ?? "That didn't go through, and nothing was reserved. You can try again."
    }

    /// A server without numbers: what stands on the page is all there is to go by.
    private func looked(_ page: CrewDayReservationPageDTO, _ unsure: Unsure) {
        self.unsure = nil
        guard let mine = page.mine, mine != unsure.before, mine.status != "ended" else {
            // One home has one reservation, so another yes can't make a second one.
            show(page)
            preview = nil
            let isSafe = CrewDayReservationDTO.isUntouched(page.mine)
            problem = "We don't see it here. \(isSafe ? "Nothing is held or charged. " : "")Look at your request before you try again."
            return
        }
        card.forget()
        took(page, done: CrewDayReservationDTO.doneText(mine))
    }
}

extension CrewDayReservationModel {
    /// Nothing changes: the page shows what stands.
    func stopChanging() {
        (isPicking, preview, hasAgreed, problem) = (page?.mine == nil, nil, false, nil)
    }

    var isBackToMine: Bool {
        isPicking && page?.mine != nil
    }

    func backToPicking() {
        (preview, hasAgreed) = (nil, false)
    }

    func use(option: String, for offerId: String) {
        picks[offerId]?.optionId = option
    }

    func toggle(addOn: String, for offerId: String) {
        picks[offerId]?.addOns.formSymmetricDifference([addOn])
    }

    func prefer(_ offerId: String) {
        first = first == offerId ? nil : offerId
    }

    func total(_ offer: CrewDayReservationPageDTO.Offer) -> Int? {
        guard let pick = picks[offer.id], let option = offer.options.first(where: { $0.id == pick.optionId }) else { return nil }
        return option.priceCents + offer.addOns.filter { pick.addOns.contains($0.id) }.map(\.priceCents).reduce(0, +)
    }

    /// Each home once, also where it asked for the work and joined a neighbor's request too.
    var homes: [CrewDayReservationPageDTO.Home] {
        (page?.homes ?? []).reduce(into: []) { homes, home in
            if !homes.contains(where: { $0.id == home.id }) { homes.append(home) }
        }
    }

    /// The home it is for, where it has a name.
    var homeLabel: String? {
        homes.first { $0.id == homeId }?.label
    }
}

extension CrewDayReservationPageDTO.Offer {
    /// What a tap picks: the one that suits this home, or the only one there is.
    var fitting: CrewDayReservationPageDTO.Option? {
        options.first(where: \.isSuggested) ?? (options.count == 1 ? options.first : nil)
    }
}
