//
//  CrewDayMoving.swift
//  Pantopus
//
//  A visit moves to another open day of the same crew: the yes, what is said when its answer is lost, and the days a home puts
//  away. A request without an answer may still be at work, so nothing says that the visit hasn't moved before it was looked at.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayMoving {
    /// What went wrong, with its day's name.
    var problem: String?
    /// Put away a moment ago: it can still come back.
    fileprivate(set) var undoable: CrewDayInsteadDTO?
    fileprivate(set) var hidden: Set<String> = []
    /// Counts the times the sheet with the crew's own dates led to the other days.
    var led = 0
    fileprivate var sending: Task<Void, Never>?
}

extension CrewDayVisitModel {
    var otherDays: [CrewDayInsteadDTO] {
        (visit?.instead ?? []).filter { !moving.hidden.contains($0.code) }
    }

    /// Nothing to pick and nothing to say: the section goes, its gap with it.
    var showsOtherDays: Bool {
        !otherDays.isEmpty || moving.problem != nil || moving.undoable != nil
    }

    /// The yes to another open day, for exactly what stood there when it was asked.
    func move(to day: CrewDayInsteadDTO) async {
        moving.problem = nil
        await whileBusy("instead \(day.code)") {
            do {
                let answer: CrewDayVisitAnswer = try await APIClient.shared.request(CrewDayEndpoints.move(visit: id, to: day))
                moved(answer.booking, day)
                // It has its new day by now, whatever the bank still wants to know.
                if answer.approve != nil { await approve(answer) }
            } catch {
                if Self.isLost(error) { return await look(whether: day) }
                moving.problem = CrewDayErrors.code(error) == "CARD_YES_NEEDED"
                    ? "\(day.dateText): the words about your card changed, so nothing moved. Look at that day again."
                    : "\(day.dateText). \(CrewDayErrors.message(error))"
                await readAgain()
            }
        }
    }

    private func moved(_ booking: CrewDayVisitDTO, _ day: CrewDayInsteadDTO) {
        took(booking, done: "Your visit is on \(day.dateText) now.")
        moving.problem = nil
    }

    private func approve(_ answer: CrewDayVisitAnswer) async {
        card.problem = nil
        do {
            _ = try await card.finish(answer, visitId: id)
            problem = card.problem
        } catch {
            problem = "Your bank's answer isn't here yet. Try again in a moment."
        }
        await readAgain()
    }

    /// The first request may still be at work: looked at now, after four seconds and after twelve.
    private func look(whether day: CrewDayInsteadDTO) async {
        moving.problem = "We didn't get an answer. We're checking whether your visit moved."
        var isRead = false
        for pause in [0, 4, 8] {
            try? await Task.sleep(for: .seconds(pause))
            isRead = await readAgain()
            if let visit, isRead, visit.visit.date == day.date, !visit.instead.contains(where: { $0.code == day.code }) {
                return moved(visit, day)
            }
        }
        moving.problem = isRead
            ? "We still have no answer, and your visit shows its old day. Look at this page again in a minute before you try once more."
            : "We don't know whether your visit moved. Check your connection and look at this page again before you try once more."
    }

    /// No answer of the server's own: it never came, or something between broke off. A refusal says itself why.
    private static func isLost(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .transport, .invalidResponse, .decoding, .retriesExhausted: true
        case .server: CrewDayErrors.code(error) == nil
        default: false
        }
    }

    // MARK: Not this one

    /// It goes from the page at once and to the server only when there is no more taking it back: that knows no way back.
    func putAway(_ day: CrewDayInsteadDTO) {
        if let before = moving.undoable { sendAway(before) }
        moving.sending?.cancel()
        moving.problem = nil
        moving.hidden.insert(day.code)
        moving.undoable = day
        moving.sending = Task {
            try? await Task.sleep(for: .seconds(8))
            if !Task.isCancelled { sendAway(day) }
        }
    }

    func bringBack() {
        moving.sending?.cancel()
        if let day = moving.undoable { moving.hidden.remove(day.code) }
        moving.undoable = nil
    }

    private func sendAway(_ day: CrewDayInsteadDTO) {
        moving.undoable = nil
        Task {
            do {
                _ = try await APIClient.shared.request(CrewDayEndpoints.notInstead(visit: id, code: day.code), as: CrewDayVisitAnswer.self)
            } catch {
                moving.hidden.remove(day.code)
                moving.problem = "\(day.dateText). \(CrewDayErrors.message(error))"
            }
        }
    }
}
