//
//  TableMoves.swift
//  Pantopus
//
//  What the page about a table, Needs you, Taken care of and a plan share (contract 15, section 6): one tap, asked first
//  where it is final, and what is so afterwards. A lost answer isn't a no: the request is read again, and that says it.
//

import SwiftUI

@MainActor
enum TableMoves {
    struct Outcome {
        /// The request as it stands; nil when it couldn't be read.
        let request: TableRequestDTO?
        /// Why it didn't go through; nil when it did.
        let problem: String?
        /// The café was faster: asked before the table is let go all the same.
        var confirm: StorefrontFailure.Confirm?
    }

    static func run(_ move: TableMove, id: String, change: JSONValue? = nil, api: APIClient = .shared) async -> Outcome {
        do {
            let endpoint = TableRequestEndpoints.move(id: id, move, change: move == .take ? change : nil)
            let answer: TableRequestResponse = try await StorefrontAPI.send(endpoint, api: api)
            changed(answer.request)
            return Outcome(request: answer.request, problem: nil)
        } catch {
            // Somebody was faster, the time is over, or only the answer was lost: what is so now decides.
            let now = await read(id, api: api)
            if let now { changed(now) }
            let failure = error as? StorefrontFailure
            let refusal = failure?.isPlainNo == true ? failure?.refusal : nil
            if let now, now.known == move.leadsTo, refusal == nil || refusal?.status == 409 { return Outcome(request: now, problem: nil) }
            if let refusal { return Outcome(request: now, problem: refusal.message ?? TableWords.didNotSend, confirm: refusal.confirm) }
            return Outcome(request: now, problem: now == nil ? TableWords.unsure : TableWords.didNotSend)
        }
    }

    /// "Keep it", for a table that doesn't fit its plan any more: the café's table stays as it is, and nobody is asked again
    /// until the plan changes once more. `change` is what was read; for another one the server says no.
    static func keep(_ id: String, change: JSONValue, api: APIClient = .shared) async -> Outcome {
        do {
            let answer: TableRequestResponse = try await StorefrontAPI.send(TableRequestEndpoints.keep(id: id, change: change), api: api)
            changed(answer.request)
            return Outcome(request: answer.request, problem: nil)
        } catch {
            let now = await read(id, api: api)
            if let now { changed(now) }
            let failure = error as? StorefrontFailure
            if failure?.isPlainNo == true { return Outcome(request: now, problem: failure?.message(or: TableWords.didNotSend)) }
            guard let now else { return Outcome(request: nil, problem: TableWords.unsure) }
            // Gone meanwhile: what became of it. Still asked: it didn't arrive.
            guard now.known == .taken else { return Outcome(request: now, problem: now.title) }
            return Outcome(request: now, problem: now.actions.contains { $0.known == .keepAll } ? TableWords.didNotSend : nil)
        }
    }

    static func read(_ id: String, api: APIClient = .shared) async -> TableRequestDTO? {
        let answer: TableRequestResponse? = try? await StorefrontAPI.send(TableRequestEndpoints.one(id: id), api: api)
        return answer?.request
    }

    /// Needs you, Taken care of and the plan say it too.
    private static func changed(_ request: TableRequestDTO) {
        PlansStoreReads.changed(planId: request.planId)
    }

    /// Letting a table go can't be taken back, so it is asked once. `isOffer`: the café only offered another time.
    static func question(for move: TableMove, isOffer: Bool) -> Question? {
        guard move == .letGo else { return nil }
        return isOffer
            ? Question(title: "Say no to this time?", yes: "Say no", no: "Not yet")
            : Question(title: "Let the table go?", yes: "Let it go", no: "Keep it")
    }

    /// Whether a yes came so soon after its question opened that it was meant for the button that asked: a second press of
    /// Return, or the second of two quick taps. Nothing is given up by that.
    static func isTooSoon(after asked: Date) -> Bool {
        Date().timeIntervalSince(asked) < 0.5
    }

    struct Question: Equatable {
        let title: String
        var line: String?
        let yes: String
        let no: String
    }
}

/// The few sentences the app holds (contract 15, section 10), the same on every platform.
enum TableWords {
    static let didNotSend = "That didn\u{2019}t send. Try again."
    static let unsure = "We don\u{2019}t know yet if that went through. You can try again: it counts once."
    static let maybeAsked = "We don\u{2019}t know yet if they were asked. Try again: they can\u{2019}t be asked twice."
    static let offline = "You\u{2019}re offline. You can look, but not answer."
}

/// "Ask somewhere else": what was wanted waits in memory alone, for half an hour or until another café is asked.
@MainActor
enum WantedTable {
    struct Wanted: Equatable {
        let at: Date
        let people: Int
        let planId: String?
        let until: Date
    }

    private static var kept: Wanted?

    static func remember(at: String?, people: Int?, planId: String?) {
        guard let at = at.flatMap(StorefrontTime.date), let people else { return forget() }
        kept = Wanted(at: at, people: people, planId: planId, until: Date().addingTimeInterval(30 * 60))
    }

    static var now: Wanted? {
        guard let kept, kept.until > Date(), kept.at > Date() else { return nil }
        return kept
    }

    static func forget() {
        kept = nil
    }
}

/// "Let the table go too?", after the host moved or canceled a plan a café has a table for. Pantopus never lets it go by
/// itself: closing the question keeps it. With tables at several cafés the question comes once for each.
struct AsksAboutTable: ViewModifier {
    @Binding var question: TableQuestionDTO?
    /// Answered, the last one too; with what came of it, where a table was let go.
    let onDone: (_ words: String?) -> Void
    @State private var askedAt = Date.distantPast
    /// What came of the ones before.
    @State private var said: [String] = []

    func body(content: Content) -> some View {
        content.alert(
            question?.title ?? "",
            isPresented: Binding(get: { question?.letsGo != nil }, set: { if !$0 { question = nil } }),
            presenting: question
        ) { asked in
            if let go = asked.letsGo, let move = TableMove(go.known), let id = go.requestId {
                Button(go.label, role: .destructive) {
                    guard !TableMoves.isTooSoon(after: askedAt) else { return answered(asked, nil) }
                    Task {
                        let outcome = await TableMoves.run(move, id: id)
                        if let confirm = outcome.confirm {
                            ask(TableQuestionDTO(confirm, requestId: id, next: asked.next))
                        } else {
                            answered(asked, outcome.problem ?? outcome.request?.title ?? "You let the table go")
                        }
                    }
                }
            }
            let keep = asked.actions.first { $0.known == .keep }
            Button(keep?.label ?? "Keep it", role: .cancel) {
                // Said to the server too, or Needs you asks it once more; if that is lost, it does, and nothing is.
                if let id = keep?.requestId, let change = keep?.change { Task { await TableMoves.keep(id, change: change) } }
                answered(asked, nil)
            }
        } message: { asked in
            Text(asked.line)
        }
        .onChange(of: question, initial: true) { _, asked in if asked != nil { askedAt = Date() } }
    }

    private func answered(_ asked: TableQuestionDTO, _ words: String?) {
        if let words { said.append(words) }
        guard let next = asked.next, next.letsGo != nil else {
            let words = said.isEmpty ? nil : said.joined(separator: ". ")
            said = []
            return onDone(words)
        }
        ask(next)
    }

    private func ask(_ next: TableQuestionDTO) {
        Task {
            // One question can't take the place of another while that one still closes.
            try? await Task.sleep(for: .milliseconds(650))
            question = next
        }
    }
}
