//
//  NotificationSettingsView.swift
//  Pantopus
//
//  A14.5 — Notification & briefing preferences. Thin wrapper around
//  `GroupedListView`; `NotificationSettingsViewModel` owns the four
//  cards, the `GET/PUT /api/hub/preferences` round-trip, and the
//  debounced optimistic save. Named `NotificationSettings…` (not
//  `Notifications…`) to avoid colliding with the notification-feed
//  `NotificationsView`.
//

import SwiftUI

public struct NotificationSettingsView: View {
    @State private var viewModel: NotificationSettingsViewModel
    @Environment(\.scenePhase) private var scenePhase
    private let onBack: @MainActor () -> Void

    public init(onBack: @escaping @MainActor () -> Void) {
        _viewModel = State(initialValue: NotificationSettingsViewModel())
        self.onBack = onBack
    }

    /// Test / preview seam — inject a view-model driven by a stubbed
    /// `APIClient`.
    init(
        viewModel: NotificationSettingsViewModel,
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onBack = onBack
    }

    public var body: some View {
        GroupedListView(dataSource: viewModel, onBack: onBack)
            .accessibilityIdentifier("notificationSettings")
            .sheet(isPresented: $viewModel.showsTeams) {
                // A card sized to the teams on an iPad, the whole height on a phone as before.
                PlanTeamsSheet().presentationDetentsFittingContentOnIPad([.large])
            }
            .overlay(alignment: .bottom) {
                if let toast = viewModel.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s10)
                        .accessibilityIdentifier("notificationSettingsToast")
                        .transition(.opacity)
                        .dismissToast(after: toast, minimum: 2) {
                            viewModel.toast = nil
                        }
                }
            }
            .pantopusAnimation(.componentState, value: viewModel.toast?.text)
            // Your preferences changed on another device (`profile:me`).
            .refreshesOnStoreChange(affects: { $0.names(topic: ScreenTopic.profileMe) }, perform: {
                await viewModel.refreshFromSignal()
            })
            // The notifications-off banner sends people to iOS Settings; drop
            // it as soon as they come back with notifications allowed.
            .onChange(of: scenePhase) { _, phase in
                guard phase == .active else { return }
                Task { await viewModel.refreshSystemPermission() }
            }
    }
}

#Preview("Notification preferences") {
    NotificationSettingsView {}
}
