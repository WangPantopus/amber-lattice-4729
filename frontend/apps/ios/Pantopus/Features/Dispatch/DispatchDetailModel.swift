//
//  DispatchDetailModel.swift
//  Pantopus
//
//  One request (Track A Sub-Wave 2A, spec §4 2A steps 4–7 and §5), for whoever reads it (`viewer_role`):
//  - the requester: its quotes side by side, picking one at the terms shown (`terms_digest`, D2-INV-5) with Wave C's
//    deposit by card where the quote asks one, the time-bound access note, then "Confirm complete", "Something's
//    wrong" and cancel;
//  - an invited business: the job as far as it may know before quoting (area, about how far, the allowed facts),
//    "Send a quote" (Wave C's own quote form) or a private one-tap pass;
//  - a released business: a short, kind line;
//  - the business doing it: the address and access note while the server unlocks them, "On my way" and "Done".
//  The server says every state, amount and sentence, and which buttons apply (`actions`). One action at a time, and
//  one `client_request_id` per approval across its retries, so a lost answer never approves twice.
//

import Foundation
import Observation

@Observable
@MainActor
final class DispatchDetailModel {
    enum Phase: Equatable {
        case loading
        case loaded(DispatchDTO)
        /// Gone, not this person's, passed on, or switched off (404): a calm sentence.
        case unavailable
        case failed(String)
    }

    /// How picking a quote went, for the approve sheet.
    enum ApproveOutcome: Equatable {
        case done(String)
        /// The sheet stays open with this sentence.
        case stays(String)
        /// The business changed its quote: the sheet closes and the new terms show.
        case termsChanged(String)
        /// The access note can't be kept safely now: approve without it, or later.
        case accessUnavailable(String)
    }

    let dispatchId: String
    /// The business acting, when a business opened it (its invite or its job).
    let businessId: String?
    private(set) var phase: Phase = .loading
    /// The action going through (`approve`, `confirm`, …).
    private(set) var working: String?
    var toast: ToastMessage?
    /// What a person is offered, read from their list when the request's invite leaves it out.
    private(set) var personOffer: DispatchInviteHelpExtras?
    /// This business passed on the invite: the screen says so and closes.
    private(set) var passed = false
    /// Cancelling was refused because the deposit is paid (`DEPOSIT_PAID`): the server's words and its two doors.
    var depositPaid: DepositPaidRefusal?

    struct DepositPaidRefusal: Identifiable, Equatable {
        let message: String
        let roomId: String?

        var id: String {
            message
        }
    }

    let api: APIClient
    /// The approval a request id was made for: a retry of the same one keeps it.
    @ObservationIgnored private var pendingApproval: (key: String, id: String)?

    init(dispatchId: String, businessId: String? = nil, api: APIClient = .shared) {
        self.dispatchId = dispatchId
        self.businessId = businessId
        self.api = api
    }

    var dispatch: DispatchDTO? {
        if case let .loaded(dispatch) = phase { return dispatch }
        return nil
    }

    /// A deposit still owed for the quote they picked (the card sheet was closed or failed).
    var owedDeposit: DispatchPayDTO? {
        guard let dispatch, dispatch.role == "requester", dispatch.status == "offers_ready" else { return nil }
        return dispatch.pendingApproval?.pay
    }

    // MARK: - Reading

    func load() async {
        do {
            let answer: DispatchEnvelope = try await api.request(DispatchEndpoints.dispatch(id: dispatchId, businessId: businessId))
            if let dispatch = answer.dispatch {
                phase = .loaded(dispatch)
                await readPersonOffer(dispatch)
            } else {
                phase = .unavailable
            }
        } catch {
            guard !Task.isCancelled else { return }
            if DispatchFailure.isOff(error) {
                phase = .unavailable
            } else if dispatch == nil {
                phase = .failed(DispatchFailure.message(error, fallback: "Couldn't load this request."))
            }
        }
    }

    /// A person asked privately reads what is offered before saying yes; the request's own invite may leave it out, the
    /// list of requests asked of them (`GET /invites/mine`) carries it.
    private func readPersonOffer(_ dispatch: DispatchDTO) async {
        guard businessId == nil, dispatch.role == "invited", dispatch.invite?.help?.pool == nil, let inviteId = dispatch.invite?.id,
              personOffer == nil else { return }
        let page: DispatchInvitesPage? = try? await api.request(DispatchEndpoints.invites(businessId: nil))
        personOffer = page?.invites.first { $0.id == inviteId }?.help
    }

    /// The dispatch an answer (or a `409`'s body) carried, else a fresh read.
    func show(_ answer: DispatchDTO?) async {
        if let answer {
            phase = .loaded(answer)
        } else {
            await load()
        }
    }

    // MARK: - The requester: picking a quote

    func approve(_ quote: DispatchQuoteDTO, accessKind: String?, note: String?) async -> ApproveOutcome {
        guard working == nil, let digest = quote.termsDigest, !digest.isEmpty else {
            return .stays("This quote can't be picked right now. Pull to refresh and try again.")
        }
        let trimmed = note?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let sealed: String? = trimmed.isEmpty ? nil : String(trimmed.prefix(500))
        let kind = sealed == nil ? accessKind : (accessKind ?? "person_present")
        let key = [quote.inviteId, digest, kind ?? "", sealed ?? ""].joined(separator: "|")
        if pendingApproval?.key != key { pendingApproval = (key, UUID().uuidString.lowercased()) }
        guard let requestId = pendingApproval?.id else { return .stays("Try again.") }
        working = "approve"
        defer { working = nil }
        let body = DispatchApproveBody(
            inviteId: quote.inviteId,
            termsDigest: digest,
            accessKind: kind,
            accessInstructions: sealed,
            clientRequestId: requestId
        )
        do {
            let answer: DispatchApproveResponse = try await api.dispatchPayCall(DispatchEndpoints.approve(id: dispatchId, body: body))
            pendingApproval = nil
            await show(answer.dispatch)
            if let sheet = answer.sheet {
                // A Crew Day home: its price is held on the card now (2B.7).
                let held = await present(sheet)
                let words = toast?.text ?? "Nothing was held."
                toast = nil
                return held ? .done(words) : .stays(words)
            }
            guard let pay = answer.pay else { return .done("Booked. They'll see your address when the job is near.") }
            return await payDeposit(pay)
        } catch {
            if DispatchFailure.termsChanged(error) {
                pendingApproval = nil
                await show(DispatchFailure.dispatch(in: error))
                return .termsChanged("They changed their quote. Check the new terms before you pick it.")
            }
            if DispatchFailure.accessUnavailable(error), sealed != nil {
                return .accessUnavailable(
                    "Your access note can't be kept safely right now. Book without it and tell them in the chat, or try again later."
                )
            }
            if let now = DispatchFailure.dispatch(in: error) {
                // `ALREADY_APPROVED` and the like: draw where it is now.
                phase = .loaded(now)
                return .stays(DispatchFailure.message(error, fallback: "This request has moved on."))
            }
            // It may have gone through before the answer was lost: what the server says now decides.
            await load()
            if let now = dispatch, now.pendingApproval?.inviteId == quote.inviteId || now.quotes.contains(where: {
                $0.inviteId == quote.inviteId && $0.state == "accepted"
            }) {
                pendingApproval = nil
                if let pay = owedDeposit { return await payDeposit(pay) }
                return .done("Booked.")
            }
            return .stays(DispatchFailure.message(error, fallback: "Couldn't book this quote. Try again."))
        }
    }

    /// The deposit is an ordinary Wave C invoice, paid by card as any invoice is (addendum `ta-core` D.5).
    func payDeposit(_ pay: DispatchPayDTO) async -> ApproveOutcome {
        working = "deposit"
        defer { working = nil }
        let payment = InvoiceDetailViewModel(invoiceId: pay.invoiceId, api: api)
        await payment.load()
        if case let .error(message) = payment.state { return .stays(message) }
        await payment.payNow()
        switch payment.paymentStatus {
        case .paid, .unconfirmed:
            // Booked only when the server has said so.
            return await isBookedSoon()
                ? .done("Deposit paid. You're booked.")
                : .done("Payment sent. This request will update in a moment.")
        case .canceled:
            await load()
            return .done("Payment canceled. Nothing was charged. Pay the deposit to keep the booking.")
        case let .declined(message):
            await load()
            return .stays(message)
        case .idle, .paying:
            await load()
            return .done("Finish paying the deposit to keep the booking.")
        }
    }

    /// The server hears the deposit a moment after the card sheet: read again a few times, until it says so.
    private func isBookedSoon() async -> Bool {
        for seconds in [0.0, 1, 2, 3] {
            if seconds > 0 { try? await Task.sleep(for: .seconds(seconds)) }
            await load()
            if let status = dispatch?.status, status != "offers_ready" { return true }
        }
        return false
    }

    func payOwedDeposit() async {
        guard let owed = owedDeposit else { return }
        switch await payDeposit(owed) {
        case let .done(message): toast = ToastMessage(text: message, kind: .success)
        case let .stays(message), let .termsChanged(message), let .accessUnavailable(message):
            toast = ToastMessage(text: message, kind: .error)
        }
    }

    /// Sets or replaces how the business gets in, while scheduled.
    func setAccess(kind: String, note: String) async -> String? {
        guard working == nil else { return nil }
        let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
        working = "access"
        defer { working = nil }
        do {
            let body = DispatchAccessBody(accessKind: kind, accessInstructions: words.isEmpty ? nil : String(words.prefix(500)))
            let answer: DispatchEnvelope = try await api.request(DispatchEndpoints.access(id: dispatchId, body: body))
            await show(answer.dispatch)
            if !words.isEmpty { toast = ToastMessage(text: "Saved. They see it only while the job is on.", kind: .success) }
            return nil
        } catch {
            if DispatchFailure.accessUnavailable(error) {
                return "Your access note can't be kept safely right now. Tell them in the chat, or try again later."
            }
            return DispatchFailure.message(error, fallback: "Couldn't save that. Try again.")
        }
    }

    // MARK: - After it's booked

    func confirm() async {
        await perform("confirm", success: "Work confirmed.") {
            try await self.api.request(DispatchEndpoints.confirm(id: self.dispatchId))
        }
    }

    /// "Something's wrong": one tap; the words go to the team through `attention.support_url` afterwards.
    func attention() async {
        await perform("attention", success: "The Pantopus team will look into it. Write to them from this page.") {
            try await self.api.request(DispatchEndpoints.attention(id: self.dispatchId, businessId: self.businessId))
        }
    }

    func cancel(reason: DispatchCancelReason? = nil) async {
        await perform("cancel", success: "Request cancelled.") {
            try await self.api.request(DispatchEndpoints.cancel(id: self.dispatchId, businessId: self.businessId, reason: reason))
        }
    }

    /// Takes the access note back and locks the address at once, without calling the job off (lead, 12-19;
    /// `POST /:id/access { revoke: true }`).
    func lockNow() async {
        guard working == nil else { return }
        working = "access"
        defer { working = nil }
        do {
            let answer: DispatchEnvelope = try await api.request(DispatchEndpoints.access(
                id: dispatchId,
                body: DispatchAccessBody(revoke: true)
            ))
            await show(answer.dispatch)
            toast = ToastMessage(text: "Your note is wiped and the address is locked again.", kind: .success)
        } catch {
            toast = ToastMessage(text: DispatchFailure.message(error, fallback: "Couldn't do that. Try again."), kind: .error)
        }
    }

    // MARK: - The business

    /// The business doing it: on its way.
    func start() async {
        await perform("start", success: "They'll see you're on your way.") {
            try await self.api.request(DispatchEndpoints.status(
                id: self.dispatchId,
                body: DispatchStatusBody(status: "in_motion", businessId: self.businessId)
            ))
        }
    }

    /// The business doing it: done, with a note and photos for the customer.
    func reportDone(notes: String, mediaFileIds: [String] = []) async {
        let words = notes.trimmingCharacters(in: .whitespacesAndNewlines)
        let proof = DispatchStatusBody.Proof(
            mediaFileIds: mediaFileIds.isEmpty ? nil : Array(mediaFileIds.prefix(DispatchPhotoTray.usual)),
            notes: words.isEmpty ? nil : String(words.prefix(1000))
        )
        await perform("report_done", success: "Sent. They'll confirm it's done.") {
            try await self.api.request(DispatchEndpoints.status(
                id: self.dispatchId,
                body: DispatchStatusBody(status: "reported_done", completionProof: proof, businessId: self.businessId)
            ))
        }
    }

    /// An invited business passes: one tap, no reason, and the requester never learns of it (D2-INV-3).
    func decline() async {
        guard working == nil, let inviteId = dispatch?.invite?.id else { return }
        working = "decline"
        defer { working = nil }
        do {
            _ = try await api.request(
                DispatchEndpoints.respond(inviteId: inviteId, body: .decline(businessId: businessId)),
                as: EmptyResponse.self
            )
            passed = true
        } catch {
            // Already gone (passed on before, or closed): nothing more to do here.
            if DispatchFailure.isOff(error) || DispatchFailure.code(error) == "INVITE_CLOSED" {
                passed = true
                return
            }
            toast = ToastMessage(text: DispatchFailure.message(error, fallback: "Couldn't do that. Try again."), kind: .error)
        }
    }

    /// The business's quote went out from the quote form: draw what the server answered.
    func quoted(_ answer: DispatchDTO?) async {
        await show(answer)
        toast = ToastMessage(text: "Quote sent. They'll see it beside the others.", kind: .success)
    }

    private func perform(_ action: String, success: String, _ work: () async throws -> DispatchEnvelope) async {
        guard working == nil else { return }
        let before = dispatch?.status
        working = action
        defer { working = nil }
        do {
            let answer = try await work()
            await show(answer.dispatch)
            toast = ToastMessage(text: success, kind: .success)
        } catch {
            if DispatchFailure.code(error) == "DEPOSIT_PAID" {
                depositPaid = DepositPaidRefusal(
                    message: DispatchFailure.message(error, fallback: "The deposit is paid, so the business refunds it."),
                    roomId: DispatchFailure.roomId(in: error) ?? dispatch?.roomId
                )
                return
            }
            if let now = DispatchFailure.dispatch(in: error) {
                phase = .loaded(now)
            } else {
                // It may have gone through before the answer was lost.
                await load()
                if let now = dispatch?.status, now != before {
                    toast = ToastMessage(text: success, kind: .success)
                    return
                }
            }
            toast = ToastMessage(text: DispatchFailure.message(error, fallback: "Couldn't do that. Try again."), kind: .error)
        }
    }
}

// MARK: - 2B: people, card holds and Crew Days

extension DispatchDetailModel {
    /// An invited person says "I can help": the first to accept is booked; the others are thanked.
    func accept() async {
        guard working == nil, let inviteId = dispatch?.invite?.id else { return }
        working = "accept"
        defer { working = nil }
        do {
            let answer: DispatchRespondResponse = try await api.request(
                DispatchEndpoints.respond(inviteId: inviteId, body: DispatchRespondBody(action: "accept"))
            )
            await show(answer.dispatch)
            toast = ToastMessage(text: "You're helping. Thank you!", kind: .success)
        } catch {
            if DispatchFailure.code(error) == "INVITE_CLOSED" || DispatchFailure.isOff(error) {
                toast = ToastMessage(text: "Someone else already took this one. Thanks for offering.", kind: .neutral)
                passed = true
                return
            }
            toast = ToastMessage(text: DispatchFailure.message(error, fallback: "Couldn't do that. Try again."), kind: .error)
        }
    }

    /// The helper (or crew) gives the whole payment back before it is paid out.
    func refundPayment() async {
        guard working == nil else { return }
        working = "refund"
        defer { working = nil }
        do {
            let answer: DispatchEnvelope = try await api.request(DispatchEndpoints.refund(id: dispatchId, businessId: businessId))
            await show(answer.dispatch)
            toast = ToastMessage(text: "The refund was sent to the bank.", kind: .success)
        } catch {
            toast = ToastMessage(text: DispatchFailure.message(error, fallback: "Couldn't do that. Try again."), kind: .error)
        }
    }

    /// The card hold this dispatch waits on from the person, on the payment sheet.
    func payHold() async {
        guard working == nil else { return }
        working = "deposit"
        defer { working = nil }
        do {
            let answer: DispatchPayAnswer = try await api.dispatchPayCall(DispatchEndpoints.pay(id: dispatchId))
            await show(answer.dispatch)
            if let sheet = answer.sheet { await present(sheet) }
        } catch {
            toast = ToastMessage(text: DispatchFailure.message(error, fallback: "Couldn't open the card hold. Try again."), kind: .error)
        }
    }

    /// A moved Crew Day: approve the new date (a card hold again when the old one is too short), or cancel.
    func reapprove() async {
        guard working == nil, let digest = dispatch?.help?.termsDigest else { return }
        working = "approve"
        defer { working = nil }
        do {
            let body = DispatchReapproveBody(termsDigest: digest, clientRequestId: UUID().uuidString.lowercased())
            let answer: DispatchApproveResponse = try await api.dispatchPayCall(DispatchEndpoints.reapprove(id: dispatchId, body: body))
            await show(answer.dispatch)
            if let sheet = answer.sheet { await present(sheet) } else {
                toast = ToastMessage(text: "New date approved.", kind: .success)
            }
        } catch {
            if let now = DispatchFailure.dispatch(in: error) { phase = .loaded(now) }
            toast = ToastMessage(text: DispatchFailure.message(error, fallback: "Couldn't approve that. Try again."), kind: .error)
        }
    }

    /// The crew moves its day (weather): every home is asked to approve the new date.
    func reschedule(groupId: String, start: Date, hours: Int) async -> String? {
        guard working == nil, let businessId else { return "Open this from your business to move its day." }
        working = "reschedule"
        defer { working = nil }
        let window = DispatchWindowDTO(
            startAt: QuoteTime.text(start),
            endAt: QuoteTime.text(start.addingTimeInterval(TimeInterval(hours * 3600)))
        )
        do {
            let body = CrewDayRescheduleBody(businessId: businessId, window: window, reason: "weather")
            _ = try await api.request(DispatchEndpoints.rescheduleCrewDay(groupId: groupId, body: body), as: EmptyResponse.self)
            await load()
            toast = ToastMessage(text: "Moved. Each home is asked to approve the new date.", kind: .success)
            return nil
        } catch {
            return DispatchFailure.message(error, fallback: "Couldn't move the day. Try again.")
        }
    }

    /// The card hold on the payment sheet; true once it is held. Its toast says how it went.
    @discardableResult
    private func present(_ sheet: DispatchPaymentSheetDTO) async -> Bool {
        switch await CheckoutCoordinator().present(sheet.sheetParams) {
        case .paid:
            do {
                _ = try await api.request(DispatchEndpoints.payConfirm(id: dispatchId), as: DispatchEnvelope.self)
            } catch let error where DispatchFailure.code(error) == "NOBODY_AVAILABLE" {
                // The card went through but nobody could be asked any more: the hold is let go, the request is a draft again.
                await load()
                toast = ToastMessage(text: DispatchFailure.message(error, fallback: "Nobody could take this right now."), kind: .error)
                return false
            } catch {
                // A late webhook: the hold shows on the next read.
            }
            await load()
            toast = ToastMessage(text: "Held on your card. You pay when you confirm the work.", kind: .success)
            return true
        case .canceled:
            toast = ToastMessage(text: "Nothing was held.", kind: .neutral)
        case let .declined(message), let .failed(message):
            toast = ToastMessage(text: message, kind: .error)
        }
        return false
    }
}
