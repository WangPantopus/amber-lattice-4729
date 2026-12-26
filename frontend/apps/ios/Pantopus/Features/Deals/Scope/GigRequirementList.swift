//
//  GigRequirementList.swift
//  Pantopus
//
//  What a job of one kind can include, read once for a category and the task's words: the composers' "What must the job
//  include?" and the extras of the bid form (`docs/product/deal-agent/02-pilot-contract.md`, section 3.1).
//

import Observation

@Observable
@MainActor
final class GigRequirementList {
    private(set) var answer: GigRequirementsResponse?
    /// The kind of work the answer is for.
    private(set) var category: String?
    private(set) var isReading = false
    private(set) var couldNotRead = false

    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private var words: String?
    @ObservationIgnored private var number = 0

    init(api: APIClient = .shared) {
        self.api = api
    }

    var items: [GigRequirementOption] {
        answer?.items ?? []
    }

    var most: Int {
        answer?.max ?? 6
    }

    /// Reads the list for this kind of work, unless it is here already. `text`: the task's own words.
    func read(category wanted: String, text: String?, isAgain: Bool = false) async {
        if !isAgain, category == wanted, answer != nil, words == text { return }
        number += 1
        let read = number
        if category != wanted { answer = nil }
        category = wanted
        words = text
        isReading = true
        couldNotRead = false
        defer { if read == number { isReading = false } }
        do {
            let fresh: GigRequirementsResponse = try await api.request(GigScopeEndpoints.requirements(category: wanted, text: text))
            guard read == number else { return }
            answer = fresh
        } catch APIError.notFound {
            // Switched off for this person: the composer is as it was.
            guard read == number else { return }
            answer = nil
            category = nil
            await GigScopeFlags.shared.recheck()
        } catch {
            guard read == number, !Task.isCancelled else { return }
            couldNotRead = answer == nil
            if answer == nil { words = nil }
        }
    }

    /// Nothing is on this category's list: there is no step.
    func isEmpty(for wanted: String?) -> Bool {
        category == wanted && answer?.items.isEmpty == true
    }

    /// The task's own words name something.
    var isFound: Bool {
        items.contains { $0.picked == true && $0.fromMemory == nil }
    }

    /// What is remembered changed: the same list says something else now. Until it is read, the old one stays.
    func readAgain() async {
        guard let category else { return }
        await read(category: category, text: words, isAgain: true)
    }

    /// What the task's own words name, and what was remembered for this kind of work, ticked before anyone taps.
    var picked: [GigRequirementChoice] {
        items.filter { $0.picked == true }.prefix(most).map { GigRequirementChoice(key: $0.key) }
    }
}

/// "Bags + haul-away": what has to be included, in a word or two each.
enum GigRequirementWords {
    struct Item {
        let label: String
        let short: String?
        let isCore: Bool
    }

    static func line(chosen: [Item], of all: Int) -> String {
        guard !chosen.isEmpty else { return "Nothing in particular" }
        let shorts = chosen.compactMap(\.short)
        guard shorts.count == chosen.count else {
            if chosen.count == all { return all == 1 ? "1 thing" : "All \(all) things" }
            return "\(chosen.count) of \(all) things"
        }
        // The job itself goes without saying while there is more to say.
        let notable = chosen.filter { !$0.isCore }
        let said = notable.isEmpty ? chosen : notable
        if said.count > 3 { return DealWords.capital("\(DealWords.number(chosen.count)) things") }
        return DealWords.capital(said.compactMap(\.short).map { $0.lowercased() }.joined(separator: " + "))
    }
}
