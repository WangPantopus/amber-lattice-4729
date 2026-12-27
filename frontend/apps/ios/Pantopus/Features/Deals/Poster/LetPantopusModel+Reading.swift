//
//  LetPantopusModel+Reading.swift
//  Pantopus
//
//  What the server says of the instructions on the sheet, and turning them on (`docs/product/deal-agent/02-pilot-contract.md`,
//  section 8, and `05-negotiation-contract.md`, section 7). The terms are read back a moment after each change: what Pantopus may do
//  stands above the button, and only that reading can be turned on.
//

import Foundation

extension LetPantopusModel {
    typealias Seen = DealPreviewResponse<PosterTerms>

    // MARK: Opening

    /// Something may have been stopped meanwhile.
    func readAgain() async {
        refusal = nil
        let before = readBackKey
        await read()
        // With other terms the sheet reads them back by itself.
        if readBackKey == before { await readBack() }
    }

    /// Changed or paused elsewhere: what it says now is read before anything is saved over it.
    private func readChanged(_ words: String) async {
        forgetReading()
        stage = .reading
        await read()
        changedElsewhere = words
        stoppedAt = .changed(words, after: stoppedAt)
    }

    /// What was read is about other terms, or too old.
    private func forgetReading() {
        (permission, readTerms, cardId) = (nil, nil, nil)
    }

    func read() async {
        guard case let .task(gigId, _) = subject else { return await readDraft() }
        guard stage != .ready else { return }
        stage = .reading
        do {
            async let detail: GigDetailResponse = api.request(GigsEndpoints.detail(id: gigId))
            var given = try await kept()
            guard whole == nil else { return }
            var seen = try await preview(given, gigId: gigId)
            // This task has instructions already: they are changed as they stand, not made twice.
            if ruleId == nil, let known = seen.ruleId {
                ruleId = known
                given = try await kept()
                guard whole == nil else { return }
                seen = try await preview(given, gigId: gigId)
            }
            isChange = ruleId != nil
            requirements = try await asked(of: detail.gig)
            opened = seen.terms
            if !isChange { opened.forgetSameTime() }
            limit = DealMoney.typed(cents: seen.terms.limitCents)
            must = Set(seen.terms.must ?? requirements.map(\.id))
            hasTouchedMust = false
            priority = seen.terms.priority
            negotiation = NegotiateDraft(seen.terms)
            if let until = DealTimes.date(seen.terms.until) { usualUntil = until }
            let gig = try await detail.gig
            latest = [gig.timeWindowStart ?? gig.scheduledStart, gig.deadline].compactMap { DealTimes.date($0) }.min()
            zone = gig.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
            speaksOfOffers = gig.priceStyle == .setPrice
            goal = (gig.title, Self.when(
                DealTimes.date(gig.timeWindowStart ?? gig.scheduledStart), DealTimes.date(gig.timeWindowEnd), zone: zone
            ))
            choices(in: seen)
            opened = terms
            // What was never said isn't wrong yet.
            show((seen.problems ?? []).filter { $0.field != "target_cents" })
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            stage = DealWords.isFull(error) ? .full(DealWords.reading(error)) : .unread(DealWords.reading(error))
        }
    }

    /// What the server says of a task that isn't posted: when comparing would end, on the clock at the task, and whether anything
    /// stands in the way. Without an answer this phone's own reckoning stays.
    private func readDraft() async {
        guard let task, levels.isEmpty else { return }
        do {
            let seen = try await Self.preview(terms, of: task, api: api)
            if let until = DealTimes.date(seen.terms.until), pickedUntil == nil { usualUntil = until }
            zone = seen.terms.zone.flatMap(TimeZone.init(identifier:)) ?? .current
            choices(in: seen)
            show((seen.problems ?? []).filter { $0.field != "target_cents" })
        } catch {
            guard !Task.isCancelled else { return }
            if DealWords.code(of: error) != nil {
                // "Pantopus can handle 5 at a time. Stop one first."
                refuse(DealWords.words(for: error), for: error)
            } else {
                // What it may do has to be read before it can be allowed.
                refuse(DealWords.unread, for: error)
            }
        }
    }

    /// What comes after "Handle everything", where the server has it: whether I may also book, on a page of its own.
    var asksToBook: Bool {
        negotiation.level == .handle && thenLine != nil
    }

    var thenLine: String? {
        levels.first { $0.id == .handle }?.then
    }

    /// The ways to be helped, and what such work usually costs.
    private func choices(in seen: Seen) {
        typical = seen.typical?.line
        (uses, suggestion, readTime) = (seen.uses ?? [], seen.suggestion, seen.terms.rest["prefer_time"])
        suggested = seen.suggestion("target_cents")
        levels = DealLevelChoice.from(seen.levels, handles: true).compactMap { choice in
            // In gray only where the task is why, or where it is what was chosen; before there is a task, not at all.
            if !choice.isOffered, subject == .draft || !speaksOfOffers && negotiation.level != choice.id { return nil }
            guard choice.id == .assist else { return choice }
            let line = DealWords.assist(isOffers: speaksOfOffers)
            return DealLevelChoice(id: .assist, title: choice.title, line: line, isOffered: true)
        }
    }

    static func preview(_ terms: PosterTerms, of task: DealTaskDraft, api: APIClient) async throws -> Seen {
        try await api.request(DealEndpoints.preview(DealPreviewBody(
            role: "poster",
            subject: DealPreviewBody.Subject(draft: task),
            terms: terms,
            deviceTimeZone: TimeZone.current.identifier,
            ruleId: nil,
            revision: nil
        )))
    }

    private func preview(_ terms: PosterTerms, gigId: String) async throws -> Seen {
        try await api.request(DealEndpoints.preview(DealPreviewBody(
            role: "poster",
            subject: DealPreviewBody.Subject(type: "gig", id: gigId),
            terms: terms,
            deviceTimeZone: TimeZone.current.identifier,
            ruleId: ruleId,
            revision: revision,
            said: said
        )))
    }

    /// The instructions this task has now, with the revision they were read at.
    private func kept() async throws -> PosterTerms {
        guard let ruleId else { return asked ?? PosterTerms() }
        let page: DealPageResponse = try await api.request(DealEndpoints.page(id: ruleId))
        revision = page.revision
        if !page.isEditable { whole = DealReviewModel(page: page, onlyLooks: page.state != "paused") }
        guard case let .poster(terms)? = page.terms else { return PosterTerms() }
        return terms
    }

    /// What helpers answer on this task, with the list's short words for "Must include".
    private func asked(of gig: GigDTO) async throws -> [Requirement] {
        let rows = (gig.requirements ?? []).filter { !$0.isPosters }
        guard !rows.isEmpty, let category = gig.category else { return [] }
        let list: GigRequirementsResponse? = try? await api.request(GigScopeEndpoints.requirements(category: category))
        return rows.map { row in
            let item = list?.items.first { $0.key == row.key }
            return Requirement(
                id: row.key, label: row.label, short: item?.short, isCore: item?.core == true, isSupply: row.kind == "supply"
            )
        }
    }

    // MARK: Reading them back

    /// The terms as they are asked for: what was shown, also where nobody changed it.
    private var wanted: PosterTerms {
        var wanted = terms
        guard subject != .draft else { return wanted }
        wanted.must = requirements.map(\.id).filter(must.contains)
        wanted.mustAll = wanted.must?.count == requirements.count
        wanted.until = DealTimes.iso(until)
        return wanted
    }

    /// What is on the screen; nil while there is nothing to read back.
    var readBackKey: PosterTerms? {
        stage == .ready && !levels.isEmpty ? wanted : nil
    }

    /// What stands under the terms is about exactly these.
    var isReadBack: Bool {
        readTerms != nil && readTerms == readBackKey
    }

    /// A moment after the last change.
    func readBack() async {
        guard let key = readBackKey, key != readTerms else { return }
        if permission == nil { refusal = nil }
        // Someone may still be typing; the first time there is nothing to wait for.
        if permission != nil { try? await Task.sleep(for: .milliseconds(700)) }
        guard !Task.isCancelled else { return }
        do {
            let seen: Seen
            if case let .task(gigId, _) = subject {
                seen = try await preview(key, gigId: gigId)
            } else if let task {
                seen = try await Self.preview(key, of: task, api: api)
            } else {
                return
            }
            guard !Task.isCancelled, key == readBackKey else { return }
            take(seen, for: key)
            // What isn't said yet is asked for once they try.
            show(found.filter { $0.field != "target_cents" || negotiation.target.isEmpty == false })
        } catch {
            guard !Task.isCancelled, key == readBackKey else { return }
            if DealWords.code(of: error) == "DEAL_CHANGED" {
                // In a task of its own: this one ends with the terms it reads back.
                Task { await readChanged(DealWords.words(for: error)) }
                return
            }
            forgetReading()
            refuse(DealWords.refused(error) == nil ? DealWords.unread : DealWords.words(for: error), for: error)
        }
    }

    private func take(_ seen: Seen, for key: PosterTerms) {
        permission = DealPermission(seen)
        (uses, suggestion, readTime) = (seen.uses ?? [], seen.suggestion, seen.terms.rest["prefer_time"])
        found = seen.problems ?? []
        cardId = seen.cardId
        readTerms = key
        refusal = nil
        problems = [:]
        let known = typical
        // The level's own line names the first offer, so it comes anew with the terms.
        choices(in: seen)
        typical = typical ?? known
        let negotiates = negotiation.level == .negotiate
        suggested = negotiates ? seen.suggestion("target_cents") : nil
        targetPlace = DealTargetPlace.after(targetPlace, isNegotiating: negotiates, isSuggested: suggested != nil)
        fillSuggested()
    }

    /// For a draft: whether the terms can be kept as they are. What is wrong stands at its row.
    func mayKeep() -> Bool {
        stop(at: found)
        return isReadBack && found.isEmpty
    }

    // MARK: Turning them on

    /// True once the server said so.
    func save() async -> Bool {
        guard case .task = subject, !isSaving else { return false }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return false
        }
        isSaving = true
        refusal = nil
        changedElsewhere = nil
        problems = [:]
        defer { isSaving = false }
        do {
            guard isReadBack else { return false }
            stop(at: found)
            guard let card = cardId else { return false }
            let saved: DealRuleResponse = try await api.request(DealEndpoints.confirm(cardId: card))
            ruleId = saved.rule.id
            return true
        } catch {
            let code = DealWords.code(of: error)
            if code == "DEAL_CHANGED" {
                await readChanged(DealWords.words(for: error))
                return false
            }
            // Too old, or the task changed since: it is read back once more, and the reason stays.
            if ["CARD_EXPIRED", "TERMS_CHANGED"].contains(code) {
                forgetReading()
                await readBack()
            }
            refuse(DealWords.words(for: error), for: error)
            return false
        }
    }

    /// They can't be used like this: the rows say why, and the first of them comes into sight.
    private func stop(at found: [Seen.Problem]) {
        show(found)
        let rows: [Row] = [.limit, .target, .last, .must, .more, .until]
        guard let row = rows.first(where: { problems[$0] != nil }), let words = problems[row] else { return }
        let isInside = targetPlace == .adjust || negotiation.level == .handle
        if row == .last || row == .more || row == .target && isInside { isAdjusting = true }
        stoppedAt = DealProblemPlace(id: row.place, words: words, tries: (stoppedAt?.tries ?? 0) + 1)
    }

    private func show(_ found: [Seen.Problem]) {
        for problem in found {
            switch problem.field {
            case "limit_cents": problems[.limit] = problem.line
            case "must": problems[.must] = problem.line
            case "until":
                problems[.until] = problem.line
                open = .until
            case "target_cents": problems[.target] = problem.line
            case "last_cents": problems[.last] = problem.line
            case "trades":
                problems[.more] = problem.line
                open = .more
            default: refusal = problem.line
            }
        }
    }
}

extension LetPantopusModel.Row {
    /// The `id` of the row on the sheet.
    var place: String {
        "letPantopus.at.\(rawValue)"
    }
}
