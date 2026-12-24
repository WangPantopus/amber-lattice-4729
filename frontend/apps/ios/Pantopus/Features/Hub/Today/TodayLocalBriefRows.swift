//
//  TodayLocalBriefRows.swift
//  Pantopus
//
//  "Top local briefs around you" in the Morning and Evening Briefing (Around
//  you Magazine, 2026-12-02): up to two of the place's Pantopus Briefs, the
//  person's muted topics left out by the server. A row opens the story in
//  Today's Around you reader (`/app/today/around/<id>`); a story with a
//  picture shows it in a 56 pt tile at the row's start (AYM contract §7b).
//

import Observation
import SwiftUI

struct TodayLocalBriefRows: View {
    let briefs: [AroundYouLocalBriefDTO]
    /// "Leaves out your muted topics" under the rows (the briefing's card has no subtitle of its own).
    var showsNote = true
    @ScaledMetric(relativeTo: .body) private var tileSide: CGFloat = 56

    var body: some View {
        VStack(spacing: Spacing.s2) {
            ForEach(briefs) { brief in
                Button {
                    DeepLinkRouter.shared.handle(path: Self.path(brief))
                } label: {
                    HStack(spacing: Spacing.s3) {
                        if let picture = brief.thumbnail?.webURL {
                            // A picture that can't load leaves the story's topic glyph in its place.
                            MagazineThumbTile(
                                picture: picture,
                                side: tileSide,
                                icon: MagazineTopicIcon.icon(for: brief.topic ?? MagazineTopicIcon.topic(forLabel: brief.topicLabel)),
                                word: MagazineTopicIcon.word(brief.topicLabel),
                                identifier: "todayLocalBriefThumb_\(brief.storyId)"
                            )
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(Self.meta(brief))
                                .scaledFont(11, weight: .bold, relativeTo: .caption2)
                                .foregroundStyle(Theme.Color.primaryInk)
                                .lineLimit(1)
                            Text(brief.headline)
                                .scaledFont(15, weight: .semibold, design: .serif, relativeTo: .subheadline)
                                .foregroundStyle(Theme.Color.appText)
                                .multilineTextAlignment(.leading)
                                .lineLimit(2)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Text("Open ›")
                            .scaledFont(12, weight: .bold, relativeTo: .caption)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurfaceRaised, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .pointerCardHover()
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityLabel(Self.spoken(brief))
                .accessibilityHint("Opens the brief in Around you.")
                .accessibilityIdentifier("todayLocalBrief_\(brief.storyId)")
            }
            if showsNote {
                Text("Leaves out your muted topics")
                    .scaledFont(11, relativeTo: .caption2)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.bottom, Spacing.s3)
    }

    /// "Politics & gov · 3 sources".
    static func meta(_ brief: AroundYouLocalBriefDTO) -> String {
        let sources = brief.sourceCount == 1 ? "1 source" : "\(brief.sourceCount) sources"
        guard let topic = brief.topicLabel, !topic.isEmpty else { return sources }
        return brief.sourceCount > 0 ? "\(topic) · \(sources)" : topic
    }

    /// What VoiceOver reads for a row: its topic and sources, the headline, and the picture's credit.
    static func spoken(_ brief: AroundYouLocalBriefDTO) -> String {
        let credit = brief.thumbnail?.webURL == nil ? nil : brief.thumbnail?.creditText
        return [meta(brief), brief.headline, credit].compactMap { $0 }.joined(separator: ", ")
    }

    /// The row's link: the server's, else the story's own reader path.
    static func path(_ brief: AroundYouLocalBriefDTO) -> String {
        if let link = brief.link, link.hasPrefix("/") { return link }
        return "/app/today/around/\(brief.storyId)"
    }
}

/// The At home card: "Top local briefs around you" over the rows, as the web shows them under the weather. They are
/// the first two stories of the place's own Around you edition (its lead, then its top row, muted topics left out),
/// which is what `GET /api/hub/today`'s `local_briefs` holds for the person's own place: so they are always the place
/// Today shows, never another's, and they follow a mute or a refresh as the magazine does. None from a server before
/// the magazine.
struct TodayLocalBriefsCard: View {
    let magazine: AroundYouMagazineModel
    /// Today's long brief ("Your day", 2026-12-04), first in the card, as the web draws it above the briefs.
    var dayBrief: TodayDayBriefModel?

    private var briefs: [AroundYouLocalBriefDTO] {
        let front = (magazine.lead.map { [$0] } ?? []) + magazine.stories
        // A story the brief above lists isn't shown twice.
        let listed: Set<String> = dayBrief?.shows == true ? dayBrief?.listedStoryIds ?? [] : []
        return front.filter { !listed.contains($0.id.lowercased()) }.prefix(2).map(AroundYouLocalBriefDTO.init(card:))
    }

    var body: some View {
        let briefs = briefs
        let showsDay = dayBrief?.shows == true
        if !briefs.isEmpty || showsDay {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if let dayBrief, showsDay {
                    TodayDayBriefSection(model: dayBrief)
                    if !briefs.isEmpty {
                        Rectangle()
                            .fill(Theme.Color.appBorder)
                            .frame(height: 1)
                            .padding(.top, dayBrief.asking ? -Spacing.s3 : 0)
                    }
                }
                if !briefs.isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Top local briefs around you", style: .overline)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .accessibilityAddTraits(.isHeader)
                        Text("Leaves out your muted topics")
                            .scaledFont(12, relativeTo: .caption)
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                    .padding(.horizontal, Spacing.s3)
                    .padding(.top, showsDay ? 0 : Spacing.s3)
                    TodayLocalBriefRows(briefs: briefs, showsNote: false)
                }
            }
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            // The question's shaded block reaches the card's edges.
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
            .padding(.top, Spacing.s6)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("todayLocalBriefs")
        }
    }
}
