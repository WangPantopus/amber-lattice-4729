//
//  GigComposeViewModel+Deals.swift
//  Pantopus
//
//  The deal agent's part of Post a task (`docs/product/deal-agent/02-pilot-contract.md`, sections 3 and 8): what the job
//  must include, the private instructions kept with the draft, and turning them on once the task is posted. With
//  `gig_scope` off none of it shows and nothing of it is sent.
//

import Foundation

extension GigComposeViewModel {
    // MARK: Steps

    /// What a job includes, Compare bids and the words that go with them are on for this person.
    var usesScope: Bool {
        GigScopeFlags.shared.isOn
    }

    /// "What must the job include?" is a step of its own, unless this kind of work has no list.
    var asksWhatItIncludes: Bool {
        guard usesScope, let category = form.category else { return false }
        return category != .other && !includes.isEmpty(for: category.backendLabel)
    }

    /// The steps before the last, in order. Nearly every kind of work has a list, so it counts before one is chosen.
    var steps: [GigComposeStep] {
        let hasList = asksWhatItIncludes || (usesScope && form.category == nil)
        return hasList ? [.describe, .fillGaps, .includes, .budget, .review] : [.describe, .fillGaps, .budget, .review]
    }

    func number(of step: GigComposeStep) -> Int? {
        steps.firstIndex(of: step).map { $0 + 1 }
    }

    /// The task's own words, for what they name.
    private var words: String {
        [form.title, form.description, form.describeText].filter { !$0.isEmpty }.joined(separator: "\n")
    }

    /// The list for this kind of work; the first time, what the words name is ticked. `ticks` is off where the poster
    /// wouldn't see that: nothing is asked for that they never looked at.
    func readIncludes(ticks: Bool = true) async {
        guard usesScope, let category = form.category, category != .other else { return }
        await includes.read(category: category.backendLabel, text: words)
        guard includes.category == category.backendLabel, includes.answer != nil else { return }
        let known = Set(includes.items.map(\.key))
        if form.requirements == nil || form.requirementsCategory != category {
            guard ticks else { return }
            updateForm { form in
                form.requirements = includes.picked
                form.requirementsCategory = category
                form.instructions?.must = nil
            }
        } else if let chosen = form.requirements, !chosen.allSatisfy({ known.contains($0.key) }) {
            updateForm { $0.requirements = chosen.filter { known.contains($0.key) } }
        }
    }

    /// Only what was chosen for the kind of work the task is now.
    var requirements: [GigRequirementChoice] {
        get { form.requirementsCategory == form.category ? form.requirements ?? [] : [] }
        set {
            updateForm { form in
                form.requirements = newValue
                form.requirementsCategory = form.category
                // A row the job no longer asks for can't be a must.
                if let must = form.instructions?.must {
                    form.instructions?.must = must.filter { key in newValue.contains { $0.key == key } }
                }
            }
        }
    }

    /// Opens the draft "Go on" was tapped for in the task list, every choice as it was.
    func opensAskedDraft() -> Bool {
        let asked = GigDraftQueue.shared.opensNext
        GigDraftQueue.shared.opensNext = nil
        guard usesScope, let asked, let draft = GigDraftQueue.shared.drafts.first(where: { $0.id == asked }) else { return false }
        open(draft)
        return true
    }

    /// "Skip this": the task asks for nothing in particular.
    func skipIncludes() {
        requirements = []
    }

    /// "4 things".
    var includedText: String {
        let count = requirements.count
        guard form.requirements != nil, form.requirementsCategory == form.category else { return "Choose" }
        return count == 0 ? "Nothing in particular" : count == 1 ? "1 thing" : "\(count) things"
    }

    // MARK: When

    static var nextFullHour: Date {
        let soon = Date().addingTimeInterval(3600)
        return Calendar.current.nextDate(after: soon, matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? soon
    }

    var starts: Date? {
        form.scheduleType == .oneTime ? DealTimes.date(form.scheduledStartISO) : nil
    }

    /// When the helper has to be done; only a time after the start counts.
    var windowEnd: Date? {
        guard let starts, let end = DealTimes.date(form.windowEndISO), end > starts else { return nil }
        return end
    }

    /// "Sat · 9 AM–noon".
    var whenText: String {
        guard let starts else { return whenSummary ?? "Any day" }
        guard let end = windowEnd else { return DealTimes.moment(starts) }
        return "\(DealTimes.day(starts)) · \(DealTimes.range(starts, end))"
    }

    /// "About 1 hour".
    var lengthText: String {
        switch form.pricing.length {
        case nil, .notSure: "Not sure"
        case .halfHour: "About 30 minutes"
        case .oneHour: "About 1 hour"
        case .twoHours: "About 2 hours"
        case .halfDay: "About half a day"
        }
    }

    // MARK: Instructions

    /// The first person who accepts has a Need now task, so there is nothing to compare.
    var canHandle: Bool {
        DealAgentFlags.shared.isOn && priceStyle != .needNow
    }

    /// The task as it would be posted (`GigMagicPostBuilder`), for what the server says of its instructions.
    var taskDraft: DealTaskDraft? {
        guard let category = form.category else { return nil }
        let job = priceJob
        let title = form.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return DealTaskDraft(
            title: title.isEmpty ? nil : title,
            category: category.backendLabel,
            requirements: requirements,
            estimatedDuration: form.pricing.length?.hours,
            scheduleType: form.scheduleType?.wireValue,
            scheduledStart: starts.map(DealTimes.iso),
            timeWindowEnd: windowEnd.map(DealTimes.iso) ?? form.deadlineISO,
            engagementMode: priceStyle.engagementMode,
            payType: priceStyle.payType,
            price: priceStyle.hasPostersPrice ? form.pricing.amount : nil,
            location: job.latitude.flatMap { latitude in job.longitude.map { DealTaskDraft.Point(latitude: latitude, longitude: $0) } }
        )
    }

    /// When comparing would end, on the clock at the task, for "Only you see this".
    func readInstructionTime() async {
        guard canHandle, let terms = instructions, let task = taskDraft,
              let seen = try? await LetPantopusModel.preview(terms, of: task, api: api) else { return }
        instructionTime = InstructionTime(
            until: DealTimes.date(seen.terms.until),
            zone: seen.terms.zone.flatMap(TimeZone.init(identifier:)) ?? .current
        )
    }

    /// What helpers are asked for, as the instructions name it.
    private var asked: [LetPantopusModel.Requirement] {
        let items = includes.items
        return requirements.filter { $0.by == .helper }.compactMap { choice in
            items.first { $0.key == choice.key }.map {
                LetPantopusModel.Requirement(
                    id: $0.key, label: $0.label, short: $0.short, isCore: $0.core == true, isSupply: $0.isSupply
                )
            }
        }
    }

    /// "Negotiate for me" was chosen. On a price the poster set there is nothing to negotiate.
    var letsNegotiate: Bool {
        form.instructions?.level == DealLevel.negotiate.rawValue && !priceStyle.hasPostersPrice
    }

    /// "Handle everything" was chosen: it reserves one helper by itself, also on a price the poster set.
    var letsHandle: Bool {
        form.instructions?.level == DealLevel.handle.rawValue
    }

    /// The instructions for the price step as it is now.
    private var instructions: PosterTerms? {
        guard var terms = form.instructions else { return nil }
        if letsNegotiate || letsHandle && !priceStyle.hasPostersPrice { return terms }
        var plain = NegotiateDraft()
        plain.level = letsHandle ? .handle : .assist
        plain.fill(&terms, asked: [], must: [])
        return terms
    }

    /// The level's own title and line, as on the sheet.
    var instructionsLevel: (title: String, line: String) {
        if letsHandle { return (DealLevelChoice.reserve.title, DealLevelChoice.reserve.line) }
        if letsNegotiate { return (DealLevelChoice.negotiate.title, DealLevelChoice.negotiate.line) }
        return ("Assist me", DealWords.assist(isOffers: priceStyle == .setPrice))
    }

    /// "Assist me. I compare bids and draft replies."
    var instructionsLine: String {
        "\(instructionsLevel.title). \(instructionsLevel.line)"
    }

    func openInstructions() {
        instructing = LetPantopusModel(
            draft: instructions, requirements: asked, starts: starts, closes: nil, isOffers: priceStyle == .setPrice, task: taskDraft
        )
    }

    func useInstructions(_ given: PosterTerms?, from sheet: LetPantopusModel) {
        var terms = given
        // What it may do by itself names the end, so the one that was read stays.
        if terms?.level == DealLevel.handle.rawValue, terms?.until == nil { terms?.until = DealTimes.iso(sheet.until) }
        updateForm { form in
            form.instructions = terms
            form.instructionsRead = terms == nil ? nil : sheet.permission?.read
        }
        // Once the task is up, the sheet turned them on itself.
        if createdGigId != nil {
            instructionSaver.ended(
                ruleId: terms == nil ? nil : sheet.ruleId,
                line: sheet.permission?.endsLine,
                then: sheet.asksToBook ? sheet.thenLine : nil
            )
        }
        instructing = nil
    }

    /// The task is up and its instructions aren't: they are read on the task itself.
    func readInstructionsOnTask() {
        guard let gigId = createdGigId, let terms = instructions else { return }
        instructing = LetPantopusModel(gigId: gigId, asked: terms, api: api)
    }

    /// The rows of "Only you see this".
    var instructionRows: [DealRowDTO] {
        guard let terms = instructions else { return [] }
        let asked = asked
        let must = asked.filter { terms.must?.contains($0.id) ?? true }.map {
            GigRequirementWords.Item(label: $0.label, short: $0.short, isCore: $0.isCore)
        }
        let zone = instructionTime?.zone ?? .current
        let until = DealTimes.date(terms.until) ?? instructionTime?.until
            ?? LetPantopusModel.usual(starts: starts, closes: nil, now: Date())
        let moment = [DealTimes.moment(until, zone: zone), DealTimes.name(of: zone, at: until)].compactMap(\.self).joined(separator: " ")
        var rows = [DealRowDTO(label: "Max total, with fees", value: terms.limitCents.map(DealMoney.text(cents:)) ?? "None")]
        if !asked.isEmpty {
            rows.append(DealRowDTO(label: "Must include", value: GigRequirementWords.line(chosen: must, of: asked.count)))
        }
        rows.append(DealRowDTO(label: "Compare until", value: moment))
        return rows + NegotiateDraft.rows(terms, asked: asked)
    }

    /// The task is up: the instructions are read back and turned on. Never before.
    func startInstructions() async {
        guard canHandle, var terms = instructions, let gigId = createdGigId else { return }
        // This form was posted before: instructions that are on already stay as they are.
        if alreadyPosted != nil {
            let page: GigCompareResponse? = try? await api.request(GigScopeEndpoints.compare(gigId: gigId))
            guard let page else { return instructionSaver.couldNotRead() }
            if let live = page.liveDeal { return instructionSaver.leaveOn(ruleId: live.id) }
        }
        // The end that stood under "Only you see this".
        terms.until = terms.until ?? instructionTime?.until.map(DealTimes.iso)
        await instructionSaver.save(terms, gigId: gigId, read: form.instructionsRead)
    }
}

/// A moment on the clock at the task.
struct InstructionTime: Equatable {
    let until: Date?
    let zone: TimeZone
}

/// Turns a draft's instructions on after its task was posted, and says whether that worked.
@Observable
@MainActor
final class DealInstructionSaver {
    enum Stage: Equatable {
        case idle, saving
        /// "Ends Fri at 4 PM."
        case saved(String?)
        /// The task is up; the instructions aren't on.
        case failed(String?)
        /// Nor these: first they are read on the sheet, or changed there.
        case unread(String)
    }

    private(set) var stage = Stage.idle
    /// Whether I may also book is asked on a page of its own: the line over the way to it.
    private(set) var thenLine: String?
    @ObservationIgnored private(set) var ruleId: String?
    /// Taken back while they were still on their way.
    @ObservationIgnored private var isTakenBack = false
    @ObservationIgnored private let api: APIClient

    init(api: APIClient = .shared) {
        self.api = api
    }

    /// `read`: what Pantopus may do, as it was read before the task was posted. Beyond comparing, nothing else is turned on.
    func save(_ terms: PosterTerms, gigId: String, read: DealReadPermission?) async {
        guard stage != .saving else { return }
        stage = .saving
        isTakenBack = false
        do {
            let seen: DealPreviewResponse<PosterTerms> = try await api.request(DealEndpoints.preview(DealPreviewBody(
                role: "poster",
                subject: DealPreviewBody.Subject(type: "gig", id: gigId),
                terms: terms,
                deviceTimeZone: TimeZone.current.identifier,
                ruleId: nil,
                revision: nil
            )))
            guard let card = seen.cardId else {
                stage = seen.problems?.first.map { .unread($0.line) } ?? .failed(nil)
                return
            }
            if goesFurther(terms, seen), DealPermission(seen).read != read || !endsAsShown(terms, seen) {
                stage = .unread(read == nil ? "Read what I may do first." : "What I may do has changed. Read it once more.")
                return
            }
            let saved: DealRuleResponse = try await api.request(DealEndpoints.confirm(cardId: card))
            ruleId = saved.rule.id
            thenLine = seen.levels?.first { $0.chosen == true && $0.asksForHold }?.then?.line
            stage = .saved(seen.endsLine)
            if isTakenBack { await forget() }
        } catch {
            // The server's own reason where it gave one ("Everything is paused. Resume first, …").
            stage = .failed(DealWords.code(of: error) == nil ? nil : DealWords.words(for: error))
        }
    }

    /// Whether the task has instructions couldn't be read: they are tried again by hand, never twice by themselves.
    func couldNotRead() {
        stage = .failed(nil)
    }

    /// They were turned on before. An undo of the post still takes them along.
    func leaveOn(ruleId: String) {
        self.ruleId = ruleId
        stage = .idle
    }

    /// More than comparing, which writes to nobody.
    private func goesFurther(_ terms: PosterTerms, _ seen: DealPreviewResponse<PosterTerms>) -> Bool {
        let assist = DealLevel.assist.rawValue
        return terms.level != assist || seen.levels?.contains { $0.chosen == true && $0.id != assist } == true
    }

    private func endsAsShown(_ terms: PosterTerms, _ seen: DealPreviewResponse<PosterTerms>) -> Bool {
        guard let shown = DealTimes.date(terms.until), let now = DealTimes.date(seen.terms.until) else { return true }
        return abs(shown.timeIntervalSince(now)) < 60
    }

    /// The sheet was read after the task was posted: it turned them on, or they do without.
    func ended(ruleId: String?, line: String?, then: String? = nil) {
        self.ruleId = ruleId
        thenLine = then
        stage = ruleId == nil ? .idle : .saved(line)
    }

    /// The task was taken back within its ten seconds: so are its instructions.
    func forget() async {
        stage = .idle
        isTakenBack = true
        guard let ruleId else { return }
        self.ruleId = nil
        _ = try? await api.request(AIEndpoints.deleteRule(id: ruleId))
    }
}
