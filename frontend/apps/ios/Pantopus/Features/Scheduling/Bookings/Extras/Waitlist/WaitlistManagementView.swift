//
//  WaitlistManagementView.swift
//  Pantopus
//
//  Stream I9 — E13 Waitlist (host management). Capacity header over numbered
//  waitlist rows, each with a button to check an opening before notifying the
//  invitee. Loading skeleton / empty / error+retry, offline banner. Owner-
//  polymorphic accent. Routed full screen (fills the E13 stub).
//

import SwiftUI

struct WaitlistManagementView: View {
    @State private var viewModel: WaitlistManagementViewModel

    init(viewModel: WaitlistManagementViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    private var theme: SchedulingIdentityTheme {
        viewModel.owner.theme
    }

    var body: some View {
        content
            .wideColumnsScreen()
            .background(Theme.Color.appBg)
            .navigationTitle("Waitlist")
            .navigationBarTitleDisplayMode(.inline)
            .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
            .task { await viewModel.load() }
            .refreshable { await viewModel.refresh() }
            .sheet(item: $viewModel.notice) { WaitlistNoticeSheet(notice: $0) }
            .accessibilityIdentifier("scheduling.waitlist")
    }

    @ViewBuilder private var content: some View {
        switch viewModel.phase {
        case .loading:
            loadingSkeleton
        case .empty:
            EmptyState(
                icon: .clock,
                headline: "No one's waiting",
                subcopy: "When this event fills up, people who join the waitlist show up here.",
                tint: theme.accentBg,
                accent: theme.accent
            )
        case let .error(message):
            ErrorState(headline: "Couldn't load the waitlist", message: message) {
                await viewModel.refresh()
            }
        case .ready:
            loaded
        }
    }

    private var loaded: some View {
        ScrollView {
            // Where the screen holds two phone-wide columns: the numbered waitlist on the left, the capacity beside
            // it; elsewhere one column in this order.
            WideColumns {
                CapacityHeaderCard(
                    // They wait for the service, not for one date, so no date's seats are counted here.
                    filled: nil,
                    total: viewModel.seatTotal,
                    waiting: viewModel.waitingCount,
                    accent: theme.accent
                )
                .schedulingSection(.trailing, order: 0)

                if viewModel.canReview, viewModel.entries.contains(where: \.canMatch) {
                    WaitlistMatchCard(matches: viewModel.matches, isClass: false, accent: theme.accent, find: viewModel.findMatch)
                        .schedulingSection(.trailing, order: 1)
                }

                ExtrasOverline(text: "Waiting")
                    .padding(.horizontal, 2)
                    .padding(.bottom, Spacing.s2 + 1)
                    .schedulingSection(.leading, order: 2)

                VStack(spacing: Spacing.s2 + 1) {
                    ForEach(viewModel.entries) { person in
                        RosterRow(
                            initials: person.initials,
                            name: person.name,
                            meta: person.meta,
                            accent: theme.accent,
                            accentBackground: theme.accentBg,
                            promote: person.canMatch ? .init(isEnabled: true) {
                                viewModel.reviewOpening(for: person)
                            } : nil
                        )
                    }
                }
                .disabled(!viewModel.canReview || viewModel.matches.finding)
                .schedulingSection(.leading, order: 3, spacing: Spacing.s0)
            }
            .wideColumnsMargins()
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s8)
        }
    }

    private var loadingSkeleton: some View {
        ScrollView {
            // In the list's columns: who's waiting on the left, the capacity on the right.
            WideColumns {
                Shimmer(height: 74, cornerRadius: Radii.xl)
                    .schedulingSection(.trailing, order: 0)
                ForEach(0..<3, id: \.self) { index in
                    Shimmer(height: 84, cornerRadius: Radii.lg + 2)
                        .schedulingSection(.leading, order: 1 + index, spacing: Spacing.s3)
                }
            }
            .wideColumnsMargins()
            .padding(.top, Spacing.s3)
        }
    }
}

/// The same operator action for a service and for one particular class.
struct WaitlistMatchCard: View {
    let matches: WaitlistMatches
    let isClass: Bool
    let accent: Color
    let find: @MainActor () async -> Void
    @Environment(\.scenePhase) private var scene

    private var label: String {
        if matches.exhausted || matches.failure != nil { return "Check again" }
        return matches.checked == 0 ? "Find a match" : "Keep checking"
    }

    private var status: String {
        if matches.finding { return "Checking the waitlist against your calendar…" }
        if let failure = matches.failure { return failure }
        if matches.exhausted { return "No match right now. Nobody was invited." }
        if matches.checked > 0 { return "No match in the first \(matches.checked) requests. There are more to check." }
        return "Check the earliest requests first. Review one full-price invitation before you send it."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(isClass ? "Fill this class" : "Fill my openings").scaledFont(17, weight: .semibold)
            Text(status)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            ExtrasSolidButton(title: label, accent: accent, isEnabled: scene == .active, isBusy: matches.finding) {
                Task { if scene == .active { await find() } }
            }
            .accessibilityIdentifier("scheduling.waitlist.find")
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl))
        .onChange(of: scene) { _, phase in if phase != .active { matches.stop() } }
        .onDisappear { matches.stop() }
    }
}

/// A notice lets this one person check the live schedule and choose for themselves.
struct WaitlistNoticeSheet: View {
    let notice: WaitlistNotice
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scene

    private var readyToSend: Bool {
        notice.current && notice.review != nil && notice.failure == nil && !notice.sent
    }

    private func send() {
        Task { if scene == .active { await notice.send() } }
    }

    var body: some View {
        VStack(spacing: 0) {
            ExtrasSheetGrabber()
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Text(notice.sent ? "Notice sent" : "Check and send")
                        .scaledFont(20, weight: .bold)
                        .closesSheetAtCorner(waits: notice.sending)
                    if notice.current {
                        if let failure = notice.failure {
                            ExtrasInlineError(message: failure).overColumnsReadingWidth()
                        } else {
                            WideColumns {
                                details.schedulingSection(.leading, order: 0)
                                Text(
                                    "The customer decides whether to book. A notice doesn’t hold the time, make a booking or charge anyone."
                                )
                                .scaledFont(15)
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(Spacing.s4)
                                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl))
                                .schedulingSection(.trailing, order: 1)
                            }
                        }
                    }
                }
                .wideColumnsMargins()
                .padding(.vertical, Spacing.s4)
            }
            ExtrasStickyFooter {
                VStack(spacing: Spacing.s2) {
                    if readyToSend {
                        ExtrasSolidButton(title: "Send notice", isEnabled: scene == .active, isBusy: notice.sending, action: send)
                            .accessibilityIdentifier("scheduling.waitlist.send")
                    } else if notice.current, notice.canRecheck {
                        ExtrasSolidButton(title: "Check again", isEnabled: scene == .active) {
                            Task { await notice.check() }
                        }
                    }
                    ExtrasGhostButton(title: notice.sent ? "Done" : "Back", isEnabled: !notice.sending) { dismiss() }
                }
                .dockedAction(margin: 0, underTrailingColumn: true)
            }
        }
        .background(Theme.Color.appBg)
        .foregroundStyle(Theme.Color.appText)
        .presentationSizingPageFittedOnIPad([.large], dragIndicator: .hidden)
        .sendsOnCommandReturn("Send notice", enabled: readyToSend && scene == .active, isSending: notice.sending, perform: send)
        .dismissesOnEscape(enabled: !notice.sending)
        .keepsTypedWords(false, isBusy: notice.sending)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("scheduling.waitlist.review")
        .onChange(of: notice.current, initial: true) { _, current in if !current { dismiss() } }
        .onChange(of: scene) { _, phase in
            if phase == .background { notice.dismissReview() }
        }
        .onDisappear { notice.dismissReview() }
        .task { await notice.check() }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let review = notice.review {
                let slot = review.response.opening
                Text("For \(notice.recipient)").scaledFont(15, weight: .semibold)
                Text(slot.serviceName).scaledFont(20, weight: .bold)
                if let provider = review.response.requestedHostName {
                    Text("Only with \(provider)").scaledFont(16, weight: .semibold)
                }
                Text(review.when).scaledFont(16, weight: .semibold)
                Text("\(slot.timezone) · \(review.duration)")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Divider()
                LabeledContent("Full price") {
                    Text(EventTypeFormat.price(cents: slot.priceCents, currency: slot.currency)).wholePrice()
                }
                .scaledFont(16, weight: .semibold)
            } else {
                Shimmer(height: 96, cornerRadius: Radii.lg)
                    .accessibilityLabel("Checking for an opening")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl))
    }
}
