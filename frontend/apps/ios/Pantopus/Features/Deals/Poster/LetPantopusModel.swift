//
//  LetPantopusModel.swift
//  Pantopus
//
//  "Let Pantopus handle it" for a poster (`docs/product/deal-agent/02-pilot-contract.md`, section 8): what Pantopus may do,
//  a private limit, what has to be included, until when, and what matters most, on one sheet. In the composer the choices
//  stay with the draft on this phone and start nothing. For a task that is posted they are read back by the server and
//  then turned on, exactly as they were read.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class LetPantopusModel: Identifiable {
    enum Subject: Equatable {
        /// A task that isn't posted yet, and when it is.
        case draft
        /// One that is; `ruleId`, when its instructions are being changed.
        case task(gigId: String, ruleId: String?)
    }

    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    /// The row whose editor stands open.
    enum Row: Hashable {
        case limit, must, until
    }

    struct Requirement: Identifiable, Equatable {
        let id: String
        let label: String
        var short: String?
        var isCore = false
    }

    let subject: Subject
    private(set) var stage: Stage
    private(set) var requirements: [Requirement]
    var limit = "" {
        didSet { if limit != oldValue { problems[.limit] = nil } }
    }

    var must: Set<String> {
        didSet { if must != oldValue { hasTouchedMust = true } }
    }

    /// The time someone picked; nil while the usual one stands.
    var pickedUntil: Date? {
        didSet { if pickedUntil != oldValue { problems[.until] = nil } }
    }

    private(set) var usualUntil: Date
    /// The task starts or closes then.
    private(set) var latest: Date?
    var priority: DealPriority
    var open: Row?
    private(set) var problems: [Row: String] = [:]
    /// Why it wasn't saved.
    private(set) var refusal: String?
    private(set) var isSaving = false
    private(set) var isChange: Bool
    @ObservationIgnored private var hasTouchedMust = false
    @ObservationIgnored private var revision: Int?
    @ObservationIgnored private var ruleId: String?
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var opened: PosterTerms
    /// The clock at the task; this phone's until the server said it.
    private(set) var zone = TimeZone.current
    /// Instructions with more in them than this sheet has rows for: they are read as the server says them.
    private(set) var whole: DealReviewModel?
    /// The task in the composer, for what the server says of a draft.
    @ObservationIgnored private let task: DealTaskDraft?
    /// The poster names the price, so people make offers.
    private(set) var speaksOfOffers = false

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    /// For a draft: `starts` and `closes` are the task's own times, where it has them.
    init(
        draft terms: PosterTerms?,
        requirements: [Requirement],
        starts: Date?,
        closes: Date?,
        isOffers: Bool = false,
        task: DealTaskDraft? = nil,
        now: Date = Date()
    ) {
        self.task = task
        speaksOfOffers = isOffers
        api = .shared
        subject = .draft
        stage = .ready
        self.requirements = requirements
        let terms = terms ?? PosterTerms()
        opened = terms
        isChange = false
        limit = DealMoney.typed(cents: terms.limitCents)
        must = Set(terms.must ?? requirements.map(\.id)).intersection(requirements.map(\.id))
        priority = terms.priority
        usualUntil = Self.usual(starts: starts, closes: closes, now: now)
        latest = [starts, closes].compactMap(\.self).min()
        pickedUntil = DealTimes.date(terms.until)
        hasTouchedMust = terms.must != nil
    }

    /// For a task that is posted: read first, with every usual value filled in.
    init(gigId: String, ruleId: String? = nil, api: APIClient = .shared) {
        self.api = api
        task = nil
        subject = .task(gigId: gigId, ruleId: ruleId)
        self.ruleId = ruleId
        stage = .reading
        requirements = []
        opened = PosterTerms()
        isChange = ruleId != nil
        must = []
        priority = .bestValue
        usualUntil = Date().addingTimeInterval(48 * 3600)
    }

    // MARK: What is on the sheet

    var until: Date {
        pickedUntil ?? usualUntil
    }

    var limitText: String {
        DealMoney.cents(typed: limit).map(DealMoney.text(cents:)) ?? "None"
    }

    var mustText: String {
        let chosen = requirements.filter { must.contains($0.id) }
        return GigRequirementWords.line(
            chosen: chosen.map { GigRequirementWords.Item(label: $0.label, short: $0.short, isCore: $0.isCore) },
            of: requirements.count
        )
    }

    var terms: PosterTerms {
        let keys = requirements.map(\.id).filter(must.contains)
        // What this sheet has no row for goes back as it came.
        var terms = opened
        terms.limitCents = DealMoney.cents(typed: limit)
        // Without the list on screen, what was chosen before stays.
        if !requirements.isEmpty {
            terms.must = hasTouchedMust ? keys : subject == .draft ? nil : terms.must
        }
        terms.until = pickedUntil.map(DealTimes.iso) ?? (subject == .draft ? nil : terms.until)
        terms.priority = priority
        return terms
    }

    /// Something here isn't as it opened: a tap beside the sheet keeps it.
    var isTouched: Bool {
        stage == .ready && terms != opened
    }

    /// Instructions it follows already are only changed.
    var startsWords: String? {
        isChange ? nil : subject == .draft ? "I\u{2019}ll start when you post the task." : "I\u{2019}ll start now."
    }

    // MARK: A posted task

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
            limit = DealMoney.typed(cents: seen.terms.limitCents)
            must = Set(seen.terms.must ?? requirements.map(\.id))
            hasTouchedMust = false
            priority = seen.terms.priority
            if let until = DealTimes.date(seen.terms.until) { usualUntil = until }
            let gig = try await detail.gig
            latest = [gig.timeWindowStart ?? gig.scheduledStart, gig.deadline].compactMap { DealTimes.date($0) }.min()
            zone = gig.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
            opened = terms
            speaksOfOffers = gig.priceStyle == .setPrice
            show(seen.problems ?? [])
            stage = .ready
        } catch {
            guard !Task.isCancelled else { return }
            stage = .unread(DealWords.reading(error))
        }
    }

    /// What the server says of a task that isn't posted: when comparing would end, on the clock at the task, and whether anything
    /// stands in the way. Without an answer this phone's own reckoning stays.
    private func readDraft() async {
        guard let task else { return }
        do {
            let seen = try await Self.preview(terms, of: task, api: api)
            if let until = DealTimes.date(seen.terms.until), pickedUntil == nil { usualUntil = until }
            zone = seen.terms.zone.flatMap(TimeZone.init(identifier:)) ?? .current
            show(seen.problems ?? [])
        } catch {
            // "Pantopus can handle 5 at a time. Stop one first."
            if DealWords.code(of: error) != nil { refusal = DealWords.words(for: error) }
        }
    }

    static func preview(_ terms: PosterTerms, of task: DealTaskDraft, api: APIClient) async throws -> DealPreviewResponse<PosterTerms> {
        try await api.request(DealEndpoints.preview(DealPreviewBody(
            role: "poster",
            subject: DealPreviewBody.Subject(draft: task),
            terms: terms,
            deviceTimeZone: TimeZone.current.identifier,
            ruleId: nil,
            revision: nil
        )))
    }

    /// The instructions this task has now, with the revision they were read at.
    private func kept() async throws -> PosterTerms {
        guard let ruleId else { return PosterTerms() }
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
            return Requirement(id: row.key, label: row.label, short: item?.short, isCore: item?.core == true)
        }
    }

    /// Reads the terms back and turns them on. True once the server said so.
    func save() async -> Bool {
        guard case let .task(gigId, _) = subject, !isSaving else { return false }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return false
        }
        isSaving = true
        refusal = nil
        problems = [:]
        defer { isSaving = false }
        var wanted = terms
        // What was shown is what is asked for, also where nobody changed it.
        wanted.must = requirements.map(\.id).filter(must.contains)
        wanted.mustAll = wanted.must?.count == requirements.count
        wanted.until = DealTimes.iso(until)
        do {
            let seen = try await preview(wanted, gigId: gigId)
            guard let card = seen.cardId else {
                show(seen.problems ?? [])
                return false
            }
            let _: DealRuleResponse = try await api.request(DealEndpoints.confirm(cardId: card))
            return true
        } catch {
            refusal = DealWords.words(for: error)
            // Another device changed it meanwhile: what it says now is read before anything is saved over it.
            if DealWords.code(of: error) == "DEAL_CHANGED" {
                stage = .reading
                await read()
            }
            return false
        }
    }

    private func preview(_ terms: PosterTerms, gigId: String) async throws -> DealPreviewResponse<PosterTerms> {
        try await api.request(DealEndpoints.preview(DealPreviewBody(
            role: "poster",
            subject: DealPreviewBody.Subject(type: "gig", id: gigId),
            terms: terms,
            deviceTimeZone: TimeZone.current.identifier,
            ruleId: ruleId,
            revision: revision
        )))
    }

    private func show(_ found: [DealPreviewResponse<PosterTerms>.Problem]) {
        for problem in found {
            switch problem.field {
            case "limit_cents": problems[.limit] = problem.line
            case "must": problems[.must] = problem.line
            case "until":
                problems[.until] = problem.line
                open = .until
            default: refusal = problem.line
            }
        }
    }
}

extension LetPantopusModel {
    /// The server's own rule for "Compare until", so a draft shows what will be: 4 PM the day before the job, an hour before
    /// it when that is less than three hours away, two days from now without a day, and never past when the task closes.
    static func usual(starts: Date?, closes: Date?, now: Date) -> Date {
        var at = now.addingTimeInterval(48 * 3600)
        if let starts {
            let calendar = Calendar.current
            let before = calendar.date(byAdding: .day, value: -1, to: starts)
                .flatMap { calendar.date(bySettingHour: 16, minute: 0, second: 0, of: $0) } ?? starts
            at = before.timeIntervalSince(now) >= 3 * 3600 ? before : starts.addingTimeInterval(-3600)
        }
        if let closes, closes < at { return closes }
        return at
    }
}
