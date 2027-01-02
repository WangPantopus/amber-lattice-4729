//
//  CrewDaySeasonModel.swift
//  Pantopus
//

import Foundation
import Observation

extension CrewDayAsked {
    @MainActor var isCurrentReader: Bool {
        account != nil && account == CrewDayReports.shared.account && session == AuthManager.shared.requestSessionGeneration
    }
}

private extension CrewDaySeasonPlanDTO.Credit {
    func fits(price: Int) -> Bool {
        guard homeCents > 0, capCents >= homeCents, capCents <= price, capCents.isMultiple(of: homeCents),
              capCents / homeCents <= 500, homesLeft >= 0, text?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
        else { return false }
        var left = capCents / homeCents
        for day in days {
            guard (0...100).contains(day.homes), day.homes <= left else { return false }
            left -= day.homes
        }
        return homesLeft <= left
    }
}

extension CrewDaySeasonPlanDTO {
    private func named(_ plan: Plan) -> Bool {
        let names = plans.map { plan in
            let visible = (plan.label ?? "").unicodeScalars.filter { $0.properties.generalCategory != .format }
            return String(String.UnicodeScalarView(visible))
                .split(whereSeparator: \.isWhitespace)
                .joined(separator: " ")
                .folding(options: [.caseInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX"))
                .precomposedStringWithCanonicalMapping
        }
        return plans.filter { $0.locationId == plan.locationId } == [plan]
            && (names.count == 1 || (!names.contains("") && Set(names).count == names.count))
    }

    func terms(_ plan: Plan) -> CrewDaySeasonChange? {
        guard named(plan), UUID(uuidString: plan.locationId) != nil, plan.revision == 181,
              let revision = plan.planRevision, !revision.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              plan.priceCents > 0, let paid = plan.paidThrough, Self.date(paid) != nil else { return nil }
        return CrewDaySeasonChange(locationId: plan.locationId, priceCents: plan.priceCents, planRevision: revision)
    }

    private static func date(_ text: String) -> Date? {
        (try? Date(text, strategy: .iso8601))
            ?? (try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
    }

    func question(_ plan: Plan) -> String? {
        guard terms(plan) != nil else { return nil }
        let words: String?
        switch plan.status {
        case "active" where plan.can?.pause == true: words = plan.pauseText
        case "paused", "ending": words = plan.can?.resume == true ? plan.resumeText : nil
        default: return nil
        }
        return words?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false ? words : nil
    }

    /// The list supplies candidate days only. No editor opens until the server explicitly binds the chosen day.
    func paidMonth(_ credit: Credit) -> (plan: Plan, month: Month)? {
        guard credits.canEdit == true, UUID(uuidString: credit.cycleId) != nil,
              credits.cycles.filter({ $0.cycleId == credit.cycleId }) == [credit],
              let plan = plans.first(where: { $0.locationId == credit.locationId }), terms(plan) != nil,
              plan.can?.credits == true, plan.status == "active",
              let paid = plan.paidThrough, let through = Self.date(paid), through > Date(),
              let month = cycles.first(where: { $0.id == credit.cycleId }),
              cycles.filter({ $0.id == credit.cycleId }).count == 1, month.locationId == plan.locationId,
              !month.over, month.refundedCents == 0, month.priceCents == plan.priceCents,
              month.tier == nil || month.tier == plan.tier,
              !month.startsOn.isEmpty, month.startsOn <= month.endsOn, month.endsOn == credit.endsOn,
              credit.fits(price: month.priceCents) else { return nil }
        return (plan, month)
    }

    func candidates(_ days: [CrewDayCardDTO], for credit: Credit) -> [CrewDayCardDTO] {
        guard let (_, month) = paidMonth(credit) else { return [] }
        return days.filter { day in
            guard let date = day.serviceDate, month.startsOn <= date, date <= month.endsOn, UUID(uuidString: day.id) != nil,
                  days.filter({ $0.id == day.id }).count == 1, !day.title.isEmpty, !day.dateText.isEmpty,
                  ["draft", "awaiting_crew", "pending_review", "open"].contains(day.status ?? "") else { return false }
            let existing = credits.cycles.flatMap(\.days).filter { $0.crewDayId == day.id }
            return existing.isEmpty ? credit.homesLeft > 0 : existing.count == 1 && credit.days.contains(existing[0])
        }
    }
}

struct CrewDaySeasonReview: Identifiable {
    struct Allocation {
        let day: CrewDayCardDTO
        let credit: CrewDaySeasonPlanDTO.Credit
        let month: CrewDaySeasonPlanDTO.Month
        var target: CrewDaySeasonPlanDTO.Target?

        var maximum: Int {
            min(100, current + credit.homesLeft)
        }

        func allows(_ homes: Int) -> Bool {
            target != nil && (0...maximum).contains(homes) && current != homes
        }

        var current: Int {
            credit.days.first { $0.crewDayId == day.id }?.homes ?? 0
        }
    }

    let id = UUID()
    let plan: CrewDaySeasonPlanDTO.Plan
    let text: String
    var allocation: Allocation?

    func endpoint(
        _ routes: CrewDaySeasonEndpoints,
        _ terms: CrewDaySeasonChange,
        homes: Int?,
        check: @escaping @MainActor @Sendable () throws -> Void
    ) -> Endpoint? {
        guard let allocation else { return routes.plan(terms, pause: plan.status == "active", check: check) }
        guard let homes else { return nil }
        var body = terms
        body.homes = homes
        return routes.setCredit(body, dayId: allocation.day.id, check: check)
    }

    func verified(on page: CrewDaySeasonPlanDTO, days: [CrewDayCardDTO], opening: Bool) -> CrewDaySeasonChange? {
        guard var terms = page.terms(plan) else { return nil }
        guard let allocation else { return page.question(plan) == text ? terms : nil }
        let (day, credit) = (allocation.day, allocation.credit)
        guard let target = page.creditTarget, target.crewDayId == day.id, target.locationId == plan.locationId,
              target.cycleId == credit.cycleId, !target.creditRevision.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              target.homeCents == credit.homeCents, target.capCents == credit.capCents, let match = page.paidMonth(credit),
              match.plan == plan, match.month == allocation.month, page.candidates(days, for: credit).contains(day)
        else { return nil }
        if !opening {
            guard let shown = allocation.target, shown == target, shown.creditRevision.utf8.elementsEqual(target.creditRevision.utf8)
            else { return nil }
        }
        terms.cycleId = target.cycleId
        terms.creditRevision = target.creditRevision
        terms.homeCents = target.homeCents
        terms.capCents = target.capCents
        return terms
    }
}

/// The list itself has no billing authority. Ask the private page, including for someone who can read statements only.
@MainActor
@Observable
final class CrewDaySeasonEntry {
    var allowed: Bool {
        found && reader.isCurrentReader
    }

    private var found = false
    private let reader = CrewDayReports.shared.asked
    private var turn = 0

    func look(_ businessId: String, available: Bool) async {
        turn += 1
        let asked = turn
        guard available, reader.isCurrentReader else {
            found = false
            return
        }
        let page: CrewDaySeasonPlanDTO? = try? await APIClient.shared.request(
            CrewDaySeasonEndpoints(businessId: businessId).read(), expectedSessionGeneration: reader.session
        )
        guard asked == turn else { return }
        found = !Task.isCancelled && page != nil && reader.isCurrentReader
    }
}

@MainActor
@Observable
final class CrewDaySeasonModel {
    private(set) var phase = CrewDayPhase<CrewDaySeasonPlanDTO>.loading
    private(set) var days: [CrewDayCardDTO] = []
    private(set) var busy = false
    private(set) var problem: String?
    var review: CrewDaySeasonReview?
    let routes: CrewDaySeasonEndpoints
    private let reader = CrewDayReports.shared.asked
    private var turn = 0

    init(businessId: String) {
        routes = CrewDaySeasonEndpoints(businessId: businessId)
    }

    private func here(_ requested: Int) -> Bool {
        !Task.isCancelled && reader.isCurrentReader && turn == requested
    }

    var current: Bool {
        reader.isCurrentReader
    }

    func leaveForStatement(_ month: CrewDaySeasonPlanDTO.Month) -> Bool {
        guard here(turn), !busy, review == nil, UUID(uuidString: month.id) != nil,
              phase.value?.cycles.filter({ $0.id == month.id }) == [month] else { return false }
        clear()
        return true
    }

    private func denied() {
        clear()
        phase = .gone
    }

    func clear() {
        turn += 1
        phase = .loading
        days = []
        review = nil
        problem = nil
        busy = false
    }

    func load() async {
        guard current, review == nil, !busy else { return }
        turn += 1
        let asked = turn
        busy = true
        defer { if turn == asked { busy = false } }
        await reload(asked)
    }

    private func reload(_ asked: Int) async {
        guard here(asked) else { return }
        do {
            let page: CrewDaySeasonPlanDTO = try await APIClient.shared.request(routes.read(), expectedSessionGeneration: reader.session)
            guard here(asked) else { return }
            var available: [CrewDayCardDTO] = []
            if page.credits.canEdit == true, !page.credits.cycles.isEmpty {
                do {
                    available = try await candidates()
                } catch {
                    if CrewDayErrors.deniesAccess(error) { throw error }
                }
            }
            guard here(asked), review == nil else { return }
            (phase, days) = (.loaded(page), available)
        } catch {
            if current, CrewDayErrors.deniesAccess(error) { return denied() }
            guard here(asked) else { return }
            phase = .after(error, showing: .loading)
            days = []
        }
    }

    private func candidates() async throws -> [CrewDayCardDTO] {
        let list: CrewDayListDTO = try await APIClient.shared.request(
            CrewDayCrewEndpoints.list(businessId: routes.businessId), expectedSessionGeneration: reader.session
        )
        guard list.canEdit else { return [] }
        return list.needsYou + list.active + list.drafts
    }

    func ask(_ plan: CrewDaySeasonPlanDTO.Plan) {
        guard here(turn), !busy, review == nil, let text = phase.value?.question(plan) else { return }
        turn += 1
        problem = nil
        review = CrewDaySeasonReview(plan: plan, text: text)
    }

    func choose(_ day: CrewDayCardDTO, in credit: CrewDaySeasonPlanDTO.Credit) async {
        guard !busy, review == nil, let page = phase.value, let (plan, month) = page.paidMonth(credit),
              let text = credit.text, page.candidates(days, for: credit).contains(day) else { return }
        await proceed(CrewDaySeasonReview(plan: plan, text: text, allocation: .init(day: day, credit: credit, month: month)), homes: nil)
    }

    func save(_ choice: CrewDaySeasonReview, homes: Int?) async {
        guard !busy, review?.id == choice.id else { return }
        if let allocation = choice.allocation {
            guard let homes, allocation.allows(homes) else { return }
        }
        await proceed(choice, homes: homes)
    }

    /// The same read protects opening a day and sending its new allocation. A refusal consumes the old choice.
    private func proceed(_ choice: CrewDaySeasonReview, homes: Int?) async {
        turn += 1
        let asked = turn
        guard here(asked) else { return }
        busy = true
        problem = nil
        defer { if turn == asked { busy = false } }
        let dayId = choice.allocation?.day.id
        do {
            let latest = dayId == nil ? [] : try await candidates()
            guard here(asked) else { return }
            let current: CrewDaySeasonPlanDTO = try await APIClient.shared.request(
                routes.read(dayId: dayId), expectedSessionGeneration: reader.session
            )
            guard here(asked) else { return }
            let opening = dayId != nil && homes == nil
            guard let body = choice.verified(on: current, days: latest, opening: opening) else {
                throw CrewDayNotStarted(words: "The plan or day changed. Check the current terms and choose again.")
            }
            let check: @MainActor @Sendable () throws -> Void = { [weak self] in
                guard let self, here(asked), review?.id == choice.id else { throw CancellationError() }
            }
            if opening {
                var bound = choice
                bound.allocation?.target = current.creditTarget
                review = bound
                return
            }
            guard review?.id == choice.id, let endpoint = choice.endpoint(routes, body, homes: homes, check: check) else { return }
            let answer: CrewDaySeasonPlanDTO = try await APIClient.shared.request(endpoint, expectedSessionGeneration: reader.session)
            guard here(asked) else { return }
            review = nil
            phase = .loaded(answer)
            days = dayId == nil ? days : latest
        } catch {
            // One day that was deleted meanwhile says nothing of the plan, whose own read decides.
            let isDayGone = dayId != nil && CrewDayErrors.isGone(error)
            if current, !isDayGone, CrewDayErrors.deniesAccess(error) { return denied() }
            guard here(asked) else { return }
            review = nil
            days = []
            problem = isDayGone ? "That day isn't there any more. Choose again." : CrewDayErrors.message(error)
            phase = isDayGone ? .loading : .after(error, showing: .loading)
            await reload(asked)
        }
    }
}
