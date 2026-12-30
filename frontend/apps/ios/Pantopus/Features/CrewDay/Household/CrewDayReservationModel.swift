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
        var optionId: String
        var addOns: Set<String> = []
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
    private(set) var picks: [String: Pick] = [:]
    private(set) var first: String?
    /// Something new is picked, or what stands is being changed. Otherwise the page shows the reservation there is.
    private(set) var isPicking = false
    private var hasStarted = false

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

    private var isChanging: Bool {
        isPicking && ["open", "assigned"].contains(page?.mine?.status ?? "")
    }

    var offers: [CrewDayReservationPageDTO.Offer] {
        page?.offers ?? []
    }

    var most: Int {
        mode == .matchMe ? max(page?.most ?? 0, 2) : 1
    }

    // MARK: Reading

    func load() async {
        guard busy == nil else { return }
        do {
            let answer: CrewDayReservationAnswer = try await APIClient.shared.request(
                CrewDayEndpoints.reservation(request: requestId, homeId: homeId)
            )
            guard busy == nil else { return }
            phase = .loaded(answer.reservation)
            if !hasStarted { start(answer.reservation) }
            keepWhatIsThere()
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }

    private func start(_ page: CrewDayReservationPageDTO) {
        hasStarted = true
        homeId = page.homeId ?? page.homes.first?.id
        isPicking = page.mine == nil || (wanted != nil && page.mine?.status == "ended")
        if let wanted, let offer = page.offers.first(where: { $0.id == wanted }) { choose(offer) }
    }

    /// An offer that ended meanwhile isn't picked any more.
    private func keepWhatIsThere() {
        let there = Set(offers.filter { $0.can?.reserve == true }.map(\.id))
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
            picks = picks.filter { $0.key == kept }
        }
        if mode == .thisCrew { first = nil }
        problem = nil
    }

    func use(home id: String) async {
        guard id != homeId else { return }
        homeId = id
        (picks, first) = ([:], nil)
        await load()
    }

    /// Picks an offer or lets it go. With one crew the new one takes the other's place.
    func choose(_ offer: CrewDayReservationPageDTO.Offer) {
        problem = nil
        if picks[offer.id] != nil, mode == .matchMe {
            picks[offer.id] = nil
            if first == offer.id { first = nil }
            return
        }
        guard offer.can?.reserve == true, let option = offer.options.first(where: \.isSuggested) ?? offer.options.first else { return }
        if mode == .thisCrew { picks = [:] }
        guard picks.count < most else {
            problem = "Pick \(most) at most."
            return
        }
        if picks[offer.id] == nil { picks[offer.id] = Pick(optionId: option.id) }
        if mode == .matchMe, offer.works?.isFirst == true, first == nil { first = offer.id }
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

    /// Opens the form with what stands now, where the server says what was picked.
    func change() {
        guard let mine = page?.mine else { return }
        mode = mine.mode == Mode.matchMe.rawValue ? .matchMe : .thisCrew
        homeId = mine.homeId ?? homeId
        (picks, first) = ([:], nil)
        for one in mine.alternatives where one.state != "over" {
            guard let offer = offers.first(where: { $0.id == one.id }), offer.can?.reserve == true else { continue }
            let option = one.optionId ?? offer.options.first(where: \.isSuggested)?.id ?? offer.options.first?.id
            guard let option else { continue }
            picks[one.id] = Pick(optionId: option, addOns: Set(one.addOnIds))
            if one.isFirst { first = one.id }
        }
        begin()
    }

    func begin() {
        (isPicking, preview, hasAgreed, problem) = (true, nil, false, nil)
        wantsOtherCard = false
    }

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

    // MARK: The words, the card and the yes

    private var body: CrewDayReservationBody {
        CrewDayReservationBody(
            mode: mode.rawValue,
            homeId: homeId,
            options: offers.compactMap { offer in
                picks[offer.id].map {
                    .init(offerId: offer.id, optionId: $0.optionId, addOnIds: $0.addOns.sorted(), isFirst: first == offer.id)
                }
            }
        )
    }

    func showWords() async {
        guard busy == nil else { return }
        guard !picks.isEmpty, mode == .thisCrew || picks.count > 1 else {
            problem = mode == .thisCrew ? "Pick a crew and a day first." : "Pick at least two days, or reserve one crew."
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
        let answer: CrewDayReservationPreviewAnswer = try await APIClient.shared.request(CrewDayEndpoints.preview(request: requestId, body))
        return answer.preview
    }

    /// The yes to exactly the words on the page. A change keeps the card there is.
    func agree() async {
        guard busy == nil, let preview, hasAgreed else { return }
        problem = nil
        card.problem = nil
        let keeps = keptCard != nil && !wantsOtherCard
        var yes = body
        (yes.version, yes.consent) = (preview.version, true)
        if !keeps {
            guard let setup = await card.save(CrewDayEndpoints.reservationCard(request: requestId)) else {
                problem = card.problem
                return
            }
            yes.setupIntentId = setup
        }
        busy = "reserve"
        do {
            let answer: CrewDayReservationAnswer = try await APIClient.shared.request(
                CrewDayEndpoints.reserve(request: requestId, yes, changes: isChanging)
            )
            card.forget()
            busy = nil
            took(answer.reservation, done: keeps ? "Changed. Nothing is held or charged." : "Reserved. Nothing is held or charged.")
        } catch {
            await refused(error)
        }
    }

    private func refused(_ error: any Error) async {
        let code = CrewDayErrors.code(error)
        problem = CrewDayErrors.message(error)
        if code == "PAYMENT_METHOD_INVALID" { card.forget() }
        hasAgreed = false
        // Other words now: they are shown and asked again. Never a yes to words that weren't on the page.
        if code == "CHANGED" {
            problem = "A price or a day just changed. Read it again before you reserve."
            preview = try? await words()
            busy = nil
            return
        }
        let before = page?.mine
        busy = nil
        await load()
        guard isUnanswered(error) else { return }
        // It may have arrived all the same: then the reservation stands on the page.
        if let mine = page?.mine, mine != before, mine.status != "ended" {
            stopChanging()
        } else {
            problem = "We don't know whether that worked. Look at your request before you try again."
        }
    }

    private func isUnanswered(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .transport, .invalidResponse, .server, .retriesExhausted: true
        default: false
        }
    }

    func leave() async {
        guard busy == nil else { return }
        busy = "leave"
        problem = nil
        do {
            let answer: CrewDayReservationAnswer = try await APIClient.shared.request(CrewDayEndpoints.leaveReservation(request: requestId))
            busy = nil
            took(answer.reservation, done: "You left. Nothing was charged.")
        } catch {
            busy = nil
            problem = CrewDayErrors.message(error)
            await load()
        }
    }

    private func took(_ page: CrewDayReservationPageDTO, done: String) {
        phase = .loaded(page)
        (picks, first) = ([:], nil)
        (isPicking, preview, hasAgreed) = (page.mine == nil, nil, false)
        toast = ToastMessage(text: done, kind: .success)
        NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
    }
}
