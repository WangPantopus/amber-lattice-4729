//
//  CancelRefundSheet+QuoteVisit.swift
//  Pantopus
//
//  Cancel on a quote's visit (business Wave C follow-up, decision 1): never the
//  visit alone. The server's two choices, unschedule it (the job stays on) or
//  cancel the job (its deposit back in full), each in its words; a choice that
//  is off says why. A refusal is said in its own words, with Try again while a
//  refund hasn't gone through and "Contact Pantopus support" as a link.
//

import SwiftUI

extension CancelRefundViewModel {
    /// Cancel offers these here instead of the form.
    var quoteChoices: [QuoteVisitChoiceDTO] {
        alreadyCancelled ? [] : quoteVisit?.cancelChoices ?? []
    }

    /// Sends one of the two choices (`intent`), or the same one again after a refund that hadn't gone through.
    func chooseQuoteVisit(_ choice: QuoteVisitChoiceDTO) async {
        guard quoteBusyKey == nil, choice.available else { return }
        quoteBusyKey = choice.key
        quoteRefusal = nil
        quoteSupportUrl = nil
        quoteRetryKey = nil
        defer { quoteBusyKey = nil }
        let endpoint = SchedulingEndpoints.cancelBooking(
            owner: owner,
            id: booking.id,
            BookingReasonRequest(reason: nil, intent: choice.key)
        )
        do {
            let answer: QuoteVisitCancelResponse = try await APIClient.shared.request(endpoint)
            quoteDone = choice.key == "unschedule"
                ? ("Visit unscheduled", Self.sentence(answer.quoteCard?.visitText ?? choice.detail, toldText))
                : ("Job cancelled", Self.sentence(choice.detail, toldText))
        } catch {
            refuse(error, choice: choice)
        }
    }

    /// A plain cancel on a quote's visit is answered with its choices (409 `QUOTE_VISIT_CHOICE`): they show, after the
    /// server's sentence. False for any other refusal.
    func takeQuoteChoices(_ refusal: SchedulingRefusal) -> Bool {
        guard let body = refusal.body,
              let answer = try? JSONDecoder().decode(QuoteVisitRefusalBody.self, from: Data(body.utf8)),
              answer.error == "QUOTE_VISIT_CHOICE", let choices = answer.cancelChoices, !choices.isEmpty else { return false }
        quoteVisit = QuoteVisitDTO(quoteId: quoteVisit?.quoteId ?? "", roomId: quoteVisit?.roomId, cancelChoices: choices)
        quoteChoiceMessage = answer.message
        return true
    }

    private func refuse(_ error: any Error, choice: QuoteVisitChoiceDTO) {
        let body: String? = switch error as? APIError {
        case let .clientError(_, message): message
        case let .server(_, text): text
        default: nil
        }
        let refusal = body.flatMap { try? JSONDecoder().decode(QuoteVisitRefusalBody.self, from: Data($0.utf8)) }
        quoteRefusal = refusal?.message ?? (error as? APIError)?.errorDescription ?? "Couldn't cancel — try again."
        quoteSupportUrl = refusal?.supportUrl.flatMap(URL.init(string:))
        if refusal?.error == "refund_pending" { quoteRetryKey = choice.key }
    }

    private static func sentence(_ first: String?, _ second: String) -> String {
        [first, second].compactMap { $0 }.joined(separator: " ")
    }
}

/// Cancel on a quote's visit: the two choices, then what came of one.
struct QuoteVisitCancelView: View {
    @Bindable var viewModel: CancelRefundViewModel
    let onCompleted: () async -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    /// The room the choices have.
    @State private var width: CGFloat = 0

    var body: some View {
        if let done = viewModel.quoteDone {
            quoteDoneView(title: done.title, body: done.body)
        } else {
            quoteVisitView
        }
    }

    private var quoteVisitView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text("Cancel this booking?")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(viewModel.subtitle)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .closesSheetAtCorner(waits: viewModel.submitting || viewModel.quoteBusyKey != nil)
                if let message = viewModel.quoteChoiceMessage {
                    Text(message)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("scheduling.cancel.quoteVisit.message")
                }
                choices
                if let refusal = viewModel.quoteRefusal { quoteRefusalView(refusal) }
            }
            .padding(Spacing.s4)
        }
        .accessibilityIdentifier("scheduling.cancel.quoteVisit")
    }

    /// One under the other; side by side, equally tall, where a big screen's card has room for both.
    private var choices: some View {
        let across = WideLayout.isBigScreen && width >= 480 && !dynamicTypeSize.isAccessibilitySize
        let layout = across
            ? AnyLayout(HStackLayout(alignment: .top, spacing: Spacing.s3))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s4))
        return layout {
            ForEach(viewModel.quoteChoices) { quoteChoice($0, fillsHeight: across) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    private func quoteChoice(_ choice: QuoteVisitChoiceDTO, fillsHeight: Bool) -> some View {
        let isBusy = viewModel.quoteBusyKey == choice.key
        return Button { Task { await viewModel.chooseQuoteVisit(choice) } } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(choice.label)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(choice.key == "cancel_job" ? Theme.Color.error : Theme.Color.appText)
                    if let words = choice.available ? choice.detail : choice.whyNot {
                        Text(words)
                            .font(.system(size: 12.5))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: Spacing.s0)
                if isBusy { ProgressView() }
            }
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, maxHeight: fillsHeight ? .infinity : nil, alignment: .topLeading)
            .contentShape(Rectangle())
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
            .opacity(choice.available ? 1 : 0.5)
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .disabled(!choice.available || viewModel.quoteBusyKey != nil)
        .accessibilityIdentifier("scheduling.cancel.quoteVisit.\(choice.key)")
    }

    private func quoteRefusalView(_ refusal: String) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(RefundSupport.linking(refusal, url: viewModel.quoteSupportUrl))
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.Color.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("scheduling.cancel.quoteVisit.refusal")
            if let key = viewModel.quoteRetryKey, let choice = viewModel.quoteChoices.first(where: { $0.key == key }) {
                GhostButton(title: "Try again", isEnabled: viewModel.quoteBusyKey == nil) {
                    await viewModel.chooseQuoteVisit(choice)
                }
                .accessibilityIdentifier("scheduling.cancel.quoteVisit.retry")
            }
        }
    }

    /// What came of the choice, and Done.
    private func quoteDoneView(title: String, body: String) -> some View {
        VStack(spacing: Spacing.s4) {
            ZStack {
                Circle().fill(Theme.Color.appSurfaceSunken).frame(width: 64, height: 64)
                Icon(.circleSlash, size: 28, color: Theme.Color.appTextSecondary)
            }
            VStack(spacing: Spacing.s2) {
                Text(title)
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                Text(body)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .accessibilityIdentifier("scheduling.cancel.quoteVisit.done")
            }
            GhostButton(title: "Done") { await onCompleted() }
                .padding(.top, Spacing.s2)
        }
        .padding(Spacing.s6)
        .frame(maxWidth: .infinity)
        .closesOnEscape("Done") { Task { await onCompleted() } }
    }
}
