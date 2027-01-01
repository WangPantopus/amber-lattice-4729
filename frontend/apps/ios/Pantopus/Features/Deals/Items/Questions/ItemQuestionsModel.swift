//
//  ItemQuestionsModel.swift
//  Pantopus
//
//  What waits for the seller of an item (`docs/product/deal-agent/07-items-contract.md`, section 6), one question at a time. An answer
//  becomes a fact of the listing only when the seller checks the box for it.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class ItemQuestionsModel: Identifiable {
    enum Stage: Equatable {
        case reading, ready, unread(String)
    }

    enum Step: Equatable {
        case publish, once, skip
    }

    static let unsure = "unsure"

    /// A listing's id, or a private thing's address.
    let listingId: String
    private(set) var stage = Stage.reading
    private(set) var page: ItemQuestions?
    /// Yes or no, or `unsure`.
    var choice = ""
    /// A number, or the sides of a size.
    var typed: [String: String] = [:]
    var publishes = false
    private(set) var busy: Step?
    private(set) var problem: String?
    /// Who was told, after an answer.
    private(set) var said: String?
    /// So many were answered here.
    private(set) var done = 0
    /// The one a notice or a row was about.
    @ObservationIgnored private var first: String?
    @ObservationIgnored private let api: APIClient

    nonisolated var id: ObjectIdentifier {
        ObjectIdentifier(self)
    }

    init(listingId: String, first: String? = nil, api: APIClient = .shared) {
        self.listingId = listingId
        self.first = first
        self.api = api
    }

    var isPrivate: Bool {
        listingId.hasPrefix("private/")
    }

    var question: ItemQuestion? {
        page?.questions.first { $0.key == first } ?? page?.questions.first
    }

    /// The one it was opened for was answered meanwhile, and another still waits.
    var isAnotherOne: Bool {
        done == 0 && first != nil && question != nil && question?.key != first
    }

    var isTouched: Bool {
        !choice.isEmpty || typed.values.contains { !$0.isEmpty }
    }

    // MARK: Reading

    func read() async {
        if page == nil { stage = .reading }
        do {
            let before = question?.key
            page = try await api.request(ListingItemEndpoints.questions(listingId: listingId))
            stage = .ready
            if question?.key != before { begin() }
        } catch {
            guard !Task.isCancelled else { return }
            if case APIError.notFound = error { await DealItemsFlags.shared.recheck() }
            if page == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    private func begin() {
        choice = ""
        typed = [:]
        publishes = question?.publish.checked ?? false
        problem = nil
    }

    // MARK: The answer

    var isUnsure: Bool {
        choice == Self.unsure
    }

    /// Nil until there is one that can go out.
    var answer: ItemFactValue? {
        guard let question else { return nil }
        if isUnsure { return .choice(Self.unsure) }
        switch question.type {
        case "yes_no":
            return choice.isEmpty ? nil : .choice(choice)
        case "count":
            return try? ListingItemModel.number(typed[question.key] ?? "", least: question.min ?? 1, most: question.max ?? 999).get()
        default:
            let sides = ListingItemModel.Side.allCases.map { typed[$0.rawValue] ?? "" }
            return try? ListingItemModel.size(sides, most: Double(question.max ?? 240)).get()
        }
    }

    /// Its answer becomes a fact: "Unsure" never does.
    var adds: Bool {
        publishes && answer != nil && !isUnsure
    }

    // MARK: Sending

    func run(_ step: Step) async {
        guard let question, busy == nil else { return }
        problem = nil
        guard NetworkMonitor.shared.isOnline else {
            problem = DealWords.offline
            return
        }
        busy = step
        defer { busy = nil }
        do {
            let answered: ItemAnswered = try await api.request(endpoint(step, question))
            await goOn(answered.line)
        } catch {
            if DealWords.refused(error) != nil {
                problem = DealWords.words(for: error)
                let code = DealWords.code(of: error) ?? ""
                if ["NOTHING_WAITING", "QUESTION_NOT_FOUND", "LISTING_CHANGED"].contains(code) {
                    let words = problem
                    await read()
                    problem = words
                }
                return
            }
            // The answer may be there, and only the server's word got lost.
            let now: ItemQuestions? = try? await api.request(ListingItemEndpoints.questions(listingId: listingId))
            if let now, !now.questions.contains(where: { $0.key == question.key }) {
                await goOn("Answered.")
            } else {
                problem = now == nil ? DealWords.unsure : DealWords.notSent
            }
        }
    }

    /// The next one that waits follows by itself.
    private func goOn(_ words: String) async {
        done += 1
        said = words
        first = nil
        await read()
    }

    private func endpoint(_ step: Step, _ question: ItemQuestion) -> Endpoint {
        guard step != .skip, let answer else { return ListingItemEndpoints.skip(listingId: listingId, key: question.key) }
        return ListingItemEndpoints.answer(
            listingId: listingId,
            key: question.key,
            body: ItemAnswerBody(answer: answer, publish: step == .publish, factsVersion: page?.factsVersion)
        )
    }
}
