//
//  QuoteButtons.swift
//  Pantopus
//
//  The buttons of a quote, on its card in the chat and on the full quote
//  (business Wave C): one main button at most, then the quiet ones. Each shows
//  only when the server allows it (`actions`). Accepting without a deposit,
//  declining, withdrawing, cancelling a job and "Mark as done" ask first; with
//  a deposit, the payment sheet is what asks. A job that wasn't called off
//  because its refund didn't go through says so under them.
//

import SwiftUI
import UIKit

struct QuoteButtons: View {
    let card: BusinessQuoteCardDTO
    let isBusy: Bool
    /// Calling the job off stopped at its refund: the server's sentence, under the buttons.
    var problem: QuoteRefundProblem?
    /// Before accepting: whether what the price leaves out has been read. False: nothing is asked and nothing accepted.
    let termsAreRead: @MainActor () async -> Bool
    let onAction: @MainActor (BusinessQuoteAction) -> Void

    @State private var isReading = false
    @State private var asking: Question?
    @State private var isDeclining = false
    @State private var reason = ""

    /// What is asked before it is done.
    private enum Question: Hashable {
        case accept
        case withdraw
        case done
        case cancelJob
    }

    private enum Main: Hashable {
        case accept
        case bill
        case done
    }

    var body: some View {
        VStack(spacing: Spacing.s1) {
            if let main { mainButton(main) }
            if !quiet.isEmpty { quietButtons }
            if let problem { refundNote(problem) }
        }
        .confirmationDialog(
            asking.map(title) ?? "",
            isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
            titleVisibility: .visible,
            presenting: asking
        ) { question in
            switch question {
            case .accept:
                Button("Accept") { onAction(.accept) }
                    .accessibilityIdentifier("chatQuoteCard.confirm.yes")
                Button("Not yet", role: .cancel) {}
            case .withdraw:
                Button(withdrawLabel, role: .destructive) { onAction(.withdraw) }
                    .accessibilityIdentifier("chatQuoteCard.confirm.yes")
                Button("Keep it", role: .cancel) {}
            case .done:
                Button("Mark as done") { onAction(.done) }
                    .accessibilityIdentifier("chatQuoteCard.confirm.yes")
                Button("Not yet", role: .cancel) {}
            case .cancelJob:
                Button(cancelJobLabel, role: .destructive) { onAction(.cancelJob) }
                    .accessibilityIdentifier("chatQuoteCard.confirm.yes")
                Button("Keep it", role: .cancel) {}
            }
        } message: { question in
            // What calling the job off gives back, in the server's words.
            if let text = message(question) { Text(text) }
        }
        .alert("Decline this quote?", isPresented: $isDeclining) {
            TextField("Tell them why (optional)", text: $reason)
                .accessibilityIdentifier("chatQuoteCard.decline.reason")
            Button("Decline", role: .destructive) { onAction(.decline(reason: String(reason.prefix(300)))) }
            Button("Keep it", role: .cancel) {}
        }
    }

    /// Going through, or reading the quote before it is accepted.
    private var isWorking: Bool {
        isBusy || isReading
    }

    /// Whether there is anything to draw.
    static func hasAny(_ card: BusinessQuoteCardDTO, problem: QuoteRefundProblem? = nil) -> Bool {
        let can = card.actions
        return can.accept || can.decline || can.revise || can.withdraw || can.bill || can.done || can.addToCalendar
            || can.bookVisit || can.cancelJob || card.replacedByMessageId != nil || problem != nil
    }

    // MARK: - The main button

    private var main: Main? {
        if card.actions.accept { return .accept }
        if card.actions.bill { return .bill }
        if card.actions.done { return .done }
        return nil
    }

    private func mainButton(_ main: Main) -> some View {
        Button { tap(main) } label: {
            ZStack {
                Text(label(main))
                    .scaledFont(14, weight: .semibold)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .opacity(isWorking ? 0 : 1)
                if isWorking { ProgressView().tint(Theme.Color.appTextInverse) }
            }
            .foregroundStyle(Theme.Color.appTextInverse)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Theme.Color.primarySolid, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(isWorking)
        .accessibilityLabel(isWorking ? "\(label(main)), working" : label(main))
        .accessibilityIdentifier("chatQuoteCard.\(tag(main))")
    }

    private func label(_ main: Main) -> String {
        switch main {
        case .accept: card.acceptText ?? "Accept"
        case .bill: "Send the final bill"
        case .done: "Mark as done"
        }
    }

    private func tag(_ main: Main) -> String {
        switch main {
        case .accept: "accept"
        case .bill: "bill"
        case .done: "done"
        }
    }

    private func tap(_ main: Main) {
        switch main {
        case .accept:
            guard !isWorking else { return }
            isReading = true
            Task {
                let isRead = await termsAreRead()
                isReading = false
                guard isRead else { return }
                // The payment sheet says the amount and asks; without one, ask here.
                if card.actions.payDeposit { onAction(.accept) } else { asking = .accept }
            }
        case .bill: onAction(.bill)
        case .done: asking = .done
        }
    }

    // MARK: - The quiet ones

    private struct Quiet: Identifiable {
        let id: String
        let label: String
        let act: @MainActor () -> Void
    }

    private var quiet: [Quiet] {
        var buttons: [Quiet] = []
        if card.actions.bookVisit {
            buttons.append(Quiet(id: "bookVisit", label: "Book a visit") { onAction(.bookVisit) })
        }
        if card.actions.cancelJob {
            buttons.append(Quiet(id: "cancelJob", label: cancelJobLabel) { asking = .cancelJob })
        }
        if card.actions.addToCalendar {
            buttons.append(Quiet(id: "calendar", label: "Add to calendar") { onAction(.calendar) })
        }
        if card.replacedByMessageId != nil {
            buttons.append(Quiet(id: "seeNew", label: "See the new quote") { onAction(.seeNewQuote) })
        }
        if card.actions.revise {
            buttons.append(Quiet(id: "revise", label: "Change quote") { onAction(.revise) })
        }
        if card.actions.withdraw {
            buttons.append(Quiet(id: "withdraw", label: withdrawLabel) { asking = .withdraw })
        }
        if card.actions.decline {
            buttons.append(Quiet(id: "decline", label: "Decline") {
                reason = ""
                isDeclining = true
            })
        }
        return buttons
    }

    /// Side by side while they fit, else one under another (large text).
    private var quietButtons: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: Spacing.s2) { ForEach(quiet) { quietButton($0) } }
            VStack(spacing: Spacing.s0) { ForEach(quiet) { quietButton($0) } }
        }
    }

    private func quietButton(_ button: Quiet) -> some View {
        Button { button.act() } label: {
            HStack(spacing: Spacing.s2) {
                // With no main button to spin, the quiet one says it is working.
                if isWorking, main == nil, button.id == quiet.first?.id { ProgressView().controlSize(.small) }
                Text(button.label)
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(isWorking ? Theme.Color.appTextMuted : Theme.Color.appTextSecondary)
                    .fixedSize()
            }
            // The invoice card's height for a quiet button; its tap area is 44.
            .frame(maxWidth: .infinity, minHeight: 36)
            .hitArea(vertical: 4)
            .pointerHighlight(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(isWorking)
        .accessibilityIdentifier("chatQuoteCard.\(button.id)")
    }

    private var withdrawLabel: String {
        card.withdrawText ?? "Withdraw"
    }

    /// The customer's: "Cancel job & get refund" while a deposit is held.
    private var cancelJobLabel: String {
        card.cancelJobText ?? "Cancel job"
    }

    // MARK: - A refund that didn't go through

    private func refundNote(_ problem: QuoteRefundProblem) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            QuoteRefundNote(problem: problem)
            if let retry = problem.retry {
                quietButton(Quiet(id: "retry", label: "Try again") { onAction(retry) })
            }
        }
        .padding(.top, Spacing.s1)
    }

    // MARK: - What is asked

    private func title(_ question: Question) -> String {
        switch question {
        case .accept: "Accept this quote for \(card.totalText)?"
        // An accepted job is called off ("Cancel the job"); a quote still out is taken back.
        case .withdraw: card.state == "sent" ? "Withdraw this quote?" : "\(withdrawLabel)?"
        case .done: "Mark this job as done?"
        case .cancelJob: "\(cancelJobLabel)?"
        }
    }

    /// Under the question: what calling the job off gives back ("Priya gets $96.00 back."), when the server says.
    private func message(_ question: Question) -> String? {
        switch question {
        case .withdraw: card.state == "accepted" ? card.cancelText : nil
        case .cancelJob: card.cancelText
        case .accept, .done: nil
        }
    }
}

/// The server's sentence about a refund that didn't go through. Its "Contact Pantopus support" opens the email the
/// server gives (`support_url`); with no mail app, the address is shown to copy.
struct QuoteRefundNote: View {
    let problem: QuoteRefundProblem

    @State private var showsEmailFallback = false

    var body: some View {
        Text(linked)
            .scaledFont(12.5)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .environment(\.openURL, OpenURLAction { url in
                guard url.scheme?.lowercased() == "mailto" else { return .systemAction }
                Task { if await !UIApplication.shared.open(url) { showsEmailFallback = true } }
                return .handled
            })
            .emailFallbackAlert(address: "support@pantopus.com", isPresented: $showsEmailFallback)
            .accessibilityIdentifier("chatQuoteCard.refundNote")
    }

    /// The sentence as it came, its "Contact Pantopus support" (or "… Pantopus support") a link.
    private var linked: AttributedString {
        var words = AttributedString(problem.message)
        guard let url = problem.supportUrl,
              let range = words.range(of: "Contact Pantopus support", options: .caseInsensitive)
              ?? words.range(of: "Pantopus support", options: .caseInsensitive)
        else { return words }
        words[range].link = url
        words[range].foregroundColor = Theme.Color.business
        words[range].inlinePresentationIntent = .stronglyEmphasized
        return words
    }
}
