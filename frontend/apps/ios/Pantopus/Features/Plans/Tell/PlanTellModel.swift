//
//  PlanTellModel.swift
//  Pantopus
//
//  "Tell your walking group?" (contract 15, section 4): the exact words, who finds them in the plan's chat, and who doesn't.
//  Nothing goes out before the tap. A message whose answer was lost may have arrived: the same words go again with the
//  same id, so it can never arrive twice, also when the sheet was closed and opened in between.
//

import Observation
import UIKit

@Observable
@MainActor
final class PlanTellModel {
    /// The words as they went out, for the same message again.
    private struct Message {
        let text: String
        let roomId: String
        let id: String
    }

    static let mostLetters = 2000

    let ask: PlanTellAsk
    private(set) var page: PlanTellDTO?
    /// Why there is no page: over, canceled or not theirs any more, in the server's words; or nobody could tell.
    private(set) var gone: String?
    private(set) var couldNotRead = false
    /// The host's own words, once they changed them.
    var words = "" {
        didSet { if words != oldValue { problem = nil } }
    }

    private(set) var isEditing = false
    private(set) var isSending = false
    private(set) var problem: String? {
        didSet {
            if let problem { UIAccessibility.post(notification: .announcement, argument: problem) }
        }
    }

    /// "Sent to 6 people", with who that was.
    private(set) var sent: (title: String, line: String?)?
    private var unsure: Message?
    @ObservationIgnored private var movedAt = Date.distantPast
    @ObservationIgnored private var reads = 0
    @ObservationIgnored private let api: APIClient

    init(ask: PlanTellAsk, api: APIClient = .shared) {
        self.ask = ask
        self.api = api
    }

    /// It may have arrived: its words can't be changed any more, only sent again.
    var isUnsure: Bool {
        unsure != nil
    }

    /// The words that would go out now.
    var text: String {
        unsure?.text ?? (isEditing ? words : page?.text ?? "")
    }

    /// Opened: read afresh, for a message's id is good for one message only. The host's own words are still there.
    func open() async {
        guard !isSending else { return }
        sent = nil
        gone = nil
        couldNotRead = false
        page = nil
        reads += 1
        let mine = reads
        do {
            let fresh: PlanTellDTO = try await StorefrontAPI.send(PlansEndpoints.tell(ask), api: api)
            guard mine == reads else { return }
            page = fresh
            // With no forecast to speak of the words are the host's from the first letter.
            if fresh.text.isEmpty, unsure == nil { isEditing = true }
        } catch {
            guard mine == reads, !Task.isCancelled else { return }
            let refusal = (error as? StorefrontFailure)?.refusal
            if let refusal, refusal.status == 404 || refusal.status == 409 {
                gone = refusal.message ?? ""
            } else {
                couldNotRead = true
            }
        }
    }

    /// A second tap meant for what stood there before does nothing.
    var hasJustMoved: Bool {
        Date().timeIntervalSince(movedAt) < 0.5
    }

    func edit() {
        if words.isEmpty { words = page?.text ?? "" }
        isEditing = true
        movedAt = Date()
    }

    func send() async {
        guard !isSending, let page, let send = page.send, let roomId = send.roomId, let messageId = send.clientMessageId else { return }
        let message = unsure ?? Message(text: text.trimmingCharacters(in: .whitespacesAndNewlines), roomId: roomId, id: messageId)
        guard !message.text.isEmpty else { return }
        isSending = true
        problem = nil
        // From here on it may have arrived.
        unsure = message
        defer {
            isSending = false
            movedAt = Date()
        }
        do {
            let body = SendChatMessageBody(roomId: message.roomId, messageText: message.text, clientMessageId: message.id)
            let _: EmptyResponse = try await StorefrontAPI.send(ChatEndpoints.sendMessage(body: body), api: api)
            forget()
            let count = page.goesTo?.count ?? 0
            sent = (
                title: "Sent to \(count) \(count == 1 ? "person" : "people")",
                line: [page.goesTo?.names, page.notReached?.line].compactMap(\.self).joined(separator: ". ").nilIfEmpty
            )
            PlansStoreReads.changed(planId: ask.planId)
        } catch let failure as StorefrontFailure where failure.refusal.map({ (400..<500).contains($0.status) && $0.status != 408 }) == true {
            unsure = nil
            problem = failure.message(or: PlanTellWords.didNotSend)
        } catch {
            problem = PlanTellWords.unsure
        }
    }

    private func forget() {
        unsure = nil
        words = ""
        isEditing = false
        problem = nil
    }
}

/// One for each plan and subject, for as long as the app runs: a message nobody can tell about goes on with its own id,
/// from whichever screen it is opened again.
@MainActor
enum PlanTells {
    private static var models: [PlanTellAsk: PlanTellModel] = [:]

    static func model(for ask: PlanTellAsk) -> PlanTellModel {
        if let model = models[ask] { return model }
        let model = PlanTellModel(ask: ask)
        models[ask] = model
        return model
    }

    static func signedOut() {
        models = [:]
    }
}

/// The few sentences the app holds (contract 15, section 10), the same on every platform.
enum PlanTellWords {
    static let edit = "Edit the message"
    static let didNotSend = "That didn\u{2019}t send. Try again."
    static let unsure = "We don\u{2019}t know yet if that was sent. Try again: it can\u{2019}t arrive twice."
    static let offline = "You\u{2019}re offline. Nothing is sent, now or later, until you press the button again."
    static let nobody = "Nobody is in yet, so there is no one to tell."
    static let over = "There is no one to tell now"
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}
