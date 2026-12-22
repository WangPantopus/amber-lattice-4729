//
//  BookingPageLivePreview.swift
//  Pantopus
//
//  The booking page being set up or edited, as the people who open it will see it: shown beside the setup wizards'
//  steps and the page's editor on a big screen (`livePreview(_:)` of `WizardShell` and `FormShell`). It is drawn with
//  the public page's own header and service cards (`BookingPagePreviewView`), so it looks as the page will, and it
//  fills in as the answers are given. What visitors don't see on the page (the week, who hosts, who approves) goes
//  under it.
//

import SwiftUI

struct BookingPageLivePreview: View {
    struct Service: Identifiable {
        let id: String
        let name: String
        let minutes: Int
        let locationMode: String?
    }

    let accent: Color
    let accentBg: Color
    /// The name on the page; nil while it has none (a new page gets its name later, in Booking page).
    var name: String?
    var avatarURL: String?
    var tagline: String?
    var intro: String?
    /// The page's address; nil hides it.
    var link: String?
    var services: [Service] = []
    /// The days that can be booked (0 is Sunday) and between which hours; nil hides the week.
    var openDays: [Int: Bool]?
    var hours: String?
    var facts: [LivePreviewFact] = []
    /// What people read once they have booked; nil hides it.
    var afterBooking: String?
    /// What the empty page says until there is something to show on it.
    var placeholder = "What people can book shows here."

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            LivePreviewHeading(text: "Your booking page")
            VStack(spacing: Spacing.s4) {
                if let name {
                    BookingPublicHeader(name: name, avatarURL: avatarURL, tagline: tagline, intro: intro, accent: accent)
                }
                if let link {
                    linkRow(link)
                }
                ForEach(services) { service in
                    BookingPublicServiceCard(name: service.name, minutes: service.minutes, locationMode: service.locationMode)
                }
                if services.isEmpty {
                    Text(placeholder)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .padding(.vertical, Spacing.s4)
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity)
            .background(Theme.Color.appBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .pantopusShadow(.sm)
            if let openDays {
                LivePreviewHeading(text: "Open for booking")
                    .padding(.top, Spacing.s3)
                LivePreviewWeek(openDays: openDays, hours: hours, accent: accent, accentBg: accentBg)
            }
            LivePreviewFacts(facts: facts, accent: accent)
            if let afterBooking {
                LivePreviewHeading(text: "After they book")
                    .padding(.top, Spacing.s3)
                Text(afterBooking)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityIdentifier("scheduling.livePreview.page")
    }

    private func linkRow(_ link: String) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(.link, size: 13, color: accent)
            Text(link)
                .font(.system(size: 12, weight: .semibold, design: .monospaced))
                .foregroundStyle(Theme.Color.appTextStrong)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .background(accentBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }
}

/// Something decided about what is being made that its visitors don't read there ("You approve each booking").
struct LivePreviewFact: Identifiable {
    let icon: PantopusIcon
    let text: String
    var id: String {
        text
    }
}

/// The decisions under a live preview, or nothing without any.
struct LivePreviewFacts: View {
    let facts: [LivePreviewFact]
    let accent: Color

    var body: some View {
        if !facts.isEmpty {
            LivePreviewHeading(text: "How it works")
                .padding(.top, Spacing.s3)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(facts) { fact in
                    HStack(alignment: .top, spacing: Spacing.s2) {
                        Icon(fact.icon, size: 14, color: accent)
                        Text(fact.text)
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.Color.appTextStrong)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// The small title over a live preview.
struct LivePreviewHeading: View {
    let text: String

    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 10.5, weight: .semibold))
            .tracking(0.84)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The week as the page's bookable days: the open ones filled, with the hours under them.
private struct LivePreviewWeek: View {
    let openDays: [Int: Bool]
    let hours: String?
    let accent: Color
    let accentBg: Color

    private static let days: [(Int, String, String)] = [ // swiftlint:disable:this large_tuple
        (1, "Mon", "Monday"), (2, "Tue", "Tuesday"), (3, "Wed", "Wednesday"), (4, "Thu", "Thursday"),
        (5, "Fri", "Friday"), (6, "Sat", "Saturday"), (0, "Sun", "Sunday")
    ]

    private var isOpenAtAll: Bool {
        openDays.values.contains(true)
    }

    var body: some View {
        VStack(spacing: Spacing.s2) {
            HStack(spacing: Spacing.s1) {
                ForEach(Self.days, id: \.0) { day in
                    let isOpen = openDays[day.0] ?? false
                    Text(day.1)
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundStyle(isOpen ? accent : Theme.Color.appTextMuted)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity, minHeight: 34)
                        // On the preview's sunken ground, a closed day is a plain white one.
                        .background(isOpen ? accentBg : Theme.Color.appSurface)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                }
            }
            if isOpenAtAll, let hours {
                Text(hours)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .monospacedDigit()
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spokenWeek)
    }

    private var spokenWeek: String {
        let open = Self.days.filter { openDays[$0.0] ?? false }.map(\.2)
        guard !open.isEmpty else { return "No days open for booking" }
        return "Open " + open.formatted(.list(type: .and)) + (hours.map { ", \($0)" } ?? "")
    }
}
