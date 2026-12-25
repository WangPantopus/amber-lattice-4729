//
//  NeedsYouNowModel+Answers.swift
//  Pantopus
//
//  Answers from "Needs you" to a business: a booking's new time, and a table a café holds. A lost answer isn't a no: the
//  request is read again, and what is so then is what shows.
//

import SwiftUI

extension NeedsYouNowModel {
    /// "Let it go", before it is sent.
    struct LettingGo {
        let thing: NeedsYouThing
        let act: NeedsYouAct
        let requestId: String
        let askedAt = Date()

        /// The café only offered another time: "No, thanks" lets nothing go.
        var isOffer: Bool {
            act.label.hasPrefix("No")
        }
    }

    /// The buttons under `thing`'s row, one row at a time; `unfolded` is the one that shows them.
    func unfolding(
        _ thing: NeedsYouThing,
        in unfolded: Binding<String?>,
        onAct: @escaping (NeedsYouThing, NeedsYouAct) -> Void
    ) -> NeedsYouRow.Unfolding {
        NeedsYouRow.Unfolding(
            isOpen: unfolded.wrappedValue == thing.id,
            busyAct: busyAct(of: thing),
            canSend: NetworkMonitor.shared.isOnline,
            onToggle: { [weak self] in
                guard self?.hasJustChanged == false else { return }
                withAnimation(UIAccessibility.isReduceMotionEnabled ? nil : .snappy(duration: 0.24)) {
                    unfolded.wrappedValue = unfolded.wrappedValue == thing.id ? nil : thing.id
                }
            },
            onAct: { onAct(thing, $0) }
        )
    }

    /// There is more to show than that nothing needs them.
    var hasSomething: Bool {
        lead != nil || problem != nil || elsewhere != nil || answer?.takingCare != nil
    }

    /// "At home", while they are away: "Everything on the list has someone" only while the last read says so, or offline under
    /// the page's age.
    var away: NeedsYouAnswer.Words? {
        !NetworkMonitor.shared.isOnline || (isLive && !couldNotRead) ? answer?.away : nil
    }

    /// "Take Monday" or "Keep Thursday". A no from the server says why, and the list is read again: the time may have
    /// changed, or be taken.
    func answerNewTime(_ thing: NeedsYouThing, _ act: NeedsYouAct, _ answer: BookingNewTimeAnswer) async {
        await self.answer(thing, act) {
            let outcome = await answer.send(api: api)
            if outcome.isDone { NotificationCenter.default.post(name: .bookingsChanged, object: nil) }
            return ToastMessage(text: outcome.words, kind: outcome.isDone ? .success : .neutral)
        }
    }

    /// "Take it", or "Let it go" once it was asked.
    func answerTable(_ thing: NeedsYouThing, _ act: NeedsYouAct, _ move: TableMove, requestId: String, change: JSONValue? = nil) async {
        await answer(thing, act) {
            let outcome = await TableMoves.run(move, id: requestId, change: change, api: api)
            return ToastMessage(text: outcome.problem ?? outcome.request?.title ?? "", kind: outcome.problem == nil ? .success : .neutral)
        }
    }

    /// "Keep it": said once, it isn't asked again for this change of the plan.
    func keepTable(_ thing: NeedsYouThing, _ act: NeedsYouAct, requestId: String, change: JSONValue) async {
        await answer(thing, act) {
            let outcome = await TableMoves.keep(requestId, change: change, api: api)
            return ToastMessage(text: outcome.problem ?? "Your table stays", kind: outcome.problem == nil ? .success : .neutral)
        }
    }

    /// One answer at a time. `send`: what came of it; the thing goes once it went through.
    private func answer(_ thing: NeedsYouThing, _ act: NeedsYouAct, send: () async -> ToastMessage) async {
        guard begin(thing, act) else { return }
        let said = await send()
        let isDone = said.kind == .success
        end(thing, isDone: isDone, saying: said)
        // Not taken, or nobody can tell: the person asked, so what is so now shows at once, also in place of this one.
        await load(isDone ? .changed : .shown)
    }
}
