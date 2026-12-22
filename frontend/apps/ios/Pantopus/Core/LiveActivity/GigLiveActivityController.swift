//
//  GigLiveActivityController.swift
//  Pantopus
//
//  Phase 6b — app-side driver for the active-task Live Activity. The gig
//  detail view-model calls `sync(...)` after every fetch (initial load,
//  post-mutation refreshes, `gig:*` room-event refetches); this controller
//  reconciles ActivityKit state from the gig: start on an active phase,
//  update on phase changes, end on terminal states. While the app is closed
//  the server moves the card (`LiveCardLink`; `taskPhase` in
//  `backend/services/liveCards.js` is this file's `phase(for:)`). The widget
//  UI lives in the PantopusWidgets extension.
//

import ActivityKit
import Foundation

/// Injection seam so `GigDetailViewModel` can drive the Live Activity
/// without touching ActivityKit in unit tests / SwiftUI previews.
@MainActor
public protocol GigLiveActivityControlling: AnyObject {
    /// Reconcile the lock-screen activity with a freshly-fetched gig.
    /// `isParticipant` is owner-or-worker — non-participants never host
    /// an activity (and an existing one is torn down if the flag drops).
    func sync(gig: GigDTO, isParticipant: Bool, workerName: String?)
}

/// Real ActivityKit-backed controller. No-ops when the user disabled
/// Live Activities, and under XCTest / previews so
/// `GigDetailViewModelTests` stay deterministic.
@MainActor
public final class GigLiveActivityController: GigLiveActivityControlling {
    public static let shared = GigLiveActivityController()

    /// How long "on my way" and "running late" may go without another word before the card counts as out of date.
    private static let onTheWay: TimeInterval = 3 * 3600

    private let isSuppressed: Bool

    init(environment: [String: String] = ProcessInfo.processInfo.environment) {
        isSuppressed = environment["XCTestConfigurationFilePath"] != nil
            || environment["XCODE_RUNNING_FOR_PREVIEWS"] == "1"
    }

    /// The app is open again: cards an earlier run put up are followed again, and catch up.
    func resume() {
        guard !isSuppressed else { return }
        for card in Activity<GigActivityAttributes>.activities where card.activityState == .active || card.activityState == .stale {
            LiveCardLink.shared.follow(card, as: .task, about: card.attributes.gigId)
        }
    }

    /// Sign-out: nothing of the last account's stays on the Lock Screen.
    func removeAll() {
        guard !isSuppressed else { return }
        for card in Activity<GigActivityAttributes>.activities {
            end(card, finalState: nil)
        }
    }

    public func sync(gig: GigDTO, isParticipant: Bool, workerName: String?) {
        guard !isSuppressed, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        // One that had its last word takes no more: the task's next turn gets a card of its own.
        let existing = Activity<GigActivityAttributes>.activities
            .first { $0.attributes.gigId == gig.id && ($0.activityState == .active || $0.activityState == .stale) }
        guard isParticipant, let phase = Self.phase(for: gig) else {
            // Open / cancelled / expired — or the viewer stopped being a
            // participant — tear down whatever is showing.
            if let existing { end(existing, finalState: nil) }
            return
        }
        let state = GigActivityAttributes.ContentState(
            phase: phase,
            etaMinutes: phase == .runningLate ? gig.workerAckEtaMinutes : nil,
            workerName: workerName
        )
        if phase == .confirmed {
            // Terminal success: land the final frame, let the system
            // dismiss it on its own schedule.
            if let existing { end(existing, finalState: state) }
            return
        }
        let moving = phase == .onMyWay || phase == .runningLate
        let content = ActivityContent(state: state, staleDate: moving ? Date().addingTimeInterval(Self.onTheWay) : nil)
        if let existing {
            guard existing.content.state != state else { return }
            Task { await existing.update(content) }
        } else {
            let attributes = GigActivityAttributes(
                gigId: gig.id,
                title: gig.title,
                categoryKey: gig.category ?? ""
            )
            guard let card = LiveCardLink.put(up: attributes, content) else { return }
            LiveCardLink.shared.follow(card, as: .task, about: gig.id)
        }
    }

    private func end(
        _ activity: Activity<GigActivityAttributes>,
        finalState: GigActivityAttributes.ContentState?
    ) {
        Task {
            if let finalState {
                await activity.end(
                    ActivityContent(state: finalState, staleDate: nil),
                    dismissalPolicy: .default
                )
            } else {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    /// Map the gig's lifecycle fields to a Live Activity phase. `nil`
    /// outside the assigned → confirmed window (open / cancelled /
    /// expired). Mirrors `GigDetailViewModel.activePhase(for:)` plus the
    /// pre-start worker-ack split.
    static func phase(for gig: GigDTO) -> GigActivityPhase? {
        switch (gig.status ?? "").lowercased() {
        case "assigned":
            switch gig.workerAckStatus {
            case "starting_now": .onMyWay
            case "running_late": .runningLate
            default: .assigned
            }
        case "in_progress":
            .inProgress
        case "completed":
            (gig.ownerConfirmedAt ?? "").isEmpty ? .markedDone : .confirmed
        default:
            nil
        }
    }
}
