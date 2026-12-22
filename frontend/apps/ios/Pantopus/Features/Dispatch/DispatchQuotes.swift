//
//  DispatchQuotes.swift
//  Pantopus
//
//  The quotes that arrived, side by side (Track A Sub-Wave 2A, spec §4 2A step 6), and picking one: the terms the
//  person binds to (the quote's `terms_digest`, D2-INV-5), the Wave C deposit by card where the quote asks one, and
//  how the business gets in, with a note shown to it only from a day before the job until a day after (D2-INV-2).
//  Only quotes that arrived are ever drawn: never how many were asked or who passed (D2-INV-3).
//

import SwiftUI

/// How the business gets in (spec §3 `access_kind`).
enum DispatchAccessKind: String, CaseIterable, Identifiable {
    case personPresent = "person_present"
    case exteriorOnly = "exterior_only"
    case porchPickup = "porch_pickup"
    case gateCode = "gate_code"
    case smartLockToken = "smart_lock_token"

    var id: String {
        rawValue
    }

    var label: String {
        switch self {
        case .personPresent: "Someone will be home"
        case .exteriorOnly: "Outside work only"
        case .porchPickup: "Porch pickup"
        case .gateCode: "Gate code"
        case .smartLockToken: "Smart lock code"
        }
    }

    /// The note field's hint for this kind.
    var hint: String {
        switch self {
        case .personPresent: "Anything they should know (optional)"
        case .exteriorOnly: "Where to start, side gate, dog in the yard… (optional)"
        case .porchPickup: "Where it will be (optional)"
        case .gateCode: "The gate code and where the gate is"
        case .smartLockToken: "The one-time code and which door"
        }
    }

    /// When the business can read the note, in words.
    static func windowWords(_ access: DispatchAccessDTO, role: String) -> String? {
        guard access.hasInstructions || access.instructions != nil else { return nil }
        let from = access.validFrom.flatMap(day)
        let until = access.expiresAt.flatMap(day)
        if role == "fulfiller" {
            guard let until else { return "This note is for this job only." }
            return "This note is for this job only, until \(until)."
        }
        switch (from, until) {
        case let (from?, until?): return "They can read your note from \(from) until \(until), then it's wiped."
        case let (nil, until?): return "They can read your note until \(until), then it's wiped."
        default: return "They can read your note only while the job is on, then it's wiped."
        }
    }

    private static func day(_ iso: String) -> String? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = fractional.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return nil }
        return date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().hour().minute())
    }
}

/// The quotes that arrived, side by side when they fit, else in a row to scroll.
struct DispatchQuotesSection: View {
    let quotes: [DispatchQuoteDTO]
    let onPick: @MainActor (DispatchQuoteDTO) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(quotes.count == 1 ? "1 quote" : "\(quotes.count) quotes")
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if quotes.count <= 2 {
                // Two fit side by side on a phone; their words wrap.
                HStack(alignment: .top, spacing: Spacing.s2) {
                    ForEach(quotes) { card($0).frame(maxWidth: .infinity) }
                }
            } else {
                // Side by side where they all fit at a readable width (three need 676 pt: the iPad's 840 pt column);
                // else a row to scroll, as on a phone and in the open Duo's 672 pt column.
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .top, spacing: Spacing.s2) {
                        ForEach(quotes) { card($0).frame(minWidth: 220, idealWidth: 220, maxWidth: .infinity) }
                    }
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(alignment: .top, spacing: Spacing.s2) {
                            ForEach(quotes) { card($0).frame(width: 250) }
                        }
                    }
                }
            }
            Text(quotes.count == 1 ? "Choosing it books it." : "Picking one books it. The others are told kindly.")
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("dispatch.quotes")
    }

    private func card(_ quote: DispatchQuoteDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let business = quote.business {
                DispatchBusinessLine(
                    business: business,
                    rating: quote.rating,
                    reviewCount: quote.reviewCount,
                    licensed: quote.licenseVerified
                )
            }
            Text(quote.totalText ?? quote.quoteCard?.totalText ?? "")
                .scaledFont(22, weight: .bold)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
            if quote.hasDeposit, let deposit = quote.depositText {
                Text("\(deposit) deposit")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            if let when = quote.proposedWindow?.shown ?? quote.quoteCard?.whenText {
                Label {
                    Text(when).scaledFont(13)
                } icon: {
                    Icon(.calendar, size: 13, color: Theme.Color.appTextMuted)
                }
                .foregroundStyle(Theme.Color.appText)
            }
            if let notes = quote.scopeNotes, !notes.isEmpty {
                Text(notes)
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(4)
            }
            Spacer(minLength: 0)
            PrimaryButton(title: "Choose") { onPick(quote) }
                .accessibilityIdentifier("dispatch.quote.choose.\(quote.inviteId)")
        }
        .padding(Spacing.s3)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("dispatch.quote.\(quote.inviteId)")
    }
}

/// Picking one quote: its terms, then how they get in, then Book (and the deposit by card where it asks one).
struct DispatchApproveSheet: View {
    let quote: DispatchQuoteDTO
    let model: DispatchDetailModel
    let onClose: @MainActor () -> Void
    @State private var kind: DispatchAccessKind?
    @State private var note = ""
    @State private var problem: String?
    @State private var noteRefused = false
    @FocusState private var typing: Bool

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        DispatchPanel(identifier: "dispatch.approve.terms") {
                            if let business = quote.business {
                                DispatchBusinessLine(
                                    business: business,
                                    rating: quote.rating,
                                    reviewCount: quote.reviewCount,
                                    licensed: quote.licenseVerified
                                )
                            }
                            if let card = quote.quoteCard {
                                QuoteSummary(card: card, isFull: true)
                            } else {
                                if let total = quote.totalText { QuoteAmountRow(label: "Price", text: total, isTotal: true) }
                                if quote.hasDeposit, let deposit = quote.depositText { QuoteAmountRow(label: "Deposit now", text: deposit) }
                                if let when = quote.proposedWindow?.shown { QuoteAmountRow(label: "When", text: when) }
                            }
                            if let notes = quote.scopeNotes, !notes.isEmpty {
                                Text(notes)
                                    .scaledFont(14)
                                    .foregroundStyle(Theme.Color.appText)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            DispatchNote(
                                text: "You're agreeing to exactly these terms. If they change anything, you'll be asked again.",
                                icon: .shieldCheck
                            )
                        }
                        accessPanel
                        if let problem {
                            DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                                .accessibilityIdentifier("dispatch.approve.problem")
                        }
                        Color.clear.frame(height: 1).id("approve.end")
                    }
                    .padding(Spacing.s4)
                }
                // The note's field opens under the choice: bring it into view and start typing.
                .onChange(of: kind) { _, picked in
                    guard picked != nil else { return }
                    withAnimation { proxy.scrollTo("approve.end", anchor: .bottom) }
                    typing = true
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle("Book this quote")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onClose)
                        .accessibilityIdentifier("dispatch.approve.cancel")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                PrimaryButton(title: bookTitle, isLoading: model.working == "approve" || model.working == "deposit") { await book() }
                    .accessibilityIdentifier("dispatch.approve.book")
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s2)
                    .background(alignment: .top) {
                        Theme.Color.appSurface
                            .overlay(alignment: .top) { Divider() }
                            .ignoresSafeArea(edges: .bottom)
                    }
            }
        }
        .presentationDragIndicator(.visible)
        .presentationSizingPageOnIPad()
        .interactiveDismissDisabled(model.working != nil)
        .accessibilityIdentifier("dispatch.approve")
    }

    private var bookTitle: String {
        if noteRefused { return "Book without the note" }
        if quote.hasDeposit, let deposit = quote.depositText { return "Book and pay \(deposit) deposit" }
        return "Book"
    }

    private var accessPanel: some View {
        DispatchPanel(identifier: "dispatch.approve.access") {
            DispatchHeading(text: "How will they get in?")
            VStack(spacing: 0) {
                ForEach(Array(DispatchAccessKind.allCases.enumerated()), id: \.element.id) { index, choice in
                    if index > 0 { Divider() }
                    Button {
                        kind = kind == choice ? nil : choice
                    } label: {
                        HStack {
                            Text(choice.label)
                                .scaledFont(15)
                                .foregroundStyle(Theme.Color.appText)
                            Spacer(minLength: Spacing.s2)
                            let on = kind == choice
                            Icon(
                                on ? .checkCircle : .circle,
                                size: 20,
                                strokeWidth: 2,
                                color: on ? Theme.Color.primary600 : Theme.Color.appTextMuted
                            )
                            .accessibilityHidden(true)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(kind == choice ? [.isButton, .isSelected] : .isButton)
                    .accessibilityIdentifier("dispatch.approve.access.\(choice.rawValue)")
                }
            }
            if let kind, !noteRefused {
                TextField(kind.hint, text: $note, axis: .vertical)
                    .scaledFont(15)
                    .lineLimit(2...5)
                    .focused($typing)
                    .padding(Spacing.s3)
                    .typesInFieldOnTap($typing)
                    .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .accessibilityIdentifier("dispatch.approve.note")
                DispatchNote(
                    text: "Locked away and shown to \(quote.business?.shownName ?? "them") only from a day before the job "
                        + "until a day after, then wiped.",
                    icon: .keyRound
                )
            }
        }
    }

    private func book() async {
        typing = false
        problem = nil
        let words = noteRefused ? nil : note
        switch await model.approve(quote, accessKind: kind?.rawValue, note: words) {
        case let .done(message):
            model.toast = ToastMessage(text: message, kind: .success)
            onClose()
        case let .stays(message):
            problem = message
        case let .termsChanged(message):
            model.toast = ToastMessage(text: message, kind: .neutral)
            onClose()
        case let .accessUnavailable(message):
            problem = message
            noteRefused = true
        }
    }
}

/// Adding or changing how the business gets in, once booked.
struct DispatchAccessSheet: View {
    let model: DispatchDetailModel
    let business: String?
    let onClose: @MainActor () -> Void
    @State private var kind: DispatchAccessKind = .personPresent
    @State private var note = ""
    @State private var problem: String?
    @FocusState private var typing: Bool

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 540

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    DispatchPanel(identifier: "dispatch.access") {
                        Picker("How will they get in?", selection: $kind) {
                            ForEach(DispatchAccessKind.allCases) { Text($0.label).tag($0) }
                        }
                        .pickerStyle(.inline)
                        .accessibilityIdentifier("dispatch.access.kind")
                        TextField(kind.hint, text: $note, axis: .vertical)
                            .scaledFont(15)
                            .lineLimit(2...5)
                            .focused($typing)
                            .padding(Spacing.s3)
                            .typesInFieldOnTap($typing)
                            .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                            .accessibilityIdentifier("dispatch.access.note")
                        DispatchNote(
                            text: "Shown to \(business ?? "them") only from a day before the job until a day after, then wiped.",
                            icon: .keyRound
                        )
                    }
                    if let problem {
                        DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                    }
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("How to get in")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel", action: onClose)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Save") {
                        Task {
                            problem = await model.setAccess(kind: kind.rawValue, note: note)
                            if problem == nil { onClose() }
                        }
                    }
                    .disabled(model.working != nil)
                    .accessibilityIdentifier("dispatch.access.save")
                }
            }
        }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        .onAppear {
            if let raw = model.dispatch?.access?.kind, let known = DispatchAccessKind(rawValue: raw) { kind = known }
            note = model.dispatch?.access?.instructions ?? ""
        }
    }
}
