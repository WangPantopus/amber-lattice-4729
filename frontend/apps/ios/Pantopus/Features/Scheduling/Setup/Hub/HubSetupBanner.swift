//
//  HubSetupBanner.swift
//  Pantopus
//
//  The hub's first run: the amber card that starts setup. Beside the hero on a big screen (the big screens build,
//  2026-12-20) it lists the setup's steps, in the wizard's own words; in one column it says them in a line, as on a phone.
//

import SwiftUI

struct HubSetupBanner: View {
    let owner: SchedulingOwner
    let ctaTitle: String
    let onSetUp: () -> Void

    @Environment(\.wideColumnsSplit) private var isBesideHero

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            HStack(alignment: isBesideHero ? .center : .top, spacing: Spacing.s3) {
                setupIconTile(.wandSparkles, bg: Theme.Color.warmAmberBg, fg: Theme.Color.warmAmber, size: 38, glyph: 19)
                VStack(alignment: .leading, spacing: 2) {
                    Text(isBesideHero && steps.count == 4 ? "Four quick steps" : "Three quick steps")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    if !isBesideHero {
                        Text(stepsLine)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextStrong)
                            .lineSpacing(2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: Spacing.s0)
            }
            if isBesideHero {
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                        row(number: index + 1, step: step)
                    }
                }
                .padding(.top, Spacing.s4)
            }
            SetupPrimaryCTA(title: ctaTitle, icon: .arrowRight, owner: owner, height: 46, action: onSetUp)
                .padding(.top, isBesideHero ? 18 : 14)
        }
        .padding(Spacing.s4)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.warningLight, lineWidth: 1))
        // Level with the top of the hero's picture.
        .padding(.top, isBesideHero ? 34 : 0)
    }

    private func row(number: Int, step: Step) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Text("\(number)")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Theme.Color.warmAmber)
                .frame(width: 24, height: 24)
                .background(Theme.Color.appSurface)
                .clipShape(Circle())
                .overlay(Circle().stroke(Theme.Color.warningLight, lineWidth: 1))
                .frame(width: 38)
            VStack(alignment: .leading, spacing: 2) {
                Text(step.title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(step.detail)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .lineSpacing(2)
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .accessibilityElement(children: .combine)
    }

    private struct Step {
        let title: String
        let detail: String
    }

    /// The setup's own steps (`FirstRunWizardScreen`, `SchedulingOnboardingScreen`).
    private var steps: [Step] {
        switch owner {
        case .personal: Self.personalSteps
        case .home: Self.homeSteps
        case .business: Self.businessSteps
        }
    }

    private static let personalSteps = [
        Step(title: "Claim your booking link", detail: "This is the link you'll share. People book you at it."),
        Step(title: "Pick a meeting type", detail: "How you meet and how long it runs. You can add more later."),
        Step(title: "Set your weekly hours", detail: "People can only book inside these windows.")
    ]

    private static let homeSteps = [
        Step(title: "Choose who's scheduled", detail: "Pick the household members people can book."),
        Step(title: "Choose how times combine", detail: "Everyone has to be free, or whoever's free gets the booking."),
        Step(title: "Share your link", detail: "Send it to anyone who wants to book a time.")
    ]

    private static let businessSteps = [
        Step(title: "Claim your business link", detail: "This is where clients book you."),
        Step(title: "Add your first service", detail: "Clients pick a service when they book. Start with one."),
        Step(title: "Seat your team", detail: "Seated teammates can take bookings."),
        Step(title: "Auto-confirm or approve", detail: "Decide what happens when a client picks a time.")
    ]

    private var stepsLine: String {
        switch owner {
        case .personal: "Set your hours, add a meeting type, then share your link."
        case .home: "Pick members, choose how times combine, then share your link."
        case .business: "Claim your link, add a service, then share it with clients."
        }
    }
}

struct HubDraftPage: View {
    let canEdit: Bool
    let onReview: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Booking page is a draft")
                .font(.headline).foregroundStyle(Theme.Color.appText)
            Text("Customers can’t book through this link yet. Existing bookings stay on your calendar.")
                .font(.subheadline).foregroundStyle(Theme.Color.appTextSecondary)
            if canEdit {
                HubManageRows(items: [
                    HubManageItem(id: "page", icon: .link, label: "Review booking page") {
                        onReview()
                    }
                ])
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
