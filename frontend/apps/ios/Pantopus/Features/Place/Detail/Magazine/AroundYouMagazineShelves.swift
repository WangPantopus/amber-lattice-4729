//
//  AroundYouMagazineShelves.swift
//  Pantopus
//
//  The magazine's furniture around its stories (approved design,
//  2026-12-02): the edition line with the Topics button, the alert strip for
//  something happening now, "Coming up around <Town>" with Add to Calendar,
//  the edition's sources at the foot, and what a chip with nothing in it says.
//

import SwiftUI

/// "Vancouver, WA Edition · Tue, Dec 2" and the Topics button ("⚙", or "2 muted").
struct MagazineEditionBar: View {
    let edition: String
    let date: String?
    let mutedCount: Int
    let onTopics: @MainActor () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(edition)
                    .scaledFont(15, weight: .bold, design: .serif, relativeTo: .subheadline)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
                if let date, !date.isEmpty {
                    Text(date)
                        .scaledFont(11, weight: .medium, relativeTo: .caption2)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: Spacing.s2)
            Button(action: onTopics) {
                HStack(spacing: Spacing.s1 + 2) {
                    Text("Topics")
                        .scaledFont(12, weight: .semibold, relativeTo: .caption)
                        .foregroundStyle(Theme.Color.appTextStrong)
                    if mutedCount > 0 {
                        Text("\(mutedCount) muted")
                            .scaledFont(10, weight: .bold, relativeTo: .caption2)
                            .foregroundStyle(Theme.Color.appTextInverse)
                            .padding(.horizontal, Spacing.s1 + 2)
                            .padding(.vertical, 1)
                            .background(Theme.Color.primarySolid, in: Capsule())
                    } else {
                        Icon(.slidersHorizontal, size: 13, color: Theme.Color.appTextMuted)
                    }
                }
                .padding(.horizontal, Spacing.s2 + 2)
                .padding(.vertical, Spacing.s1 + 2)
                .frame(minHeight: 44)
                .background(Theme.Color.appSurfaceRaised, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(mutedCount > 0 ? "Topics, \(mutedCount) muted" : "Topics")
            .accessibilityHint("Choose which local topics show in Around you and your briefings.")
            .accessibilityIdentifier("aroundYouTopicsButton")
        }
        .padding(.horizontal, Spacing.s4)
    }
}

/// Something happening now (roadwork tonight, a wildfire, a recall): its brief, or the official page.
struct MagazineAlertStrip: View {
    let alert: AroundYouAlertDTO
    let onOpen: @MainActor () -> Void

    var body: some View {
        let ink = StoryHeroInk.app
        let tone = ink.tone(alert.tone)
        let tint: Color = switch alert.tone {
        case "red": Theme.Color.errorBg
        case "primary": Theme.Color.primary50
        default: Theme.Color.warningBg
        }
        Button(action: onOpen) {
            HStack(spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: 2) {
                    if !alert.eyebrow.isEmpty {
                        Text(alert.eyebrow.uppercased())
                            .scaledFont(11, weight: .bold, relativeTo: .caption2)
                            .kerning(0.5)
                            .foregroundStyle(tone)
                            .lineLimit(1)
                    }
                    Text(alert.title)
                        .scaledFont(12, weight: .semibold, relativeTo: .caption)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if alert.storyId != nil || alert.url != nil {
                    Text(alert.storyId != nil ? "Brief →" : "Details ↗")
                        .scaledFont(12, weight: .bold, relativeTo: .caption)
                        .foregroundStyle(tone)
                }
            }
            .padding(.horizontal, Spacing.s3 + 2)
            .padding(.vertical, Spacing.s2 + 2)
            .background(tint, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(tone.opacity(0.35), lineWidth: 1)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(alert.storyId == nil && alert.url == nil)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(alert.eyebrow). \(alert.title)")
        .accessibilityHint(alert.storyId != nil ? "Opens the brief." : "Opens the official page.")
        .accessibilityIdentifier("aroundYouAlert")
    }
}

/// "Coming up around <Town>": local calendars' events, each with "+ Cal".
struct MagazineComingUp: View {
    let title: String
    let events: [AroundYouUpcomingDTO]
    let added: Set<String>
    let onAdd: @MainActor (AroundYouUpcomingDTO) -> Void
    let onOpen: @MainActor (AroundYouUpcomingDTO) -> Void
    @ScaledMetric(relativeTo: .body) private var cardWidth: CGFloat = 224

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            MagazineSectionHeading(title: title, trailing: "Local calendars")
                .padding(.horizontal, Spacing.s4)
            ScrollView(.horizontal, showsIndicators: false) {
                // Every card as tall as the tallest, so a long title or place never cuts a card's foot off.
                HStack(alignment: .top, spacing: Spacing.s2 + 2) {
                    ForEach(events) { event in
                        card(event)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s1)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("aroundYouComingUp")
        }
    }

    private func card(_ event: AroundYouUpcomingDTO) -> some View {
        let isAdded = added.contains(event.id)
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Button { onOpen(event) } label: {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    Text(MagazineTime.dayChip(event.startsAt, timezone: event.timezone))
                        .scaledFont(10, weight: .bold, relativeTo: .caption2)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, 2)
                        .background(Theme.Color.primary100, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .padding(.bottom, Spacing.s1)
                    Text(event.title)
                        .scaledFont(12, weight: .bold, relativeTo: .caption)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                    if let place = event.placeLabel {
                        Text(place)
                            .scaledFont(11, relativeTo: .caption2)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(event.storyId == nil && event.url == nil)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(
                [event.title, MagazineTime.dayChip(event.startsAt, timezone: event.timezone), event.placeLabel, event.sourceName]
                    .compactMap { $0 }.joined(separator: ", ")
            )
            Spacer(minLength: 0)
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
            HStack(spacing: Spacing.s2) {
                Text(event.sourceName ?? "")
                    .scaledFont(10, relativeTo: .caption2)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .lineLimit(1)
                Spacer(minLength: Spacing.s1)
                Button { if !isAdded { onAdd(event) } } label: {
                    Text(isAdded ? "✓ Added" : "+ Cal")
                        .scaledFont(10, weight: .bold, relativeTo: .caption2)
                        .foregroundStyle(isAdded ? Theme.Color.success : Theme.Color.primaryInk)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, Spacing.s1)
                        .background(
                            isAdded ? Theme.Color.successBg : Theme.Color.appSurfaceSunken,
                            in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        )
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(isAdded ? "Added to your calendar" : "Add \(event.title) to your calendar")
                .accessibilityIdentifier("aroundYouAddToCalendar_\(event.id)")
            }
        }
        .padding(Spacing.s3)
        .frame(width: cardWidth, alignment: .leading)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
    }
}

/// "Edition sources active: City of Vancouver · Clark County · Portland-Vancouver metro · Washington".
struct MagazineCoverageFooter: View {
    let coverage: [AroundYouCoverageDTO]

    var body: some View {
        (Text("Edition sources active: ").bold().foregroundStyle(Theme.Color.appTextStrong)
            + Text(coverage.map(\.label).joined(separator: " · ")))
            .scaledFont(11, relativeTo: .caption2)
            .lineSpacing(2)
            .foregroundStyle(Theme.Color.appTextMuted)
            .fixedSize(horizontal: false, vertical: true)
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurfaceRaised, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("aroundYouCoverage")
    }
}

/// A chip, or the whole magazine, with nothing to read.
struct MagazineEmptyCard: View {
    let title: String
    let message: String

    var body: some View {
        VStack(spacing: Spacing.s1) {
            Text(title)
                .scaledFont(14, weight: .bold, relativeTo: .subheadline)
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .scaledFont(12, relativeTo: .caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s6)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("aroundYouEmpty")
    }
}

/// Rows in one rounded group with hairlines between them, as the design's "Around <Town> & <County>".
struct MagazineRowGroup: View {
    let stories: [AroundYouStoryCardDTO]
    let onOpen: @MainActor (AroundYouStoryCardDTO) -> Void

    var body: some View {
        LazyVStack(spacing: 0) {
            ForEach(Array(stories.enumerated()), id: \.element.id) { index, story in
                if index > 0 {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                }
                MagazineStoryRow(story: story) { onOpen(story) }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
    }
}
