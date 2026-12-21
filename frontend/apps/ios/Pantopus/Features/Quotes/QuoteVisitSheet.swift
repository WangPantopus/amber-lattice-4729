//
//  QuoteVisitSheet.swift
//  Pantopus
//
//  Book a visit (business Wave C, decision 1): a time for an accepted job that
//  has none on the calendar, never booked or unscheduled, picked as on the
//  quote sheet and on the business's clock (`card.time_zone`). Its opening
//  hours don't apply; the server says when nobody who does the service is
//  free then. One `client_request_id` goes with a time across its retries, so
//  an answer that was lost books nothing twice.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class QuoteVisitViewModel: Identifiable {
    let businessId: String
    let card: BusinessQuoteCardDTO
    /// Where the business is: its 9:00 AM is what the sheet's times mean.
    let timeZone: TimeZone
    var startAt: Date
    /// Minutes; nil leaves the length to the server (the quote's own, else the service's).
    var duration: Int?
    private(set) var isSending = false
    private(set) var sendError: String?

    private let api: APIClient
    /// A refusal's card is drawn at once: the job moved on, or has a visit already.
    private let onCard: @MainActor (BusinessQuoteCardDTO) -> Void
    /// The time a request id was made for: a retry of it keeps the id.
    @ObservationIgnored private var pending: (draft: BusinessQuoteVisitRequest, id: String)?

    init(
        businessId: String,
        card: BusinessQuoteCardDTO,
        api: APIClient = .shared,
        onCard: @escaping @MainActor (BusinessQuoteCardDTO) -> Void
    ) {
        self.businessId = businessId
        self.card = card
        self.api = api
        self.onCard = onCard
        let zone = card.timeZone.flatMap { TimeZone(identifier: $0) } ?? .current
        timeZone = zone
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        // As on the quote sheet: 9:00 AM tomorrow, where the business is.
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: Date()) ?? Date()
        startAt = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: tomorrow) ?? tomorrow
        duration = card.durationMin
    }

    /// The lengths offered, with the quote's own.
    var durations: [Int] {
        QuoteTime.durations(with: duration)
    }

    /// `POST …/visit`. The quote's card with its visit on it, or nil when it isn't booked (`sendError` says why).
    func send() async -> BusinessQuoteCardDTO? {
        guard !isSending else { return nil }
        sendError = nil
        let draft = BusinessQuoteVisitRequest(startAt: QuoteTime.text(startAt), durationMin: duration, clientRequestId: nil)
        if pending?.draft != draft { pending = (draft, UUID().uuidString.lowercased()) }
        guard let requestId = pending?.id else { return nil }
        var request = draft
        request.clientRequestId = requestId
        isSending = true
        defer { isSending = false }
        do {
            let answer: BusinessQuoteVisitResponse = try await api.request(
                BusinessQuotesEndpoints.bookVisit(businessId: businessId, id: card.id, body: request)
            )
            pending = nil
            return answer.card
        } catch {
            let refusal = BusinessQuoteRefusalBody.from(error)
            if let now = refusal?.card { onCard(now) }
            // That request's visit was cancelled since: the next try is a new one.
            if refusal?.code == "QUOTE_REQUEST_REUSED" { pending = nil }
            sendError = MoneyErrorBody.message(for: error, fallback: "Couldn't book this visit. Please try again.")
            return nil
        }
    }
}

struct QuoteVisitSheet: View {
    @Bindable var viewModel: QuoteVisitViewModel
    /// The visit is booked; the host closes the sheet and says so.
    let onBooked: @MainActor (BusinessQuoteCardDTO) -> Void
    let onDismiss: @MainActor () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if let name = viewModel.card.customer?.displayName {
                        Text("For \(name)")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .accessibilityIdentifier("quoteVisit.customer")
                    }
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        Text(QuoteSendViewModel.Extra.when.label)
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityAddTraits(.isHeader)
                        QuoteWhenPickers(
                            startAt: $viewModel.startAt,
                            duration: $viewModel.duration,
                            durations: viewModel.durations,
                            timeZone: viewModel.timeZone,
                            identifier: "quoteVisit"
                        )
                    }
                    .quotePanel()
                }
                .padding(Spacing.s4)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Book a visit")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onDismiss)
                        // A booking in flight finishes before the sheet can close.
                        .disabled(viewModel.isSending)
                        .accessibilityIdentifier("quoteVisit.cancel")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                QuoteSendBar(
                    title: "Book a visit",
                    error: viewModel.sendError,
                    isSending: viewModel.isSending,
                    isEnabled: true,
                    identifier: "quoteVisit"
                ) {
                    if let card = await viewModel.send() { onBooked(card) }
                }
            }
        }
        .interactiveDismissDisabled(viewModel.isSending)
        // A short sheet: a card sized to its content on an iPad; phones keep the full-height sheet and its handle.
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        .accessibilityIdentifier("quoteVisit")
    }
}
