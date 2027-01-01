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
    /// The day whose yes is on its way.
    fileprivate(set) var to: String?

    /// The visit isn't this reader's any more: nothing of it stays, and nothing more is sent.
    func forget() {
        sending?.cancel()
        (sending, undoable, problem, to) = (nil, nil, nil, nil)
        hidden = []
    }
}

extension CrewDayVisitModel {
    var otherDays: [CrewDayInsteadDTO] {
        (visit?.instead ?? []).filter { !moving.hidden.contains($0.code) }
    }

    /// Nothing to pick and nothing to say: the section goes, its gap with it.
    var showsOtherDays: Bool {
        !otherDays.isEmpty || moving.problem != nil || moving.undoable != nil
    }

    /// Not beside another step, nor one that may have moved it already, nor for terms that are old by now.
    var mayMove: Bool {
        isFree && unsure == nil && !termsAreOld
    }

    /// The yes to another open day, for exactly what stood there when it was asked.
    func move(to day: CrewDayInsteadDTO) async {
        guard mayMove else { return }
        moving.problem = nil
        moving.to = day.code
        defer { moving.to = nil }
        let endpoint = CrewDayEndpoints.move(visit: id, to: day)
        // Where the server takes a number for it, a lost answer is settled like any other yes that holds the card.
        if CrewDayUnsure.notes("instead", visit) { return await moveNumbered(day, endpoint) }
        await whileBusy("instead") {
            let away = CrewDayAway.count()
            do {
                let answer: CrewDayVisitAnswer = try await APIClient.shared.request(
                    endpoint, expectedSessionGeneration: identity.session
                )
                moved(answer.booking, day)
                // It has its new day by now, whatever the bank still wants to know.
                if answer.approve != nil { await approve(answer, since: away) }
            } catch {
                let isGone = CrewDayErrors.isGone(error)
                if !isGone, denied(error) { return }
                if CrewDayErrors.leavesOpen(error) { return await look(whether: day) }
                let said = refusal(isGone ? Self.dayIsGone : CrewDayErrors.message(error), day)
                await readAgain()
                if visit != nil { moving.problem = said }
            }
        }
    }

    /// The yes has its number, and the bank's approval after it one of its own: whichever answer gets lost is settled.
    private func moveNumbered(_ day: CrewDayInsteadDTO, _ endpoint: Endpoint) async {
        await whileBusy("instead") {
            card.problem = nil
            let away = CrewDayAway.count()
            do {
                let answer = try await told(APIClient.shared.request(
                    noted("instead", endpoint), expectedSessionGeneration: identity.session
                ))
                let booking = try await card.finish(answer, visitId: id, bank: bank("hold"), since: away)
                ended(came)
                stepped += 1
                moved(booking, day)
                problem = card.problem ?? words(of: came)
            } catch {
                let isGone = CrewDayErrors.isGone(error)
                let isClosed = !isGone && denied(error)
                if leavesOpen(error) {
                    await lost(error)
                    if isGone, visit != nil, unsure == nil, problem == nil { moving.problem = refusal(Self.dayIsGone, day) }
                    return
                }
                refused(error)
                if isClosed { return }
                let said = isGone ? Self.dayIsGone : CrewDayErrors.message(error)
                termsAreOld = await !readAgain()
                guard visit != nil, !said.isEmpty else { return }
                // The visit may have moved, and only the bank said no after that.
                if visit?.visit.date == day.date { problem = said } else { moving.problem = refusal(said, day) }
            }
        }
    }

    /// A 404 is about the day that was picked as often as about the visit, whose own read says whether it is still there.
    private static let dayIsGone = "This day isn't there any more. Your visit stays as it is."

    /// Why nothing moved, with its day's name. The server says itself what is the matter with the card.
    private func refusal(_ words: String, _ day: CrewDayInsteadDTO) -> String {
        "\(day.dateText): \(words)"
    }

    private func moved(_ booking: CrewDayVisitDTO, _ day: CrewDayInsteadDTO) {
        took(booking, done: "Your visit is on \(day.dateText) now.")
        moving.problem = nil
    }

    private func approve(_ answer: CrewDayVisitAnswer, since away: Int) async {
        card.problem = nil
        do {
            _ = try await card.finish(answer, visitId: id, since: away)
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
            guard visit != nil, identity.isCurrent else { return }
            if let visit, isRead, visit.visit.date == day.date, !visit.instead.contains(where: { $0.code == day.code }) {
                return moved(visit, day)
            }
        }
        moving.problem = isRead
            ? "We still have no answer, and your visit shows its old day. Look at this page again in a minute before you try once more."
            : "We don't know whether your visit moved. Check your connection and look at this page again before you try once more."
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
                let _: CrewDayVisitAnswer = try await APIClient.shared.request(
                    CrewDayEndpoints.notInstead(visit: id, code: day.code), expectedSessionGeneration: identity.session
                )
            } catch {
                if CrewDayErrors.isGone(error) {
                    await readAgain()
                    // The day is gone by itself: there is nothing left to put away.
                    guard visit?.instead.contains(where: { $0.code == day.code }) == true else { return }
                }
                guard visit != nil, identity.isCurrent else { return }
                moving.hidden.remove(day.code)
                moving.problem = "\(day.dateText). \(CrewDayErrors.message(error))"
            }
        }
    }
}
