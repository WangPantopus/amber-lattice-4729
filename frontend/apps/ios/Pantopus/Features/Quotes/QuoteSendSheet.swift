//
//  QuoteSendSheet.swift
//  Pantopus
//
//  A business's quote to the customer it is talking to (business Wave C). It
//  opens with one line, what and how much, and "Send quote"; a deposit, a
//  time, a note, another date or sales tax are one tap each. "Customer pays"
//  and "You get" are the server's, as on the invoice sheet. A wide sheet shows
//  the quote as the customer will read it beside the form, and over it the job
//  a request asks for, so it is priced with its words and photos in view; in
//  one column on a big screen they stand over the price. With a time, a big
//  screen says what is already on the calendar that day.
//

import SwiftUI

struct QuoteSendSheet: View {
    @Bindable var viewModel: QuoteSendViewModel
    /// The quote went out; the host closes the sheet and says so.
    let onSent: @MainActor (BusinessQuoteSentResponse) -> Void
    let onDismiss: @MainActor () -> Void
    let onOpenPayouts: @MainActor () -> Void
    /// Answering a quote request (Track A dispatch): the quote went to whoever asked.
    var onAnswered: (@MainActor (DispatchRespondResponse) -> Void)?
    /// What else is on the day picked for the job.
    @State private var calendar = QuoteDayVisits()

    /// The day picked for the job, to look at on a big screen; nil without one.
    private var day: QuoteDayVisits.Day? {
        guard WideLayout.isBigScreen, LaunchFeatures.publicScheduling, viewModel.has(.when) else { return nil }
        return QuoteDayVisits.Day(businessId: viewModel.businessId, of: viewModel.startAt, in: viewModel.timeZone)
    }

    var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle(viewModel.isChange ? "Change quote" : "New quote")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Cancel", action: onDismiss)
                            // A send in flight finishes before the sheet can close.
                            .disabled(viewModel.isSending)
                            .accessibilityIdentifier("quoteSheet.cancel")
                    }
                }
        }
        .interactiveDismissDisabled(viewModel.isSending || viewModel.isWritten)
        .presentationDragIndicator(.visible)
        // A long form: a page-sized sheet on an iPad, where the quote shows beside it; phones keep their sheet.
        .presentationSizingPageOnIPad()
        .accessibilityIdentifier("quoteSheet")
        .closesOnEscape("Cancel", enabled: !viewModel.isSending && !viewModel.isWritten, perform: onDismiss)
        .task { await viewModel.load() }
        .task(id: day) { if let day { await calendar.read(day) } }
        .onChange(of: viewModel.previewInput, initial: true) { _, _ in viewModel.schedulePreview() }
        .onChange(of: viewModel.noteProblem) { previous, _ in viewModel.clearNoteError(previous) }
    }

    @ViewBuilder private var content: some View {
        if case let .failed(message) = viewModel.phase {
            ErrorState(message: message) { await viewModel.retry() }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            form
        }
    }

    /// Reading the quote being changed.
    private var isLoading: Bool {
        viewModel.phase == .loading
    }

    private var form: some View {
        QuoteFormBeside(identifier: "quoteSheet") { isBeside in
            if isLoading {
                loading
            } else {
                Text(viewModel.forText)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("quoteSheet.customer")
                if let offered = viewModel.offered {
                    Text(offered)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                // The sheet covers the job's page: in one column on a big screen the job is over its price.
                let showsJobHere = !isBeside && WideLayout.isBigScreen
                if showsJobHere { jobWords }
                if viewModel.showsServices { services }
                lines
                extras
                chips
                if viewModel.visits != nil, let words = viewModel.customerNote {
                    QuoteVisitPreview(words: words, showText: !isBeside)
                }
                if !isBeside { money }
                if showsJobHere { jobFacts }
            }
        } result: {
            job
            LivePreviewHeading(text: "What they see")
            if isLoading {
                Shimmer(height: 150, cornerRadius: Radii.lg)
            } else {
                QuotePreview(viewModel: viewModel)
                if hasMoney { LivePreviewHeading(text: "What you get") }
                money
            }
        } bar: {
            if !isLoading { bar }
        }
    }

    /// What they asked for: the job of a request, as its page shows it. Two photos stand side by side and more of them
    /// smaller, so what they will see and what it pays stay near.
    @ViewBuilder private var job: some View {
        if let job = viewModel.dispatch?.job {
            LivePreviewHeading(text: "What they asked for")
            DispatchJobPanel(
                scope: job,
                isMine: false,
                hasHeading: false,
                photoSize: [1: 150, 2: 118][job.photos.count] ?? 104
            )
        } else if let lead = viewModel.localRequest?.lead {
            LivePreviewHeading(text: "What they asked for")
            LocalRequestPanel(lead: lead)
            localWords
        }
    }

    @ViewBuilder private var jobWords: some View {
        if let job = viewModel.dispatch?.job, job.summary?.isEmpty == false || !job.photos.isEmpty {
            DispatchJobPanel(scope: job, isMine: false, isBrief: true)
        } else {
            localWords
        }
    }

    /// A local request's own words.
    @ViewBuilder private var localWords: some View {
        if let words = viewModel.localRequest?.lead.description, !words.isEmpty {
            DispatchPanel(identifier: "quoteSheet.localRequest") {
                Text(words)
                    .scaledFont(14.5)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    /// The rest of the job, to look back at under what it pays.
    @ViewBuilder private var jobFacts: some View {
        if let job = viewModel.dispatch?.job, job.hasFacts {
            LivePreviewHeading(text: "More about the job")
            DispatchPanel(identifier: "quoteSheet.jobFacts") { DispatchScopeRows(scope: job) }
        }
    }

    private var loading: some View {
        VStack(spacing: Spacing.s4) {
            Shimmer(height: 150, cornerRadius: Radii.lg)
            Shimmer(height: 44, cornerRadius: Radii.lg)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading the quote")
    }

    private var bar: some View {
        QuoteSendBar(
            title: viewModel.isChange ? "Send new quote" : "Send quote",
            error: viewModel.sendError,
            isSending: viewModel.isSending,
            isEnabled: !viewModel.needsPayouts,
            identifier: "quoteSheet"
        ) {
            Keyboard.close()
            if viewModel.dispatch != nil {
                if let answer = await viewModel.sendAnswer() { onAnswered?(answer) }
            } else if let sent = await viewModel.send() {
                onSent(sent)
            }
        }
    }

    private var lines: some View {
        ForEach($viewModel.lines) { line in
            QuoteLineFields(line: line, onRemove: remover(of: line.wrappedValue.id))
        }
    }

    /// The only line can't be taken off.
    private func remover(of id: UUID) -> (@MainActor () -> Void)? {
        guard viewModel.lines.count > 1 else { return nil }
        return { viewModel.removeLine(id) }
    }

    // MARK: - Starting from a service

    private var services: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(viewModel.services) { service in
                    Button { viewModel.use(service) } label: {
                        Text(label(for: service))
                            .scaledFont(14, weight: .medium)
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                            .padding(.horizontal, Spacing.s3)
                            .frame(minHeight: 40)
                            .background(Theme.Color.appSurface, in: Capsule())
                            .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: 1))
                            .pointerLift(cornerRadius: Radii.pill)
                            .hitArea(vertical: 2)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Fills in the quote")
                    .accessibilityIdentifier("quoteSheet.service")
                }
            }
        }
        .scrollClipDisabled()
    }

    private func label(for service: BusinessCatalogItemDTO) -> String {
        guard let cents = service.priceCents, cents > 0, (service.priceMaxCents ?? 0) <= cents else { return service.name }
        return "\(service.name) · $\(QuoteDraft.typed(cents))"
    }
}

// MARK: - What can be added

extension QuoteSendSheet {
    private var chips: some View {
        ClaimChipFlow(spacing: Spacing.s2) {
            if viewModel.lines.count < 20 {
                QuoteAddChip(label: "Add a line", spoken: "Add a line", identifier: "quoteSheet.addLine") { viewModel.addLine() }
            }
            if viewModel.visits == nil, ![QuoteVisitTerms.firstVisit, QuoteRepeatOffer.thisVisit].contains(where: viewModel.note.contains) {
                QuoteAddChip(label: "Visit terms", spoken: "Add visit terms", identifier: "quoteSheet.visits") {
                    viewModel.visits = QuoteVisitTerms()
                }
            }
            ForEach(viewModel.offeredExtras) { extra in
                QuoteAddChip(label: extra.label, spoken: extra.spoken, identifier: "quoteSheet.\(extra.rawValue)") {
                    viewModel.add(extra)
                }
            }
        }
    }

    @ViewBuilder private var extras: some View {
        if viewModel.has(.deposit) { deposit }
        if viewModel.has(.when) { when }
        if let visits = Binding($viewModel.visits) {
            QuoteExtraSection(title: "Visit terms", identifier: "quoteSheet.visits") {
                viewModel.visits = nil
            } content: {
                QuoteVisitFields(terms: visits)
            }
        }
        if viewModel.has(.note) {
            section(.note) {
                PantopusTextField(
                    "What they should know",
                    text: $viewModel.note,
                    placeholder: "What's included, what to have ready…",
                    identifier: "quoteSheet.note.text",
                    axis: .vertical
                )
            }
        }
        if viewModel.has(.goodUntil) { goodUntil }
        if viewModel.has(.tax) {
            section(.tax) {
                PantopusTextField(
                    "Sales tax",
                    text: $viewModel.taxText,
                    placeholder: "0.00",
                    keyboardType: .decimalPad,
                    identifier: "quoteSheet.tax.text",
                    leadingText: "$"
                )
            }
        }
    }

    private var deposit: some View {
        section(.deposit) {
            if let choices = viewModel.preview?.depositChoices, !choices.isEmpty {
                ClaimChipFlow(spacing: Spacing.s2) {
                    ForEach(choices) { choice in
                        Button { viewModel.depositText = QuoteDraft.typed(choice.cents) } label: {
                            Text("\(choice.label) · \(choice.text)")
                                .scaledFont(13.5, weight: .medium)
                                .foregroundStyle(Theme.Color.appText)
                                .padding(.horizontal, Spacing.s3)
                                .frame(minHeight: 36)
                                .background(Theme.Color.appSurfaceSunken, in: Capsule())
                                .pointerHighlight(cornerRadius: Radii.pill)
                                .hitArea(vertical: 4)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("quoteSheet.deposit.choice")
                    }
                }
            }
            PantopusTextField(
                "They pay this when they accept",
                text: $viewModel.depositText,
                placeholder: "0.00",
                state: viewModel.depositError.map { .error($0) } ?? .default,
                keyboardType: .decimalPad,
                identifier: "quoteSheet.deposit.text",
                leadingText: "$"
            )
            if viewModel.needsPayouts {
                QuotePayoutsBanner(text: viewModel.preview?.payoutsText, identifier: "quoteSheet", onOpenPayouts: onOpenPayouts)
            }
        }
    }

    private var when: some View {
        section(.when) {
            if let asked = viewModel.localRequest?.lead.whenText {
                DispatchNote(text: "They asked for: \(asked)", icon: .calendar)
            }
            QuoteWhenPickers(
                startAt: $viewModel.startAt,
                duration: $viewModel.duration,
                durations: viewModel.durations,
                timeZone: viewModel.timeZone,
                identifier: "quoteSheet"
            )
            if let day, !calendar.couldNotRead(day) {
                QuoteDayList(
                    calendar: calendar,
                    day: day,
                    startAt: viewModel.startAt,
                    duration: viewModel.duration,
                    timeZone: viewModel.timeZone,
                    identifier: "quoteSheet"
                )
            }
        }
    }

    private var goodUntil: some View {
        section(.goodUntil) {
            QuotePickerRow(title: "Last day") {
                DatePicker("Last day", selection: $viewModel.goodUntil, in: Date()...lastDay, displayedComponents: .date)
                    .labelsHidden()
                    .tint(Theme.Color.business)
                    .environment(\.timeZone, viewModel.timeZone)
                    .accessibilityIdentifier("quoteSheet.goodUntil.date")
            }
        }
    }

    /// The server keeps a quote up to 90 days; a day short of it, whatever the time zone.
    private var lastDay: Date {
        Calendar.current.date(byAdding: .day, value: 89, to: Date()) ?? Date()
    }

    private func section(_ extra: QuoteSendViewModel.Extra, @ViewBuilder _ content: () -> some View) -> some View {
        QuoteExtraSection(title: extra.label, identifier: "quoteSheet.\(extra.rawValue)") {
            viewModel.remove(extra)
        } content: {
            content()
        }
    }

    // MARK: - The money

    /// There are figures, on their way too, or a reason there are none.
    private var hasMoney: Bool {
        viewModel.preview?.quote.lines.isEmpty == false || viewModel.isPreviewing || viewModel.previewError != nil
    }

    @ViewBuilder private var money: some View {
        if let preview = viewModel.preview, !preview.quote.lines.isEmpty {
            SendQuoteBlock(quote: preview.quote, identifier: "quoteSheet")
                // Still the last figures while the new ones are worked out.
                .opacity(viewModel.isPreviewing ? 0.5 : 1)
        } else if viewModel.isPreviewing {
            Shimmer(height: 96, cornerRadius: Radii.md)
        } else if let error = viewModel.previewError {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text(error)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Button("Try again") { viewModel.schedulePreview() }
                    .scaledFont(13, weight: .semibold)
            }
            .accessibilityIdentifier("quoteSheet.feesError")
        }
    }
}
