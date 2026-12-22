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

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At the accessibility text sizes Topics goes under the edition, which then shows whole.
        let stacked = typeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s3))
        layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(edition)
                    .scaledFont(15, weight: .bold, design: .serif, relativeTo: .subheadline)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(stacked ? 3 : 1)
                    .minimumScaleFactor(stacked ? 1 : 0.85)
                    .fixedSize(horizontal: false, vertical: stacked)
                if let date, !date.isEmpty {
                    Text(date)
                        .scaledFont(11, weight: .medium, relativeTo: .caption2)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            .accessibilityElement(children: .combine)
            if !stacked { Spacer(minLength: Spacing.s2) }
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
                .pointerLift(cornerRadius: Radii.lg)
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
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let ink = StoryHeroInk.app
        let tone = ink.tone(alert.tone)
        let tint: Color = switch alert.tone {
        case "red": Theme.Color.errorBg
        case "primary": Theme.Color.primary50
        default: Theme.Color.warningBg
        }
        // At the accessibility text sizes the words take the strip's width, "Details ↗" under them.
        let stacked = typeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s2))
            : AnyLayout(HStackLayout(spacing: Spacing.s3))
        Button(action: onOpen) {
            layout {
                VStack(alignment: .leading, spacing: 2) {
                    if !alert.eyebrow.isEmpty {
                        Text(alert.eyebrow.uppercased())
                            .scaledFont(11, weight: .bold, relativeTo: .caption2)
                            .kerning(0.5)
                            .foregroundStyle(tone)
                            .lineLimit(stacked ? 3 : 1)
                    }
                    Text(alert.title)
                        .scaledFont(12, weight: .semibold, relativeTo: .caption)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(stacked ? 5 : 2)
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
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .disabled(alert.storyId == nil && alert.url == nil)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(alert.eyebrow). \(alert.title)")
        .accessibilityHint(alert.storyId != nil ? "Opens the brief." : "Opens the official page.")
        .accessibilityIdentifier("aroundYouAlert")
    }
}

/// "Coming up around <Town>": local calendars' events, each with "+ Cal", and its story's picture in a 56 pt tile
/// beside the title when it has one.
struct MagazineComingUp: View {
    let title: String
    let events: [AroundYouUpcomingDTO]
    let added: Set<String>
    let onAdd: @MainActor (AroundYouUpcomingDTO) -> Void
    let onOpen: @MainActor (AroundYouUpcomingDTO) -> Void
    @ScaledMetric(relativeTo: .body) private var cardWidth: CGFloat = 224
    @ScaledMetric(relativeTo: .body) private var tileSide: CGFloat = 56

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
                HStack(alignment: .top, spacing: Spacing.s2) {
                    eventText(event)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if let picture = event.thumbnail?.webURL {
                        // An event's picture that can't load leaves the calendar glyph in its place.
                        MagazineThumbTile(
                            picture: picture,
                            side: tileSide,
                            icon: .calendarDays,
                            identifier: "aroundYouUpcomingThumb_\(event.id)"
                        )
                    }
                }
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .disabled(event.storyId == nil && event.url == nil)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(
                [
                    event.title,
                    MagazineTime.upcomingDay(event),
                    event.placeLabel,
                    event.sourceName,
                    event.thumbnail?.webURL == nil ? nil : event.thumbnail?.creditText
                ]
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
                        .pointerLift(cornerRadius: Radii.md, when: !isAdded)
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

    /// The event's day ("Through Sun, Jan 4" for one under way), its title and its place.
    private func eventText(_ event: AroundYouUpcomingDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text(MagazineTime.upcomingDay(event))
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

/// A thin edition, whose place has nothing of its own yet, says so over its area's and state's stories:
/// "Nothing new around Corning yet. Here's what's happening across Iowa."
struct MagazineThinNote: View {
    let town: String
    let wider: String

    var body: some View {
        (Text("Nothing new around \(town) yet. ").bold().foregroundStyle(Theme.Color.appText) + Text(wider))
            .scaledFont(12, relativeTo: .caption)
            .lineSpacing(2)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("aroundYouNothingLocal")
    }
}

/// The edition's words over its stories, one rule with the web (`aroundHeading`, `widerPhrase`) and Android
/// (coordinator, 2026-12-03): rows from the town or its county are "Around <Town> & <County>", the county named by the
/// edition's coverage; a thin edition's rows, all from the wider area or the state, are titled by what they are.
enum MagazineWording {
    /// A story from the town or its county (not the wider metro area or the state).
    static func isLocal(_ story: AroundYouStoryCardDTO) -> Bool {
        story.geoTier == "place" || story.geoTier == "county"
    }

    /// "Vancouver" from "Vancouver, WA".
    static func town(of label: String?) -> String {
        (label ?? "").components(separatedBy: ",").first?.trimmingCharacters(in: .whitespaces) ?? ""
    }

    /// "Around Camas & Clark County", "Around Clark County" (the edition is the county), or for a thin edition
    /// "Top stories across Iowa", "Nearby & across Iowa" or "Nearby".
    static func storiesHeading(
        town: String,
        stories: [AroundYouStoryCardDTO],
        coverage: [AroundYouCoverageDTO],
        state: String
    ) -> String {
        guard stories.contains(where: isLocal) else {
            if stories.allSatisfy({ $0.geoTier == "state" }) { return "Top stories across \(state)" }
            return stories.contains { $0.geoTier == "state" } ? "Nearby & across \(state)" : "Nearby"
        }
        let county = self.town(of: coverage.first { $0.tier == "county" }?.label)
        guard !county.isEmpty, county.lowercased() != town.lowercased() else { return "Around \(town)" }
        return "Around \(town) & \(county)"
    }

    /// Where a thin edition's stories come from instead: "Here's what's happening across Iowa."
    static func widerPhrase(cards: [AroundYouStoryCardDTO], hasStateShelf: Bool, state: String) -> String {
        let metro = cards.contains { $0.geoTier == "metro" }
        let wide = hasStateShelf || cards.contains { $0.geoTier == "state" }
        if metro, wide { return "Here’s what’s happening nearby and across \(state)." }
        if metro { return "Here’s what’s happening nearby." }
        if wide { return "Here’s what’s happening across \(state)." }
        return "Here’s what’s coming up."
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
