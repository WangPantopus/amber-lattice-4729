//
//  QuoteSendSheet.swift
//  Pantopus
//
//  A business's quote to the customer it is talking to (business Wave C). It
//  opens with one line, what and how much, and "Send quote"; a deposit, a
//  time, a note, another date or sales tax are one tap each. "Customer pays"
//  and "You get" are the server's, as on the invoice sheet. A wide sheet shows
//  the quote as the customer will read it beside the form.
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
        .task { await viewModel.load() }
        .onChange(of: viewModel.previewInput, initial: true) { _, _ in viewModel.schedulePreview() }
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
                Text(viewModel.dispatch?.forText ?? "For \(viewModel.customer?.name ?? "your customer")")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("quoteSheet.customer")
                if viewModel.showsServices { services }
                lines
                extras
                chips
                if !isBeside { money }
            }
        } result: {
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

    // MARK: - What can be added

    private var chips: some View {
        ClaimChipFlow(spacing: Spacing.s2) {
            if viewModel.lines.count < 20 {
                QuoteAddChip(label: "Add a line", spoken: "Add a line", identifier: "quoteSheet.addLine") { viewModel.addLine() }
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
            QuoteWhenPickers(
                startAt: $viewModel.startAt,
                duration: $viewModel.duration,
                durations: viewModel.durations,
                timeZone: viewModel.timeZone,
                identifier: "quoteSheet"
            )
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
