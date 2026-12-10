//
//  NoticeActions.swift
//  Pantopus
//
//  What a quote's notice offers on its row besides opening it (business Wave C
//  follow-up, decision 1; CONTRACT §1.5):
//    - `metadata.action == "cancel_job"` (the customer's notices while a job's
//      visit is unscheduled and its deposit held): one button in the server's
//      words (`cancel_job_text`), asked first with `cancel_text`, that sends
//      `POST /api/quotes/<quote_id>/cancel`. A refusal is its sentence under
//      the row; a 409 takes the button away, a refund that hasn't gone through
//      (`refund_pending`) turns it into Try again.
//    - `metadata.support_url` (a refund Pantopus couldn't make): "Contact
//      Pantopus support" in the body opens it.
//  Every other notice draws nothing more.
//

import Foundation
import Observation
import SwiftUI

/// What a notice's row draws besides its own words: a button (and why it was refused) under it, and its body with a
/// link in it.
public struct NotificationRowExtras: Sendable {
    public var footer: RowFooter?
    public var bodyText: AttributedString?

    public init(footer: RowFooter? = nil, bodyText: AttributedString? = nil) {
        self.footer = footer
        self.bodyText = bodyText
    }
}

/// Cancel job, asked first: the notice it was tapped on, its job, and the alert's words (the server's).
struct NoticeCancelJobRequest: Identifiable, Equatable {
    /// The notification's id.
    let id: String
    let quoteId: String
    let buttonText: String
    let cancelText: String?
}

@Observable
@MainActor
final class NoticeActions {
    /// Cancel job awaiting its yes; the screen's alert presents it.
    var pendingCancel: NoticeCancelJobRequest?
    /// "Job cancelled." once a cancel went through; the screen floats it and clears it.
    var toast: String?
    /// Redraws the list's rows (the view model's `rebuild`).
    @ObservationIgnored var onChange: @MainActor () -> Void = {}

    /// Jobs whose button has gone: cancelled here, or refused with a 409 (booked again, already over, …).
    @ObservationIgnored private var closedQuotes: Set<String> = []
    /// Why Cancel job was refused, and for which job, by notification id.
    @ObservationIgnored private var refusals: [String: (quoteId: String, refusal: QuoteJobRefusal)] = [:]
    /// Jobs (quote ids) whose Cancel job is on its way: one send a job, whichever of its notices was tapped.
    @ObservationIgnored private var sending: Set<String> = []
    private let api: APIClient

    init(api: APIClient) {
        self.api = api
    }

    func extras(for dto: NotificationDTO) -> NotificationRowExtras {
        NotificationRowExtras(footer: footer(for: dto), bodyText: Self.linkedBody(dto))
    }

    /// The button's tap: asks first; after a refund that hadn't gone through, Try again sends it again at once.
    func tapCancel(_ request: NoticeCancelJobRequest) {
        guard !sending.contains(request.quoteId), !closedQuotes.contains(request.quoteId) else { return }
        if refusals[request.id]?.refusal.triesAgain == true {
            Task { await cancelJob(request) }
        } else {
            pendingCancel = request
        }
    }

    /// `POST /api/quotes/:quoteId/cancel`, no body. Its deposit comes back in full and the job is called off.
    func cancelJob(_ request: NoticeCancelJobRequest) async {
        guard !sending.contains(request.quoteId), !closedQuotes.contains(request.quoteId) else { return }
        sending.insert(request.quoteId)
        do {
            _ = try await api.request(ServiceBookingEndpoints.cancelQuoteJob(quoteId: request.quoteId), as: JSONValue.self)
            closedQuotes.insert(request.quoteId)
            refusals = refusals.filter { $0.value.quoteId != request.quoteId }
            toast = "Job cancelled."
        } catch where !closedQuotes.contains(request.quoteId) {
            // A job already cancelled here has nothing more to say.
            refusals[request.id] = (request.quoteId, Self.refusal(from: error))
            // Only a refusal that says the job can't be cancelled here any more takes the button away: one that says
            // to try again (a payment going through, a refund on its way) keeps it.
            if Self.closingCodes.contains(Self.answer(from: error)?.code ?? "") { closedQuotes.insert(request.quoteId) }
        } catch {}
        sending.remove(request.quoteId)
        onChange()
    }

    // MARK: - Rows

    private func footer(for dto: NotificationDTO) -> RowFooter? {
        let refusal = refusals[dto.id]?.refusal
        var actions: [RowFooterAction] = []
        if let request = Self.cancelRequest(dto), !closedQuotes.contains(request.quoteId) {
            actions.append(RowFooterAction(
                title: refusal?.triesAgain == true ? "Try again" : request.buttonText,
                variant: .ghost,
                identifier: "notifications.row.\(dto.id).cancelJob"
            ) { [weak self] in
                Task { @MainActor in self?.tapCancel(request) }
            })
        }
        let message = refusal.map { NoticeSupportLink.linked($0.text, url: $0.supportUrl) ?? AttributedString($0.text) }
        guard !actions.isEmpty || message != nil else { return nil }
        return RowFooter(actions: actions, message: message, messageIdentifier: "notifications.row.\(dto.id).cancelJobError")
    }

    /// The notice's Cancel job, while its metadata offers one.
    static func cancelRequest(_ dto: NotificationDTO) -> NoticeCancelJobRequest? {
        guard let meta = dto.metadata, meta.action == "cancel_job",
              let quoteId = meta.quoteId, !quoteId.isEmpty else { return nil }
        let words = meta.cancelJobText.flatMap { $0.isEmpty ? nil : $0 } ?? "Cancel job"
        return NoticeCancelJobRequest(id: dto.id, quoteId: quoteId, buttonText: words, cancelText: meta.cancelText)
    }

    /// The body with its "Contact Pantopus support" opening the notice's `support_url` (an email to support).
    private static func linkedBody(_ dto: NotificationDTO) -> AttributedString? {
        guard let body = dto.body, let url = dto.metadata?.supportUrl.flatMap(URL.init(string:)),
              url.scheme.map({ ["mailto", "https"].contains($0.lowercased()) }) == true else { return nil }
        return NoticeSupportLink.linked(body, url: url)
    }

    /// A new visit was booked, or the job is over: nothing is left to cancel from the notice.
    private static let closingCodes: Set<String> = [
        "VISIT_BOOKED", "NOT_CANCELLABLE", "QUOTE_CLOSED", "QUOTE_CHANGED", "QUOTE_EXPIRED"
    ]

    /// The server's answer `{ error, code, support_url? }`, as the booking page reads it.
    private static func answer(from error: any Error) -> QuoteRouteRefusal? {
        let body: String? = switch error as? APIError {
        case let .clientError(_, message): message
        case let .server(_, text): text
        default: nil
        }
        return body.flatMap { try? JSONDecoder().decode(QuoteRouteRefusal.self, from: Data($0.utf8)) }
    }

    private static func refusal(from error: any Error) -> QuoteJobRefusal {
        let answer = Self.answer(from: error)
        return QuoteJobRefusal(
            text: answer?.error ?? (error as? APIError)?.errorDescription ?? "Couldn't cancel this job. Try again.",
            supportUrl: answer?.supportUrl.flatMap(URL.init(string:)),
            triesAgain: answer?.code == "refund_pending"
        )
    }
}

/// "Contact Pantopus support" (any case), else "Pantopus support", in a server sentence: a link, drawn as the booking
/// screens draw theirs (`RefundSupport.linking`).
enum NoticeSupportLink {
    static func linked(_ text: String, url: URL?) -> AttributedString? {
        guard let url else { return nil }
        let phrase = "Contact Pantopus support"
        var words = AttributedString(text)
        guard let range = words.range(of: phrase, options: .caseInsensitive)
            ?? words.range(of: "Pantopus support", options: .caseInsensitive) else { return nil }
        if let style = RefundSupport.linking(phrase, url: url).runs.first?.attributes {
            words[range].mergeAttributes(style)
        }
        return words
    }
}

extension View {
    /// A notice's Cancel job confirmation, its "Job cancelled." toast, and support links that open an email (with no
    /// mail app, the address to copy).
    func noticeActions(_ actions: NoticeActions) -> some View {
        modifier(NoticeActionsChrome(actions: actions))
    }
}

private struct NoticeActionsChrome: ViewModifier {
    let actions: NoticeActions

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottom) {
                if let toast = actions.toast {
                    ToastView(message: ToastMessage(text: toast, kind: .success))
                        .padding(.bottom, Spacing.s10)
                        .dismissToast(after: toast) {
                            if actions.toast == toast { actions.toast = nil }
                        }
                }
            }
            .alert(
                actions.pendingCancel.map { "\($0.buttonText)?" } ?? "",
                isPresented: Binding(
                    get: { actions.pendingCancel != nil },
                    set: { presented in if !presented { actions.pendingCancel = nil } }
                ),
                presenting: actions.pendingCancel
            ) { request in
                // Dismissing the alert clears `pendingCancel` before this runs, so send the request it presented.
                Button(request.buttonText, role: .destructive) {
                    Task { @MainActor in await actions.cancelJob(request) }
                }
                .accessibilityIdentifier("notifications.cancelJobConfirm")
                Button("Not now", role: .cancel) {}
                    .accessibilityIdentifier("notifications.cancelJobNotNow")
            } message: { request in
                if let text = request.cancelText { Text(text) }
            }
            .opensSupportMail()
    }
}
