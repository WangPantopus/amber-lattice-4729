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
        /// `full`: something has to be stopped before anything can be set up.
        case reading, ready, unread(String), full(String)
    }

    /// The row whose editor stands open.
    enum Row: String {
        case limit, must, until, target, last, more, provide, questions
    }

    struct Requirement: Identifiable, Equatable {
        let id: String
        let label: String
        var short: String?
        var isCore = false
        /// Someone brings it, so it can be the poster's.
        var isSupply = false
    }

    let subject: Subject
    var stage: Stage
    var requirements: [Requirement]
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

    var usualUntil: Date
    /// The task starts or closes then.
    var latest: Date?
    var priority: DealPriority
    /// "Negotiate for me", and what it adds. Never chosen at first.
    var negotiation = NegotiateDraft() {
        didSet {
            if negotiation.target != oldValue.target { problems[.target] = nil }
            if negotiation.last != oldValue.last { problems[.last] = nil }
            if negotiation.more != oldValue.more { problems[.more] = nil }
            if negotiation.level != oldValue.level { (readTerms, cardId) = (nil, nil) }
        }
    }

    /// The ways to be helped that there are for this task.
    var levels: [DealLevelChoice] = []
    /// "Typical: $40 to $70 for about 1 hour. Our estimate, for the work alone."
    var typical: String?
    /// Where a first offer could come from. Without one it is asked among the rules.
    var suggested: DealSuggestion?
    /// A first offer the server suggested, while it stands as it came.
    private var filledTarget: Int?
    var targetPlace: DealTargetPlace?
    /// "Leaf cleanup", and when.
    var goal: (title: String, line: String?)?
    /// "Adjust negotiation preferences".
    var isAdjusting = false
    /// What Pantopus may do with the terms that were read last.
    var permission: DealPermission?
    /// What a remembered preference decides here, and one that could be remembered.
    var uses: [LearningUse] = []
    var suggestion: LearningSuggestion?
    /// "At the same price": what was read back for these terms, and what was picked here.
    var readTime: JSONValue?
    var pickedTime: JSONValue?
    /// Those terms, what is wrong with them, and what turns them on.
    var readTerms: PosterTerms?
    @ObservationIgnored var found: [DealPreviewResponse<PosterTerms>.Problem] = []
    @ObservationIgnored var cardId: String?
    var open: Row?
    var problems: [Row: String] = [:]
    /// The first row that keeps them from being used, once it was tried.
    var stoppedAt: DealProblemPlace?
    /// Why it wasn't saved.
    var refusal: String? {
        didSet { isFull = false }
    }

    /// It wasn't, because something has to be stopped first.
    private(set) var isFull = false
    var isSaving = false
    var isChange: Bool
    @ObservationIgnored var hasTouchedMust = false
    @ObservationIgnored var revision: Int?
    @ObservationIgnored var ruleId: String?
    @ObservationIgnored let api: APIClient
    @ObservationIgnored var opened: PosterTerms
    /// The clock at the task; this phone's until the server said it.
    var zone = TimeZone.current
    /// Instructions of a later version, with more in them than this sheet has rows for: they are read as the server says them.
    var whole: DealReviewModel?
    /// What a request in words was understood as, and which terms it filled in.
    @ObservationIgnored var asked: PosterTerms?
    @ObservationIgnored var said: [String]?
    /// The task in the composer, for what the server says of a draft.
    @ObservationIgnored let task: DealTaskDraft?
    /// The poster names the price, so people make offers.
    var speaksOfOffers = false

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    /// These instructions were changed or paused elsewhere, and what stands here now was read after that.
    var changedElsewhere: String?

    func refuse(_ words: String, for error: any Error) {
        refusal = words
        isFull = DealWords.isFull(error)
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
        goal = task?.title.flatMap { $0.isEmpty ? nil : ($0, Self.when(starts, DealTimes.date(task?.timeWindowEnd), zone: .current)) }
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
        negotiation = NegotiateDraft(terms)
    }

    /// For a task that is posted: read first, with every usual value filled in.
    init(gigId: String, ruleId: String? = nil, asked: PosterTerms? = nil, said: [String]? = nil, api: APIClient = .shared) {
        self.api = api
        (self.asked, self.said) = (asked, said)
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

    /// Its first offer is among the rules, or behind the closed row where one was suggested.
    var asksFirstOffer: Bool {
        negotiation.level == .negotiate && targetPlace == .rules
    }

    var isTargetSuggested: Bool {
        filledTarget != nil && DealMoney.cents(typed: negotiation.target) == filledTarget
    }

    /// One of the three. For the third no first offer is ever filled in, so a suggested one goes.
    func choose(_ level: DealLevel) {
        if level == .handle, isTargetSuggested {
            negotiation.target = ""
            filledTarget = nil
        }
        negotiation.level = level
    }

    /// Puts a suggested first offer into its empty field, once.
    func fillSuggested() {
        guard negotiation.level == .negotiate, let cents = suggested?.cents, filledTarget == nil, negotiation.target.isEmpty else { return }
        filledTarget = cents
        negotiation.target = DealMoney.typed(cents: cents)
    }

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
        if let pickedTime { terms.rest["prefer_time"] = pickedTime }
        negotiation.fill(&terms, asked: requirements, must: must)
        return terms
    }

    /// "Sat, Jan 2 · 9 AM–noon".
    static func when(_ from: Date?, _ to: Date?, zone: TimeZone) -> String? {
        guard let from else { return nil }
        guard let to, to > from else { return DealTimes.moment(from, zone: zone) }
        return "\(DealTimes.day(from, zone: zone)) · \(DealTimes.range(from, to, zone: zone))"
    }

    /// Something here isn't as it opened: a tap beside the sheet keeps it.
    var isTouched: Bool {
        stage == .ready && terms != opened
    }

    /// Instructions it follows already are only changed.
    var startsWords: String? {
        isChange ? nil : subject == .draft ? "I\u{2019}ll start when you post the task." : "I\u{2019}ll start now."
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
