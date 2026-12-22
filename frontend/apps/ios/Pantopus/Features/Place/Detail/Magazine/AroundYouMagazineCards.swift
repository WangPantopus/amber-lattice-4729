//
//  AroundYouMagazineCards.swift
//  Pantopus
//
//  The magazine's stories (approved design, 2026-12-02): the lead story as a
//  hero card, the town's and county's stories as compact rows with a 64 pt
//  tile (the distance to a mapped story, or a civic stat), and the state's
//  stories as plain cards. Every card opens the Story Reader. Beside the
//  open reader (iPhone Duo, iPad) the open story's card is drawn selected.
//

import SwiftUI

/// The lead story: its hero, topic, sources and updates, the editorial headline, the dek and its counts.
struct MagazineLeadCard: View {
    let story: AroundYouStoryCardDTO
    let onOpen: @MainActor () -> Void
    @Environment(\.selectedMagazineStoryId) private var selectedId

    var body: some View {
        let selected = selectedId == story.id
        VStack(alignment: .leading, spacing: Spacing.s2) {
            MagazineSectionHeading(
                title: "Lead story · \(story.placeLabel ?? story.topicText)",
                trailing: MagazineTime.updated(story),
                trailingColor: Theme.Color.primaryInk
            )
            Button(action: onOpen) {
                VStack(alignment: .leading, spacing: 0) {
                    if let hero = story.cardHero {
                        StoryHeroView(hero: hero, compact: true, headline: story.headline, fallback: story.pictureFallback)
                            .padding([.horizontal, .top], Spacing.s3)
                            // The card's tap opens the story; the hero's own controls are the reader's.
                            .allowsHitTesting(false)
                    }
                    details
                        .padding(Spacing.s4)
                }
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                        .strokeBorder(selected ? Theme.Color.primarySolid : Theme.Color.appBorder, lineWidth: selected ? 2 : 1)
                )
                .shadow(color: .black.opacity(0.05), radius: 12, y: 6)
                .contentShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
                .pointerCardHover(cornerRadius: Radii.xl)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(MagazineAccessibility.label(story, lead: true))
            .accessibilityHint("Opens the brief.")
            .accessibilityAddTraits(selected ? [.isSelected] : [])
            .accessibilityIdentifier("aroundYouLead")
        }
    }

    /// "Roads & weather · 3 sources · 2 updates" ("· Portland area" after the topic for a metro or state story).
    private var leadMeta: some View {
        let dot = Text(" · ")
        var line = Text(story.topicText).foregroundStyle(story.topicColor)
        if let place = story.widerPlace {
            line = line + dot + Text(place)
        }
        line = line + dot + Text(story.sourcesText)
        if story.timelineCount > 1 {
            line = line + dot + Text("\(story.timelineCount) updates")
        }
        return line
            .scaledFont(11, weight: .semibold, relativeTo: .caption2)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .lineLimit(2)
    }

    private var details: some View {
        let counts = MagazineCounts(story)
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            leadMeta
            Text(story.headline)
                .scaledFont(20, weight: .bold, design: .serif, relativeTo: .title3)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            if let dek = story.dek, !dek.isEmpty {
                Text(dek)
                    .scaledFont(13, relativeTo: .footnote)
                    .lineSpacing(2)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.leading)
                    .lineLimit(4)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Rectangle()
                .fill(Theme.Color.appBorderSubtle)
                .frame(height: 1)
                .padding(.top, Spacing.s1)
            HStack(spacing: Spacing.s3) {
                // Counts that are still 0 are left out: a new story reads clean, not "0 · 0 · 0".
                if counts.reactions > 0 {
                    Text("\(counts.reactionEmoji) \(counts.reactions)")
                }
                if counts.replies > 0 {
                    Label {
                        Text(counts.replies == 1 ? "1 local" : "\(counts.replies) locals")
                    } icon: {
                        Icon(.messageCircle, size: 12, color: Theme.Color.appTextSecondary)
                    }
                }
                if counts.reposts > 0 {
                    Label {
                        Text("\(counts.reposts)")
                    } icon: {
                        Icon(.arrowsRepeat, size: 12, color: Theme.Color.appTextSecondary)
                    }
                }
                Spacer(minLength: Spacing.s2)
                Text("Read brief →")
                    .scaledFont(12, weight: .bold, relativeTo: .caption)
                    .foregroundStyle(Theme.Color.primaryInk)
            }
            .labelStyle(MagazineCountLabelStyle())
            .scaledFont(12, weight: .semibold, relativeTo: .caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }
}

/// One of the town's or county's stories: meta line, editorial headline, two-line dek, counts and the 64 pt tile.
struct MagazineStoryRow: View {
    let story: AroundYouStoryCardDTO
    let onOpen: @MainActor () -> Void
    @Environment(\.selectedMagazineStoryId) private var selectedId

    var body: some View {
        let selected = selectedId == story.id
        let counts = MagazineCounts(story)
        Button(action: onOpen) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    meta
                    Text(story.headline)
                        .scaledFont(16, weight: .bold, design: .serif, relativeTo: .callout)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    if let dek = story.dek, !dek.isEmpty {
                        Text(dek)
                            .scaledFont(12, relativeTo: .caption)
                            .lineSpacing(2)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .multilineTextAlignment(.leading)
                            .lineLimit(2)
                    }
                    if counts.reactions > 0 || counts.replies > 0 || story.isOfficial {
                        HStack(spacing: Spacing.s3) {
                            if counts.reactions > 0 {
                                Text("\(counts.reactionEmoji) \(counts.reactions)")
                            }
                            if counts.replies > 0 {
                                Label {
                                    Text(counts.replies == 1 ? "1 reply" : "\(counts.replies) replies")
                                } icon: {
                                    Icon(.messageCircle, size: 11, color: Theme.Color.appTextMuted)
                                }
                            }
                            if story.isOfficial {
                                Text("Official brief")
                                    .foregroundStyle(Theme.Color.success)
                            }
                        }
                        .labelStyle(MagazineCountLabelStyle())
                        .scaledFont(11, weight: .semibold, relativeTo: .caption2)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .padding(.top, Spacing.s1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                MagazineStoryTile(story: story)
            }
            .padding(Spacing.s3 + 2)
            .background(selected ? Theme.Color.primary50 : Color.clear)
            .contentShape(Rectangle())
            .pointerRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(MagazineAccessibility.label(story, lead: false))
        .accessibilityHint("Opens the brief.")
        .accessibilityAddTraits(selected ? [.isSelected] : [])
        .accessibilityIdentifier("aroundYouStory_\(story.id)")
    }

    /// "Politics & gov · Portland area · 2 sources · 1h ago" as one text, so a long line wraps instead of cutting words.
    private var meta: some View {
        let dot = Text(" · ").foregroundStyle(Theme.Color.appTextMuted)
        var line = Text(story.topicText).foregroundStyle(story.topicColor)
        if let place = story.widerPlace {
            line = line + dot + Text(place).foregroundStyle(Theme.Color.appTextSecondary)
        }
        line = line + dot + Text(story.sourcesText).foregroundStyle(Theme.Color.appTextSecondary)
        if let updated = MagazineTime.ago(story.updatedAt ?? story.publishedAt) {
            line = line + dot + Text(updated).foregroundStyle(Theme.Color.appTextMuted)
        }
        return line
            .scaledFont(11, weight: .semibold, relativeTo: .caption2)
            .lineLimit(2)
    }
}

/// The 64 pt tile beside a row: the story's picture when it has one (AYM contract §7b), else a pin and the distance to
/// a mapped story, a civic stat's value, a short callout, or the story's topic. A picture that can't load leaves the
/// tile the story would have had without one.
struct MagazineStoryTile: View {
    let story: AroundYouStoryCardDTO
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 64

    var body: some View {
        Group {
            if let url = story.picture?.webURL {
                MagazinePictureTile(url: url, side: side) { standard }
                    .accessibilityIdentifier("aroundYouThumb_\(story.id)")
            } else {
                standard
            }
        }
        .magazineTile(side: side)
        // The row reads the picture's credit with the story.
        .accessibilityHidden(true)
    }

    /// The tile without a picture.
    private var standard: some View {
        content
            .padding(Spacing.s1 + 2)
            .frame(width: side, height: side)
    }

    @ViewBuilder private var content: some View {
        switch story.hero {
        case let .map(map):
            VStack(spacing: 2) {
                Icon(.mapPin, size: 18, color: StoryHeroInk.app.tone(map.tone))
                if let distance = Self.shortDistance(map) {
                    Text(distance)
                        .scaledFont(10, weight: .bold, relativeTo: .caption2)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .minimumScaleFactor(0.7)
                        .lineLimit(2)
                }
            }
        case let .stat(stat):
            VStack(spacing: 2) {
                Text(stat.tileValue ?? stat.value)
                    .scaledFont(12, weight: .heavy, relativeTo: .caption)
                    .foregroundStyle(StoryHeroInk.app.tone(stat.accent))
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.6)
                    .lineLimit(2)
                if let caption = stat.tileCaption {
                    Text(caption)
                        .scaledFont(10, weight: .semibold, relativeTo: .caption2)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .minimumScaleFactor(0.7)
                        .lineLimit(1)
                }
            }
        case let .typography(masthead):
            // A short callout ("1% → 3%") fits the tile; a long one is the story's topic glyph.
            if let callout = masthead.callout(besides: story.headline), callout.count <= 16 {
                Text(callout)
                    .scaledFont(12, weight: .heavy, design: .serif, relativeTo: .caption)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.6)
                    .lineLimit(3)
            } else {
                topicGlyph
            }
        case .media, nil:
            // A story whose hero is its picture shows its topic when the picture can't load.
            topicGlyph
        }
    }

    private var topicGlyph: some View {
        MagazineTopicGlyph(icon: story.topicIcon, word: MagazineTopicIcon.word(story.topicText), sensitive: story.isSensitive)
    }

    /// "2.1 mi" from "2.1 mi from your area".
    static func shortDistance(_ map: AroundYouHeroDTO.Map) -> String? {
        if let label = map.distanceLabel, let range = label.range(of: " from ") {
            return String(label[..<range.lowerBound])
        }
        if let miles = map.distanceMiles {
            return miles < 10 ? String(format: "%.1f mi", miles) : "\(Int(miles.rounded())) mi"
        }
        return map.distanceLabel
    }
}

/// An outlet's picture filling a tile, from the outlet's own address (AYM contract §7b). While it loads the tile shows
/// its plain surface; a picture that can't load shows `fallback` (the tile it would have had without a picture), so
/// the slot never shows a broken picture and never moves.
struct MagazinePictureTile<Fallback: View>: View {
    let url: URL
    let side: CGFloat
    @ViewBuilder let fallback: () -> Fallback

    var body: some View {
        CachedAsyncImage(url: url, maxPixelSize: Int((side * 3).rounded(.up))) { phase in
            switch phase {
            case let .success(image):
                image.resizable().scaledToFill()
            case .failure:
                fallback()
            default:
                Color.clear
            }
        }
        .frame(width: side, height: side)
        .clipped()
    }
}

/// A shelf card's or a briefing row's tile, drawn only for a story with a picture: the picture, or where it can't
/// load the story's topic glyph (the calendar for an event), so the card keeps its shape.
struct MagazineThumbTile: View {
    let picture: URL
    let side: CGFloat
    let icon: PantopusIcon
    var word: String?
    var sensitive = false
    let identifier: String

    var body: some View {
        MagazinePictureTile(url: picture, side: side) {
            MagazineTopicGlyph(icon: icon, word: word, sensitive: sensitive)
                .frame(width: side, height: side)
        }
        .magazineTile(side: side)
        .accessibilityHidden(true)
        .accessibilityIdentifier(identifier)
    }
}

/// A topic's glyph and the first word of its name ("Politics"): the tile of a story with no map, number or picture.
struct MagazineTopicGlyph: View {
    let icon: PantopusIcon
    let word: String?
    var sensitive = false

    var body: some View {
        VStack(spacing: 3) {
            Icon(icon, size: 20, color: sensitive ? Theme.Color.warning : Theme.Color.primaryInk)
            if let word {
                Text(word)
                    .scaledFont(10, weight: .semibold, relativeTo: .caption2)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
        }
        .padding(Spacing.s1 + 2)
    }
}

extension View {
    /// A tile's frame: its size on the raised surface, rounded and outlined like the row's tile.
    func magazineTile(side: CGFloat) -> some View {
        frame(width: side, height: side)
            .background(Theme.Color.appSurfaceRaised)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
    }
}

/// A story from across the state: the first source and its access, the headline and the dek, and the story's picture
/// in a 64 pt tile at the top right when it has one.
struct MagazineStateCard: View {
    let story: AroundYouStoryCardDTO
    let onOpen: @MainActor () -> Void
    @Environment(\.selectedMagazineStoryId) private var selectedId
    @ScaledMetric(relativeTo: .body) private var tileSide: CGFloat = 64

    var body: some View {
        let selected = selectedId == story.id
        Button(action: onOpen) {
            HStack(alignment: .top, spacing: Spacing.s3) {
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    if let eyebrow {
                        Text(eyebrow)
                            .scaledFont(11, weight: .bold, relativeTo: .caption2)
                            .foregroundStyle(Theme.Color.primaryInk)
                            .lineLimit(1)
                    }
                    Text(story.headline)
                        .scaledFont(16, weight: .bold, design: .serif, relativeTo: .callout)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    if let dek = story.dek, !dek.isEmpty {
                        Text(dek)
                            .scaledFont(12, relativeTo: .caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .multilineTextAlignment(.leading)
                            .lineLimit(3)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let picture = story.picture?.webURL {
                    MagazineThumbTile(
                        picture: picture,
                        side: tileSide,
                        icon: story.topicIcon,
                        word: MagazineTopicIcon.word(story.topicText),
                        sensitive: story.isSensitive,
                        identifier: "aroundYouThumb_\(story.id)"
                    )
                }
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(selected ? Theme.Color.primarySolid : Theme.Color.appBorder, lineWidth: selected ? 2 : 1)
            )
            .contentShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.xl)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(MagazineAccessibility.label(story, lead: false))
        .accessibilityHint("Opens the brief.")
        .accessibilityAddTraits(selected ? [.isSelected] : [])
        .accessibilityIdentifier("aroundYouStateStory_\(story.id)")
    }

    /// "Washington State Standard · Free".
    private var eyebrow: String? {
        guard let first = story.sourcesPreview.first else { return story.rightsBadge }
        return "\(first.outletName) · \(MagazineAccess.label(first.access))"
    }
}

/// A count with its icon, close together.
struct MagazineCountLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 3) {
            configuration.icon
            configuration.title
        }
    }
}

enum MagazineAccess {
    /// A source's access as its badge reads.
    static func label(_ access: String) -> String {
        switch access {
        case "official": "Official · Free"
        case "subscription": "Subscription"
        default: "Free"
        }
    }
}

enum MagazineAccessibility {
    /// What VoiceOver reads for a story's card.
    @MainActor
    static func label(_ story: AroundYouStoryCardDTO, lead: Bool) -> String {
        let counts = MagazineCounts(story)
        var parts = [lead ? "Lead story" : nil, story.topicText, story.widerPlace, story.headline, story.dek, story.sourcesText]
        parts.append(MagazineTime.updated(story))
        if story.isOfficial { parts.append("Official brief") }
        if case let .map(map)? = story.hero, let distance = map.distanceLabel { parts.append(distance) }
        // Counts read as they show: none when there are none.
        if counts.reactions > 0 { parts.append(counts.reactions == 1 ? "1 reaction" : "\(counts.reactions) reactions") }
        if counts.replies > 0 { parts.append(counts.replies == 1 ? "1 reply" : "\(counts.replies) replies") }
        // The picture's credit, as the card shows it ("Photo: The Columbian").
        parts.append(story.pictureCredit)
        return parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
    }
}
