//
//  LocalRequestView.swift
//  Pantopus
//
//  One local request: a public task that fits what the business chose. What is asked for, about how far, when and the
//  price; a quote or a pass. Opened from the business's Quotes, beside the list on a big screen. Once it is answered or
//  gone the page closes, and the list says what happened. Mirrors Android `LocalRequestScreen`.
//

import SwiftUI

/// The local requests' own pages.
public enum LocalRequestsRoute: Hashable, Sendable {
    case settings(businessId: String)
    case request(businessId: String, LocalRequestDTO)
}

struct LocalRequestView: View {
    let businessId: String
    let lead: LocalRequestDTO
    let onBack: @MainActor () -> Void
    /// The public task, as anybody sees it.
    let onOpenTask: @MainActor () -> Void
    @State private var quoting: QuoteSendViewModel?
    @State private var isPassing = false

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Local request", onBack: onBack, action: nil)
            page
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .navigationBarHiddenUnlessBesideList()
        .accessibilityIdentifier("localRequest")
        .sheet(item: $quoting) { form in
            QuoteSendSheet(
                viewModel: form,
                onSent: { _ in leave(saying: "Quote sent.") },
                onDismiss: { quoting = nil },
                onOpenPayouts: {
                    quoting = nil
                    DeepLinkRouter.shared.handle(path: "/app/businesses/\(businessId)/dashboard?tab=payments")
                }
            )
            // It closed meanwhile, or was answered by somebody else here.
            .onChange(of: form.localRequest?.over) { _, over in
                if let over { leave(saying: over) }
            }
        }
        .sheet(isPresented: $isPassing) {
            LocalRequestPassSheet(businessId: businessId, lead: lead) { isPassing = false } onPassed: { leave(saying: nil) }
        }
    }

    private func leave(saying words: String?) {
        quoting = nil
        isPassing = false
        LocalRequestsChanged.post(said: words)
        onBack()
    }

    private var page: some View {
        ScrollView {
            WideColumns {
                LocalRequestPanel(lead: lead)
                    .placeColumn(.leading, order: 0)
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if !lead.description.isEmpty {
                        DispatchPanel(identifier: "localRequest.words") {
                            Text(lead.description)
                                .scaledFont(15)
                                .foregroundStyle(Theme.Color.appText)
                                .textSelection(.enabled)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        Text("Other businesses may have this request, too.")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                        Button(action: onOpenTask) {
                            Text("See the task")
                                .scaledFont(14.5, weight: .semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                                .pointerHighlightsWords()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("localRequest.task")
                    }
                }
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
            }
            .padding(.vertical, Spacing.s4)
            .wideColumnsMargins()
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            LocalRequestBar {
                PrimaryButton(title: "Send a quote") { quoting = .answering(lead, businessId: businessId) }
                    .accessibilityIdentifier("localRequest.quote")
                GhostButton(title: "Pass") { isPassing = true }
                    .accessibilityIdentifier("localRequest.pass")
            }
        }
        .wideColumnsScreen()
    }
}

/// What is asked for, as its page and the quote's form show it.
struct LocalRequestPanel: View {
    let lead: LocalRequestDTO

    var body: some View {
        DispatchPanel(identifier: "localRequest.facts") {
            Text(lead.kindLabel)
                .scaledFont(12.5, weight: .semibold)
                .foregroundStyle(Theme.Color.business)
                .padding(.horizontal, 10)
                .padding(.vertical, Spacing.s1)
                .background(Theme.Color.businessBg, in: Capsule())
            VStack(alignment: .leading, spacing: 2) {
                Text(lead.title)
                    .scaledFont(20, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                if let distance = lead.distanceText {
                    Text(distance)
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            Divider()
            if let when = lead.whenText { QuoteAmountRow(label: "When", text: when) }
            QuoteAmountRow(label: "Price", text: lead.priceText)
        }
    }
}

// MARK: - Passing

/// "Pass on this one?": nobody is told, and the reason can be left out.
struct LocalRequestPassSheet: View {
    enum Reason: String, CaseIterable, Identifiable {
        case tooFar = "too_far"
        case tooBusy = "too_busy"
        case notOurWork = "not_our_work"
        case price

        var id: String {
            rawValue
        }

        var label: String {
            switch self {
            case .tooFar: "Too far"
            case .tooBusy: "Too busy"
            case .notOurWork: "Not our kind of work"
            case .price: "The price is too low"
            }
        }
    }

    let businessId: String
    let lead: LocalRequestDTO
    let onClose: @MainActor () -> Void
    let onPassed: @MainActor () -> Void
    @State private var reason: Reason?
    @State private var isSending = false
    @State private var problem: String?

    var body: some View {
        LocalRequestSheet(
            title: "Pass on this one?",
            line: "They aren\u{2019}t told, and we won\u{2019}t show you this task again.",
            identifier: "localRequest.passSheet",
            close: "Keep it",
            onClose: onClose
        ) {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                Text("Why? You can skip this.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                ForEach(Reason.allCases) { one in
                    DealRadioRow(title: one.label, isOn: reason == one, identifier: "localRequest.reason.\(one.rawValue)") {
                        reason = reason == one ? nil : one
                    }
                }
            }
            .disabled(isSending)
            if let problem {
                DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
                    .accessibilityIdentifier("localRequest.pass.problem")
            }
            VStack(spacing: Spacing.s2) {
                PrimaryButton(title: "Pass", isLoading: isSending) { await pass() }
                    .accessibilityIdentifier("localRequest.pass.confirm")
                GhostButton(title: "Keep it", isEnabled: !isSending) { onClose() }
                    .accessibilityIdentifier("localRequest.pass.keep")
            }
        }
        .interactiveDismissDisabled(isSending)
    }

    private func pass() async {
        guard !isSending else { return }
        isSending = true
        problem = nil
        defer { isSending = false }
        do {
            let _: EmptyResponse = try await APIClient.shared.request(
                LocalRequestEndpoints.pass(businessId: businessId, taskId: lead.id, body: PassLocalRequest(reason: reason?.rawValue))
            )
            onPassed()
        } catch {
            problem = MoneyErrorBody.message(for: error, fallback: "We couldn\u{2019}t save that. Please try again.")
        }
    }
}
