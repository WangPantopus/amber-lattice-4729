//
//  QuoteVisitSheet.swift
//  Pantopus
//
//  Book a visit (business Wave C, decision 1): a time for an accepted job that
//  has none on the calendar, never booked or unscheduled, picked as on the
//  quote sheet and on the business's clock (`card.time_zone`). Its opening
//  hours don't apply; the server says when nobody who does the service is
//  free then. One `client_request_id` goes with a time across its retries, so
//  an answer that was lost books nothing twice. A big screen shows the month,
//  with the time and the lengths beside it, and what else is on that day.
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

    /// The lengths offered, with the quote's own, also once another is picked.
    var durations: [Int] {
        QuoteTime.durations(with: card.durationMin)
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
    /// What the sheet holds, and its bar, are this tall: an iPad's card is as tall. The month's usual height until
    /// it is measured.
    @State private var height: CGFloat = 420
    @State private var barHeight: CGFloat = 72

    var body: some View {
        NavigationStack {
            ScrollView {
                Group {
                    // The day, the time and the length are the model's, so opening or closing the Duo keeps them.
                    if WideLayout.isBigScreen {
                        QuoteVisitMonth(viewModel: viewModel)
                    } else {
                        rows
                            .frame(maxWidth: 640)
                    }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: .infinity)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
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
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barHeight = $0 }
            }
        }
        .quoteCardHeight(height + barHeight)
        .interactiveDismissDisabled(viewModel.isSending)
        // Page-wide on an iPad, for the month and the time side by side, and only as tall. Phones keep their sheet.
        .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
        .accessibilityIdentifier("quoteVisit")
        .closesOnEscape("Cancel", enabled: !viewModel.isSending, perform: onDismiss)
    }

    /// A phone's rows.
    private var rows: some View {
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
    }
}

/// The visit on a big screen: the month, and beside it the job, the time it starts and every length one tap away, then
/// what is already on that day, in a column of its own on a page-wide card. One under the other where two don't fit (the
/// half-folded Duo, a narrow window) and at the accessibility text sizes.
private struct QuoteVisitMonth: View {
    @Bindable var viewModel: QuoteVisitViewModel
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var calendar = QuoteDayVisits()
    @State private var hinge: PlaceHinge?

    private var day: QuoteDayVisits.Day {
        QuoteDayVisits.Day(businessId: viewModel.businessId, of: viewModel.startAt, in: viewModel.timeZone)
    }

    /// Where bookings are on, and unless the day can't be read.
    private var showsOthers: Bool {
        LaunchFeatures.publicScheduling && !calendar.couldNotRead(day)
    }

    var body: some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                stacked
            } else {
                ViewThatFits(in: .horizontal) {
                    // Never three across a fold: the one in the middle would lie on it.
                    if hinge == nil, showsOthers {
                        HStack(alignment: .top, spacing: Spacing.s5) {
                            month
                                .frame(minWidth: 340, idealWidth: 340, maxWidth: .infinity)
                            time
                                .frame(minWidth: 240, idealWidth: 240, maxWidth: .infinity)
                            others
                                .frame(minWidth: 240, idealWidth: 240, maxWidth: .infinity)
                        }
                    }
                    HStack(alignment: .top, spacing: Spacing.s5) {
                        month
                            .frame(minWidth: 340, idealWidth: 340, maxWidth: .infinity)
                        VStack(alignment: .leading, spacing: Spacing.s4) {
                            time
                            others
                        }
                        .frame(minWidth: 240, idealWidth: 240, maxWidth: .infinity)
                    }
                    stacked
                }
            }
        }
        .readsPlaceHinge($hinge)
        .task(id: day) { if LaunchFeatures.publicScheduling { await calendar.read(day) } }
    }

    private var stacked: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            month
            time
            others
        }
    }

    @ViewBuilder private var others: some View {
        if showsOthers {
            QuoteDayList(
                calendar: calendar,
                day: day,
                startAt: viewModel.startAt,
                // "Not sure yet" leaves it to the quote's own length.
                duration: viewModel.duration ?? viewModel.card.durationMin,
                timeZone: viewModel.timeZone,
                holdsTwo: true,
                identifier: "quoteVisit"
            )
            .quotePanel()
        }
    }

    private var month: some View {
        DatePicker("Day", selection: $viewModel.startAt, in: Date()..., displayedComponents: .date)
            .datePickerStyle(.graphical)
            .tint(Theme.Color.business)
            .environment(\.timeZone, viewModel.timeZone)
            .accessibilityIdentifier("quoteVisit.when.day")
            .quotePanel()
    }

    private var time: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            VStack(alignment: .leading, spacing: 2) {
                Text(viewModel.card.title)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if let name = viewModel.card.customer?.displayName {
                    Text("For \(name)")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("quoteVisit.customer")
                }
            }
            VStack(alignment: .leading, spacing: Spacing.s3) {
                // The visit in words, as it will read on the quote's card.
                Text(QuoteTime.words(viewModel.startAt, minutes: viewModel.duration, in: viewModel.timeZone))
                    .scaledFont(15, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("quoteVisit.when.words")
                QuotePickerRow(title: "Starts") {
                    DatePicker("Starts", selection: $viewModel.startAt, in: Date()..., displayedComponents: .hourAndMinute)
                        .labelsHidden()
                        .tint(Theme.Color.business)
                        .environment(\.timeZone, viewModel.timeZone)
                        .accessibilityIdentifier("quoteVisit.when.start")
                }
                Text("Takes")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                ClaimChipFlow(spacing: Spacing.s2) {
                    lengthChip(nil)
                    ForEach(viewModel.durations, id: \.self) { lengthChip($0) }
                }
            }
            .quotePanel()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func lengthChip(_ minutes: Int?) -> some View {
        let isOn = viewModel.duration == minutes
        return Button { viewModel.duration = minutes } label: {
            Text(minutes.map(QuoteTime.length) ?? "Not sure yet")
                .scaledFont(14, weight: .medium)
                .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appText)
                .padding(.horizontal, Spacing.s3)
                .frame(minHeight: 36)
                .background(isOn ? Theme.Color.businessSolid : Theme.Color.appSurfaceSunken, in: Capsule())
                .pointerLift(cornerRadius: Radii.pill)
                .hitArea(vertical: 4)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Takes, \(minutes.map(QuoteTime.length) ?? "Not sure yet")")
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("quoteVisit.when.duration.\(minutes ?? 0)")
    }
}
