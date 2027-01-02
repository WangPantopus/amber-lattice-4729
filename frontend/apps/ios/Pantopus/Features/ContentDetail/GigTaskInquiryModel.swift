import Foundation
import Observation

struct InquirySource: Hashable {
    let actor: String
    let session: Int
    let origin: String
    let gig: String
    let updated: String
    let version: Int?

    @MainActor init?(_ detail: GigDetailViewModel) {
        guard LaunchFeatures.openGigs, detail.viewerIsOwner, let row = detail.rawGig,
              row.id == detail.gigId, UUID(uuidString: row.id) != nil,
              row.status == "open", row.acceptedBy == nil, row.words?.blocked == nil,
              let actor = GigDetailViewModel.currentSignedInUserId(), row.userId == actor,
              let stamp = row.updatedAt, !stamp.isEmpty
        else { return nil }
        self.actor = actor
        session = AuthManager.shared.requestSessionGeneration
        origin = detail.api.apiBaseURL.absoluteString
        gig = row.id
        updated = stamp
        version = row.scopeVersion
    }

    func matches(_ result: GigBusinessChoices) -> Bool {
        result.actorId == actor && result.gigId == gig && result.updatedAt == updated &&
            result.scopeVersion > 0 && (version == nil || version == result.scopeVersion) &&
            result.sessionScope.utf8.count == 64 && result.sessionScope.allSatisfy(\.isHexDigit) &&
            Set(result.businesses.map(\.id)).count == result.businesses.count &&
            result.businesses.allSatisfy { UUID(uuidString: $0.id) != nil && !$0.name.isEmpty }
    }
}

struct InquiryDraft: Codable, Equatable {
    struct Attempt: Codable, Equatable {
        let room: String
        let client: String
    }

    let updated: String
    let text: String
    let attempt: Attempt?
}

/// What a person says about a cleaning. Kept for the next business, so that everyone is asked the same thing.
struct InquiryCleaning: Equatable {
    var rooms = "" {
        didSet { if rooms.count > 200 { rooms = String(rooms.prefix(200)) } }
    }

    var often: QuoteVisitTerms.Cadence?

    private var what: String {
        rooms.trimmingCharacters(in: CharacterSet(charactersIn: ".").union(.whitespacesAndNewlines))
    }

    /// A repeat is asked about, never agreed.
    func question(service: String) -> String {
        let ask = "Hi! Could you help with \(service.lowercased())?"
        if what.isEmpty, often == nil { return "\(ask) What’s the full price and what does it include?" }
        let place = what.isEmpty ? "" : " What to clean: \(what)."
        switch often {
        case nil:
            return "\(ask)\(place) Please let me know the full price, and what is and isn’t included."
        case .once:
            return "\(ask)\(place) It’s for one visit. Please let me know the full price, and what is and isn’t included."
        case let .some(cadence):
            let visits = " I’d like it \(cadence.rawValue.lowercased()), and we’d agree on each visit after the first."
            return "\(ask)\(place)\(visits) Please let me know the full price of the first visit, "
                + "the price of each visit after it, and what is and isn’t included."
        }
    }
}

/// Never convert an interrupted write back into an unsent draft.
@MainActor
private struct InquirySlot {
    let key: String
    private let storage = KeychainStore(service: "app.pantopus.ios.task-inquiries")

    init(source: InquirySource, version: Int, business: String) {
        key = [source.origin, source.actor, source.gig, String(version), business].joined(separator: "|")
    }

    func read() throws -> InquiryDraft? {
        guard let bytes = try storage.readData(key) else { return nil }
        let draft = try JSONDecoder().decode(InquiryDraft.self, from: bytes)
        guard !draft.text.isEmpty, draft.text.utf16.count <= 1000 else { throw APIError.invalidResponse }
        if let attempt = draft.attempt {
            guard UUID(uuidString: attempt.room) != nil, UUID(uuidString: attempt.client) != nil else { throw APIError.invalidResponse }
        }
        return draft
    }

    func replace(_ expected: InquiryDraft?, with next: InquiryDraft?) throws {
        guard try read() == expected else { throw APIError.invalidResponse }
        if let next {
            try storage.setData(JSONEncoder().encode(next), for: key)
        } else if expected != nil {
            try storage.delete(key)
        }
    }
}

/// An answer to the question itself that says nothing was sent: the question, the task or the business didn't pass the
/// server's check, or too many messages went out at once. The same answer to a later look at it says nothing of the kind.
private struct QuestionNotSent: Error {
    let notice: String

    init?(_ error: any Error) {
        switch error {
        case let APIError.clientError(409, body) where APIError.code(in: body) == "QUOTE_REQUEST_CHANGED":
            notice = "Check the work and business again. We saved your draft. Leave out addresses and access details."
        case APIError.clientError(429, _):
            notice = "Your question wasn’t sent. We saved your draft. Try again in a moment."
        default:
            return nil
        }
    }
}

@Observable
@MainActor
final class GigTaskInquiryModel {
    let source: InquirySource
    private let detail: GigDetailViewModel
    private var read = UUID()
    private var active = false
    private var checkedSession: String?
    private(set) var choices: GigBusinessChoices?
    private(set) var busy = false
    private(set) var failed = false
    private(set) var changed = false
    /// Somebody offered while a question was being written: the list is read again once its sheet has closed.
    private(set) var offered = false
    private(set) var drafts: [String: InquiryDraft] = [:]
    var selected: GigBusinessChoice?
    var text = ""
    var scope = InquiryCleaning() {
        didSet {
            if let service = choices?.service, text == oldValue.question(service: service) { text = scope.question(service: service) }
        }
    }

    var notice = ""

    init(source: InquirySource, detail: GigDetailViewModel) {
        self.source = source
        self.detail = detail
    }

    static let offeredWords =
        "Someone has offered to do this task, so you can’t ask more businesses here. Quotes from the ones you asked stay."
    /// The same, when nobody had been asked.
    private static let offeredFirstWords = "Someone has offered to do this task, so you can’t ask businesses here."

    private var current: Bool {
        active && InquirySource(detail) == source
    }

    var reviewed: GigBusinessChoice? {
        guard current, let selected else { return nil }
        return choices?.businesses.first { $0.id == selected.id && $0.name == selected.name }
    }

    var asksScope: Bool {
        guard let choices, let business = reviewed, choices.service == "Cleaning", drafts[business.id]?.attempt == nil else { return false }
        return text == scope.question(service: choices.service)
    }

    var message: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var canSend: Bool {
        guard let business = reviewed, !changed, !busy, business.sentAt == nil, drafts[business.id]?.attempt == nil else { return false }
        return !message.isEmpty && message.utf16.count <= 1000
    }

    func hide() {
        active = false
        read = UUID()
        choices = nil
        selected = nil
        drafts = [:]
        text = ""
        notice = ""
    }

    private func fetch() async throws -> GigBusinessChoices {
        let result: GigBusinessChoices = try await detail.api.request(
            GigsEndpoints.businessChoices(gigId: source.gig),
            expectedSessionGeneration: source.session
        )
        guard fits(result) else { throw APIError.invalidResponse }
        return result
    }

    private func fits(_ result: GigBusinessChoices) -> Bool {
        source.matches(result) && (checkedSession == nil || checkedSession == result.sessionScope)
    }

    func load() async {
        active = true
        let id = UUID()
        read = id
        failed = false
        changed = false
        offered = false
        choices = nil
        do {
            let result = try await fetch()
            guard read == id, current, !Task.isCancelled else { return }
            checkedSession = result.sessionScope
            var saved: [String: InquiryDraft] = [:]
            for business in result.businesses {
                let slot = InquirySlot(source: source, version: result.scopeVersion, business: business.id)
                saved[business.id] = try slot.read()
            }
            drafts = saved
            choices = result
        } catch APIError.notFound {
            // An unreleased or ineligible task has no business panel.
        } catch {
            if read == id, current, !Task.isCancelled { failed = true }
        }
    }

    func edit(_ business: GigBusinessChoice) {
        guard let choices, current, !busy, choices.businesses.contains(business) else { return }
        let saved = drafts[business.id]
        notice = saved != nil && saved?.updated != source.updated ? "The task changed. Review your question." : ""
        text = saved?.text ?? scope.question(service: choices.service)
        selected = business
    }

    func save(discard: Bool) {
        guard let business = reviewed, let choices, !busy, drafts[business.id]?.attempt == nil,
              discard || canSend else { return }
        let slot = InquirySlot(source: source, version: choices.scopeVersion, business: business.id)
        do {
            let draft = discard ? nil : InquiryDraft(updated: source.updated, text: message, attempt: nil)
            try slot.replace(drafts[business.id], with: draft)
            drafts[business.id] = draft
            selected = nil
            notice = discard ? "" : "Draft saved on this device."
        } catch {
            notice = "Couldn’t change the draft. Reopen the task to check it."
        }
    }

    private func payload(_ draft: InquiryDraft, business: String, version: Int) throws -> GigInquiryMessage {
        guard let attempt = draft.attempt else { throw APIError.invalidResponse }
        return GigInquiryMessage(
            roomId: attempt.room,
            clientMessageId: attempt.client,
            messageText: draft.text,
            quoteRequest: .init(gigId: source.gig, scopeVersion: version, businessUserId: business)
        )
    }

    private func prepare(_ business: GigBusinessChoice, version: Int, id: UUID) async throws -> InquiryDraft {
        let original = message
        let saved = drafts[business.id]
        let fresh = try await fetch()
        guard current, read == id, reviewed == business, fresh.scopeVersion == version,
              fresh.businesses.contains(business), business.sentAt == nil, !Task.isCancelled else { throw APIError.invalidResponse }
        let room: GigInquiryRoom = try await detail.api.request(
            GigsEndpoints.inquiryRoom(business: business.id), expectedSessionGeneration: source.session
        )
        guard current, read == id, reviewed == business, message == original, !Task.isCancelled,
              UUID(uuidString: room.roomId) != nil else { throw APIError.invalidResponse }
        let attempt = InquiryDraft.Attempt(room: room.roomId, client: UUID().uuidString.lowercased())
        let draft = InquiryDraft(updated: source.updated, text: original, attempt: attempt)
        try InquirySlot(source: source, version: version, business: business.id).replace(saved, with: draft)
        drafts[business.id] = draft
        return draft
    }

    private func deliver(_ body: GigInquiryMessage) async throws -> GigInquiryReply.Message {
        let reply: GigInquiryReply
        do {
            reply = try await detail.api.request(GigsEndpoints.askBusiness(body), expectedSessionGeneration: source.session)
        } catch {
            if let refusal = QuestionNotSent(error) { throw refusal }
            throw error
        }
        let sent = reply.message
        guard sent.type == "text", sent.deletedAt == nil, sent.userId == source.actor, sent.roomId == body.roomId,
              sent.clientMessageId == body.clientMessageId, sent.messageText == body.messageText,
              UUID(uuidString: sent.id) != nil else { throw APIError.invalidResponse }
        return sent
    }

    private func keepAsDraft(_ business: GigBusinessChoice, version: Int) -> Bool {
        guard let sent = drafts[business.id], sent.attempt != nil else { return false }
        let draft = InquiryDraft(updated: sent.updated, text: sent.text, attempt: nil)
        let slot = InquirySlot(source: source, version: version, business: business.id)
        guard (try? slot.replace(sent, with: draft)) != nil else { return false }
        drafts[business.id] = draft
        return true
    }

    func submit(checkOnly: Bool) async {
        guard !busy, let choices, let business = reviewed else { return }
        let id = read
        let pending = drafts[business.id]
        guard checkOnly ? pending?.attempt != nil : canSend else { return }
        busy = true
        defer { busy = false }
        notice = ""
        do {
            let draft: InquiryDraft = if checkOnly, let pending {
                pending
            } else {
                try await prepare(business, version: choices.scopeVersion, id: id)
            }
            let body = try payload(draft, business: business.id, version: choices.scopeVersion)
            guard current, read == id, reviewed == business, !Task.isCancelled else { return }
            let accepted = checkOnly ? nil : try await deliver(body)
            guard current, read == id, reviewed == business, !Task.isCancelled else { return }
            let receipt: GigInquiryReceipt = try await detail.api.request(
                GigsEndpoints.inquiryReceipt(body), expectedSessionGeneration: source.session
            )
            guard current, read == id, reviewed == business, receipt.sent, UUID(uuidString: receipt.messageId) != nil,
                  !receipt.sentAt.isEmpty, accepted == nil || (accepted?.id == receipt.messageId && accepted?.createdAt == receipt.sentAt)
            else { throw APIError.invalidResponse }
            try InquirySlot(source: source, version: choices.scopeVersion, business: business.id).replace(draft, with: nil)
            notice = "Sent to \(business.name). Your task stays open."
            selected = nil
            await load()
        } catch {
            guard current, read == id else { return }
            if let refusal = error as? QuestionNotSent, keepAsDraft(business, version: choices.scopeVersion) {
                await explain(refusal.notice, id: id)
            } else if drafts[business.id]?.attempt != nil {
                notice = "Delivery is unconfirmed. Check again without sending another message."
            } else {
                changed = true
                await explain("Couldn’t confirm this business or task. Reopen the task to check it.", id: id)
            }
        }
    }

    /// Nothing was sent. An offer that came meanwhile is the reason, when the server says so now; else `words`.
    private func explain(_ words: String, id: UUID) async {
        let reason = await offerReason()
        guard current, read == id else { return }
        if reason != nil { (changed, offered) = (true, true) }
        notice = reason ?? words
    }

    /// The list once more. Nobody had been asked: a 404 whose code says that an offer is why.
    private func offerReason() async -> String? {
        let endpoint = GigsEndpoints.businessChoices(gigId: source.gig)
        guard let answer = try? await detail.api.requestDataResponse(endpoint, includingNotFound: true) else { return nil }
        if answer.response.statusCode == 404 {
            let code = APIError.code(in: String(data: answer.data, encoding: .utf8))
            return code == "TASK_NOT_ASKING" ? Self.offeredFirstWords : nil
        }
        guard let list = try? JSONDecoder().decode(GigBusinessChoices.self, from: answer.data), fits(list) else { return nil }
        return list.asking == false ? Self.offeredWords : nil
    }

    /// The question's sheet has closed: after an offer the card shows who was asked, and says why by itself.
    func readAfterOffer() async {
        guard offered, current else { return }
        notice = ""
        await load()
    }
}
