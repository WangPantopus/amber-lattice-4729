//
//  AroundYouMagazineStyle.swift
//  Pantopus
//
//  The magazine's shared words and type: how long ago a story was updated,
//  the counts under a story, its topic's colour, the editorial serif, and
//  the story selected beside the magazine (iPhone Duo and iPad).
//

import SwiftUI

enum MagazineTime {
    @MainActor private static let stamp: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    @MainActor private static let plainStamp = ISO8601DateFormatter()

    @MainActor
    static func date(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        return stamp.date(from: iso) ?? plainStamp.date(from: iso)
    }

    /// "Just now", "18m ago", "4h ago", "Yesterday", "3d ago", then the date.
    @MainActor
    static func ago(_ iso: String?, now: Date = Date()) -> String? {
        guard let date = date(iso) else { return nil }
        let minutes = max(0, Int(now.timeIntervalSince(date) / 60))
        if minutes < 2 { return "Just now" }
        if minutes < 60 { return "\(minutes)m ago" }
        let hours = minutes / 60
        if hours < 24 { return "\(hours)h ago" }
        let days = hours / 24
        if days == 1 { return "Yesterday" }
        if days < 7 { return "\(days)d ago" }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }

    /// "Updated 18m ago", from the later of the story's two times.
    @MainActor
    static func updated(_ story: AroundYouStoryCardDTO, now: Date = Date()) -> String? {
        let iso = story.updatedAt ?? story.publishedAt
        guard let ago = ago(iso, now: now) else { return nil }
        // "Updated just now", "Updated yesterday", "Updated 18m ago", "Updated Nov 28".
        return ago == "Just now" || ago == "Yesterday" ? "Updated \(ago.lowercased())" : "Updated \(ago)"
    }

    /// "Published 8:15 AM" today, "Published Yesterday", "Published Nov 28".
    @MainActor
    static func published(_ iso: String?, now: Date = Date(), calendar: Calendar = .current) -> String? {
        guard let date = date(iso) else { return nil }
        if calendar.isDate(date, inSameDayAs: now) {
            return "Published \(date.formatted(date: .omitted, time: .shortened))"
        }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
            return "Published yesterday"
        }
        return "Published \(date.formatted(.dateTime.month(.abbreviated).day()))"
    }

    /// The action's or event's day ("THU · Dec 4") and time ("7:00 PM"), in its own time zone.
    @MainActor
    static func dayChip(_ iso: String, timezone: String?) -> String {
        guard let date = date(iso) else { return "" }
        let zone = timezone.flatMap(TimeZone.init(identifier:)) ?? .autoupdatingCurrent
        let weekday = date.formatted(Date.FormatStyle(timeZone: zone).weekday(.abbreviated)).uppercased()
        let day = date.formatted(Date.FormatStyle(timeZone: zone).month(.abbreviated).day())
        return "\(weekday) · \(day)"
    }

    /// A coming event's day: "THU · Dec 4"; for one already under way (it began before today and runs on),
    /// "Through Sun, Jan 4", its last day (AYM contract §7b: an all-day event's `ends_at` falls on its last day in its
    /// own time zone). "+ Cal" keeps the event's own dates.
    @MainActor
    static func upcomingDay(_ event: AroundYouUpcomingDTO, now: Date = Date()) -> String {
        let zone = event.timezone.flatMap(TimeZone.init(identifier:)) ?? .autoupdatingCurrent
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        guard let start = date(event.startsAt), let end = date(event.endsAt), end > start,
              start < calendar.startOfDay(for: now)
        else { return dayChip(event.startsAt, timezone: event.timezone) }
        return "Through \(end.formatted(Date.FormatStyle(timeZone: zone).weekday(.abbreviated).month(.abbreviated).day()))"
    }

    /// "Fri, Dec 18 · 5:00 PM" (an all-day event leaves the time out).
    @MainActor
    static func when(_ action: AroundYouActionItemDTO) -> String {
        guard let start = date(action.startsAt) else { return "" }
        let zone = action.timezone.flatMap(TimeZone.init(identifier:)) ?? .autoupdatingCurrent
        let day = start.formatted(Date.FormatStyle(timeZone: zone).weekday(.abbreviated).month(.abbreviated).day())
        guard !action.allDay else { return day }
        let time = start.formatted(Date.FormatStyle(timeZone: zone).hour().minute())
        if let end = date(action.endsAt) {
            let endTime = end.formatted(Date.FormatStyle(timeZone: zone).hour().minute())
            return "\(day) · \(time) – \(endTime)"
        }
        return "\(day) · \(time)"
    }
}

/// A story's counts as a card shows them, from its post.
struct MagazineCounts {
    let reactionEmoji: String
    let reactions: Int
    let replies: Int
    let reposts: Int

    init(_ story: AroundYouStoryCardDTO) {
        let post = story.post
        let counted = post?.reactions.reduce(0) { $0 + $1.count } ?? 0
        reactions = max(counted, post?.likeCount ?? 0)
        // The emoji most used, else the story's first reaction.
        reactionEmoji = post?.reactions.max { $0.count < $1.count }?.emoji.rawValue
            ?? story.reactionPalette.first?.emoji
            ?? "👍"
        replies = post?.commentCount ?? 0
        reposts = post?.shareCount ?? 0
    }
}

extension AroundYouStoryCardDTO {
    /// The topic's colour: amber for a sensitive story, primary for every other (an unknown topic included).
    var topicColor: Color {
        isSensitive ? Theme.Color.warning : Theme.Color.primaryInk
    }

    /// "1 source", "3 sources".
    var sourcesText: String {
        sourceCount == 1 ? "1 source" : "\(sourceCount) sources"
    }

    /// The topic's name, else the story's place.
    var topicText: String {
        topicLabel.isEmpty ? (placeLabel ?? "Local news") : topicLabel
    }

    /// The place on the meta line of a metro or state story ("Portland area"), so nobody reads another county as their
    /// own (AYM contract §4); nil for a town or county story, whose meta line is as designed.
    var widerPlace: String? {
        guard geoTier == "metro" || geoTier == "state", let placeLabel, !placeLabel.isEmpty else { return nil }
        return placeLabel
    }

    /// The topic's glyph, for a tile with no map or number (an unknown topic, `local` included, gets the megaphone).
    var topicIcon: PantopusIcon {
        MagazineTopicIcon.icon(for: topic)
    }

    /// The hero a card shows: the story's pictures when it has any (a picture wins the hero, §7b), else its hero.
    var cardHero: AroundYouHeroDTO? {
        pictures.map(AroundYouHeroDTO.media) ?? hero
    }

    /// The story's picture with its credit, as VoiceOver reads it ("Photo: The Columbian"); nil without a picture.
    var pictureCredit: String? {
        guard picture?.webURL != nil else { return nil }
        return picture?.creditText ?? "Photo"
    }

    /// What the lead card and the reader show where a picture can't load: the masthead the story had without one
    /// ("POLITICS & GOV · CAMAS", "Reported by The Columbian & KOIN").
    var pictureFallback: AroundYouHeroDTO.Masthead {
        let town = MagazineWording.town(of: placeLabel)
        let eyebrow = [topicText, town].filter { !$0.isEmpty }.joined(separator: " · ")
        // The server's own wording for a masthead: each outlet once, "A & B", "A, B & C".
        var outlets: [String] = []
        for name in sourcesPreview.map(\.outletName) where !name.isEmpty && !outlets.contains(name) {
            outlets.append(name)
        }
        outlets = Array(outlets.prefix(3))
        let names = outlets.count > 1
            ? outlets.dropLast().joined(separator: ", ") + " & " + (outlets.last ?? "")
            : outlets.first
        return AroundYouHeroDTO.Masthead(eyebrow: eyebrow, callout: "", caption: names.map { "Reported by \($0)" })
    }
}

enum MagazineTopicIcon {
    /// A topic's glyph (an unknown topic, `local` included, gets the megaphone).
    static func icon(for topic: String?) -> PantopusIcon {
        switch topic {
        case "roads": .car
        case "politics": .landmark
        case "kids": .graduationCap
        case "business": .briefcase
        case "crime": .shieldAlert
        case "sports": .flag
        case "events": .calendarDays
        default: .megaphone
        }
    }

    /// The topic a briefing row's label names ("Politics & gov" is politics): the briefing's rows carry only labels.
    static func topic(forLabel label: String?) -> String? {
        let word = label?.components(separatedBy: " ").first?.lowercased() ?? ""
        return ["events", "roads", "politics", "kids", "business", "crime", "sports"].contains(word) ? word : nil
    }

    /// "Politics" from "Politics & gov": the word under a topic's glyph.
    static func word(_ label: String?) -> String? {
        label?.components(separatedBy: " ").first.flatMap { $0.isEmpty ? nil : $0 }
    }
}

extension AroundYouThumbnailDTO {
    /// The picture's address when it is a web address (the only kind the app draws).
    var webURL: URL? {
        ExternalLink.webURL(url)
    }
}

extension AroundYouHeroDTO.Masthead {
    /// The callout where it says something the headline doesn't: a masthead that only repeats the headline (or its
    /// start, cut with "…") shows its eyebrow and caption alone.
    func callout(besides headline: String?) -> String? {
        let callout = callout.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !callout.isEmpty else { return nil }
        guard let headline else { return callout }
        let start = callout.trimmingCharacters(in: CharacterSet(charactersIn: "…. ")).lowercased()
        return headline.lowercased().hasPrefix(start) ? nil : callout
    }
}

/// The open story beside the magazine (iPhone Duo and iPad): its card is drawn selected.
private struct SelectedStoryKey: EnvironmentKey {
    static let defaultValue: String? = nil
}

extension EnvironmentValues {
    var selectedMagazineStoryId: String? {
        get { self[SelectedStoryKey.self] }
        set { self[SelectedStoryKey.self] = newValue }
    }
}

/// The magazine's small capitals over a section ("LEAD STORY · VANCOUVER, WA").
struct MagazineSectionHeading: View {
    let title: String
    var trailing: String?
    var trailingColor: Color = Theme.Color.appTextMuted

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Text(title.uppercased())
                .scaledFont(11, weight: .bold, relativeTo: .caption2)
                .kerning(0.6)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s2)
            if let trailing {
                Text(trailing)
                    .scaledFont(11, weight: .semibold, relativeTo: .caption2)
                    .foregroundStyle(trailingColor)
            }
        }
        .padding(.horizontal, 2)
    }
}

/// Chips that wrap onto as many lines as they need.
struct MagazineFlow: Layout {
    var spacing: CGFloat = Spacing.s2

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let rows = rows(width: proposal.width ?? .infinity, subviews: subviews)
        let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(rows.count - 1, 0))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        var y = bounds.minY
        for row in rows(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for index in row.indices {
                let size = Self.size(of: subviews[index], width: bounds.width)
                subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var indices: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func rows(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var current = Row()
        for index in subviews.indices {
            let size = Self.size(of: subviews[index], width: width)
            let needed = current.indices.isEmpty ? size.width : current.width + spacing + size.width
            if needed > width, !current.indices.isEmpty {
                rows.append(current)
                current = Row()
            }
            current.width = current.indices.isEmpty ? size.width : current.width + spacing + size.width
            current.height = max(current.height, size.height)
            current.indices.append(index)
        }
        if !current.indices.isEmpty { rows.append(current) }
        return rows
    }

    /// A piece's own size, but never wider than the line: a long one (a big text size) wraps inside it.
    private static func size(of subview: LayoutSubview, width: CGFloat) -> CGSize {
        let ideal = subview.sizeThatFits(.unspecified)
        guard ideal.width > width, width.isFinite else { return ideal }
        return subview.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }
}
