//
//  StoryBriefSections.swift
//  Pantopus
//
//  The Pantopus Brief in the Story Reader (approved design, 2026-12-02):
//  "In 15 Seconds", the key facts, the living timeline, the body at a
//  reading measure with tappable `[n]` citations that jump to their source,
//  and the action card with Add to Calendar. While the brief is still being
//  written a shimmer says it is being compiled from the story's sources;
//  where it can't be written the reader says so and the sources follow.
//

import SwiftUI

/// The reader's paper and body size, passed to every part of the brief.
struct StoryReaderStyle {
    let paper: ReaderPaper
    /// The body size the person picked, grown with Dynamic Type.
    let bodySize: CGFloat
    /// The reader is wide enough for four key facts in a row.
    let wide: Bool
    /// The sources stand in a column beside the story, not under the brief.
    var sourcesBeside = false

    /// Where the sources are, seen from the brief.
    var sourcesPlace: String {
        sourcesBeside ? "beside this" : "below"
    }

    var ink: ReaderInk {
        paper.ink
    }
}

/// "In 15 Seconds": three lines that say what happened.
struct StoryInFifteen: View {
    let lines: [String]
    let style: StoryReaderStyle
    let onCite: @MainActor (Int) -> Void

    var body: some View {
        let ink = style.ink
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("In 15 Seconds".uppercased())
                .scaledFont(11, weight: .heavy, relativeTo: .caption2)
                .kerning(1.2)
                .foregroundStyle(ink.primary)
                .accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                        Text("•")
                            .font(.system(size: max(13, style.bodySize - 1)))
                            .foregroundStyle(ink.primary)
                        StoryCitedText(
                            text: line,
                            size: max(13, style.bodySize - 1),
                            color: ink.textStrong,
                            ink: ink,
                            lineSpacing: style.bodySize * 0.45,
                            onCite: onCite
                        )
                    }
                }
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ink.briefBox, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(ink.briefBorder, lineWidth: 1))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("storyInFifteen")
    }
}

/// The key facts: two to a row on a phone, four where the reader is wide.
struct StoryKeyFacts: View {
    let facts: [AroundYouBriefDTO.Fact]
    let style: StoryReaderStyle

    var body: some View {
        let ink = style.ink
        // As many columns as facts, up to 4 on a wide reader and 2 on a narrow one (as the web), so 3 facts fill the row.
        let count = max(1, min(style.wide ? 4 : 2, facts.count))
        let columns = Array(repeating: GridItem(.flexible(), spacing: Spacing.s2, alignment: .top), count: count)
        LazyVGrid(columns: columns, alignment: .leading, spacing: Spacing.s2) {
            ForEach(Array(facts.enumerated()), id: \.offset) { _, fact in
                VStack(alignment: .leading, spacing: 2) {
                    Text(fact.label.uppercased())
                        .scaledFont(10, weight: .bold, relativeTo: .caption2)
                        .kerning(0.5)
                        .foregroundStyle(ink.textMuted)
                        .lineLimit(2)
                    Text(fact.value)
                        .scaledFont(12, weight: .bold, relativeTo: .caption)
                        .foregroundStyle(ink.text)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(Spacing.s2 + 2)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .background(ink.surfaceRaised, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(ink.border, lineWidth: 1))
                .accessibilityElement(children: .combine)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Key facts")
        .accessibilityIdentifier("storyKeyFacts")
    }
}

/// The living timeline: how the story moved, newest last, folded away on a tap.
struct StoryTimeline: View {
    let entries: [AroundYouTimelineEntryDTO]
    let style: StoryReaderStyle
    @Binding var open: Bool
    let onCite: @MainActor (Int) -> Void

    var body: some View {
        let ink = style.ink
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Button {
                withAnimation(.easeInOut(duration: 0.2)) { open.toggle() }
            } label: {
                HStack(spacing: Spacing.s2) {
                    Circle().fill(ink.primary).frame(width: 8, height: 8)
                    Text("Living Timeline · \(entries.count) Updates".uppercased())
                        .scaledFont(12, weight: .bold, relativeTo: .caption)
                        .kerning(0.6)
                        .foregroundStyle(ink.text)
                    Spacer(minLength: Spacing.s2)
                    Text(open ? "Hide" : "Show")
                        .scaledFont(12, weight: .semibold, relativeTo: .caption)
                        .foregroundStyle(ink.primary)
                }
                .frame(minHeight: 32)
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Living timeline, \(entries.count) updates")
            .accessibilityValue(open ? "Shown" : "Hidden")
            .accessibilityHint(open ? "Hides the timeline." : "Shows the timeline.")
            .accessibilityIdentifier("storyTimelineToggle")
            if open {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ForEach(Array(entries.enumerated()), id: \.offset) { index, entry in
                        entryRow(entry, latest: index == entries.count - 1, ink: ink)
                    }
                }
                .padding(.leading, Spacing.s3)
                // The rule runs under the entries' dots.
                .background(alignment: .leading) {
                    Rectangle().fill(ink.primaryTintStrong).frame(width: 2)
                }
                .transition(.opacity)
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ink.surfaceRaised, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(ink.border, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storyTimeline")
    }

    private func entryRow(_ entry: AroundYouTimelineEntryDTO, latest: Bool, ink: ReaderInk) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text([StoryTimeline.when(entry.at), entry.label].filter { !$0.isEmpty }.joined(separator: " · "))
                .scaledFont(11, weight: .bold, relativeTo: .caption2)
                .foregroundStyle(latest ? ink.primary : ink.textMuted)
            if let summary = entry.summary, !summary.isEmpty {
                StoryCitedText(
                    text: summary + entry.citationIndexes.map { " [\($0)]" }.joined(),
                    size: 12,
                    color: ink.textSecondary,
                    ink: ink,
                    lineSpacing: 2,
                    onCite: onCite
                )
            }
        }
        .overlay(alignment: .topLeading) {
            Circle()
                .fill(latest ? ink.primaryFill : ink.textMuted)
                .frame(width: 10, height: 10)
                .overlay(Circle().strokeBorder(ink.surfaceRaised, lineWidth: 2))
                .offset(x: -(Spacing.s3 + 4), y: 2)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
    }

    /// "Nov 18", "Today, 8:15 AM": an entry's time, or the words the server sent.
    @MainActor
    static func when(_ at: String, now: Date = Date(), calendar: Calendar = .current) -> String {
        guard let date = MagazineTime.date(at) else { return at }
        if calendar.isDate(date, inSameDayAs: now) {
            return "Today, \(date.formatted(date: .omitted, time: .shortened))"
        }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }
}

/// A paragraph whose `[n]` citations are links to the story's sources.
struct StoryCitedText: View {
    let text: String
    let size: CGFloat
    let color: Color
    let ink: ReaderInk
    var lineSpacing: CGFloat = 0
    var serif = false
    let onCite: @MainActor (Int) -> Void

    var body: some View {
        Text(Self.attributed(text, size: size, ink: ink))
            .font(.system(size: size, design: serif ? .serif : .default))
            .foregroundStyle(color)
            .lineSpacing(lineSpacing)
            .tint(ink.primary)
            .fixedSize(horizontal: false, vertical: true)
            .environment(\.openURL, OpenURLAction { url in
                guard url.scheme == Self.scheme, let index = Int(url.host() ?? "") else { return .systemAction }
                onCite(index)
                return .handled
            })
    }

    static let scheme = "pantopus-cite"

    /// The words with each `[n]` as a small raised link.
    static func attributed(_ text: String, size: CGFloat, ink: ReaderInk) -> AttributedString {
        var result = AttributedString()
        var rest = text[...]
        while let match = rest.firstMatch(of: #/\[(\d{1,2})\]/#) {
            result += AttributedString(String(rest[..<match.range.lowerBound]))
            var cite = AttributedString("[\(match.output.1)]")
            cite.link = URL(string: "\(scheme)://\(match.output.1)")
            cite.font = .system(size: max(10, size * 0.68), weight: .bold)
            cite.foregroundColor = ink.primary
            cite.backgroundColor = ink.primaryTintStrong
            cite.baselineOffset = size * 0.3
            result += AttributedString("\u{2009}")
            result += cite
            rest = rest[match.range.upperBound...]
        }
        result += AttributedString(String(rest))
        return result
    }
}

/// The brief's body: its sections at a reading measure, citations tappable.
struct StoryBody: View {
    let sections: [AroundYouBriefDTO.Section]
    let style: StoryReaderStyle
    let onCite: @MainActor (Int) -> Void

    var body: some View {
        let ink = style.ink
        VStack(alignment: .leading, spacing: Spacing.s5) {
            ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if let heading = section.heading, !heading.isEmpty {
                        Text(heading)
                            .font(.system(size: style.bodySize + 2, weight: .bold, design: .serif))
                            .foregroundStyle(ink.text)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                    }
                    ForEach(Array(section.paragraphs.enumerated()), id: \.offset) { _, paragraph in
                        StoryCitedText(
                            text: paragraph,
                            size: style.bodySize,
                            color: ink.textStrong,
                            ink: ink,
                            // A line height of about 1.7: the font's own ~1.19 plus half the size between lines.
                            lineSpacing: style.bodySize * 0.5,
                            onCite: onCite
                        )
                    }
                }
            }
        }
        .accessibilityIdentifier("storyBody")
    }
}

/// What the story asks of the reader, with Add to Calendar and the official page.
struct StoryActionCard: View {
    let action: AroundYouActionItemDTO
    let style: StoryReaderStyle
    let added: Bool
    let onAdd: @MainActor () -> Void
    let onOpenSite: (@MainActor (URL) -> Void)?

    var body: some View {
        let ink = style.ink
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text(Self.eyebrow(action.kind).uppercased())
                    .scaledFont(11, weight: .heavy, relativeTo: .caption2)
                    .kerning(0.6)
                    .foregroundStyle(ink.emerald)
                Text(action.title)
                    .scaledFont(14, weight: .bold, relativeTo: .subheadline)
                    .foregroundStyle(ink.text)
                    .fixedSize(horizontal: false, vertical: true)
                Text(whenLine)
                    .scaledFont(12, relativeTo: .caption)
                    .foregroundStyle(ink.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s2) { buttons(ink) }
                VStack(alignment: .leading, spacing: Spacing.s2) { buttons(ink) }
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ink.emeraldTint, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(ink.border, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storyActionCard")
    }

    @ViewBuilder
    private func buttons(_ ink: ReaderInk) -> some View {
        Button {
            if !added { onAdd() }
        } label: {
            HStack(spacing: Spacing.s1 + 2) {
                Icon(added ? .calendarCheck : .calendar, size: 14, color: added ? ink.emerald : ReaderMasthead.callout)
                Text(added ? "Added to Calendar" : "Add to Calendar")
                    .scaledFont(12, weight: .bold, relativeTo: .caption)
                    .foregroundStyle(added ? ink.emerald : ReaderMasthead.callout)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .background(added ? ink.surface : ink.emerald, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(added ? ink.emerald : Color.clear, lineWidth: 1)
            )
            .pointerLift(cornerRadius: Radii.lg, when: !added)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(added ? "Added to your calendar" : "Add \(action.title) to your calendar")
        .accessibilityIdentifier("storyAddToCalendar")
        if let url = ExternalLink.webURL(action.url), let onOpenSite {
            Button {
                onOpenSite(url)
            } label: {
                Text("Official site ↗")
                    .scaledFont(12, weight: .bold, relativeTo: .caption)
                    .foregroundStyle(ink.text)
                    .padding(.horizontal, Spacing.s3)
                    .frame(minHeight: 44)
                    .background(ink.surface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(ink.border, lineWidth: 1))
                    .pointerLift(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the official page.")
            .accessibilityIdentifier("storyOfficialSite")
        }
    }

    /// "Fri, Dec 18 · 5:00 PM · City Hall · Submit bench and lighting preferences."
    private var whenLine: String {
        [MagazineTime.when(action), action.placeLabel, action.detail]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
    }

    static func eyebrow(_ kind: String) -> String {
        switch kind {
        case "hearing": "Public hearing"
        case "deadline": "Deadline"
        case "closure": "Closure"
        default: "Upcoming action"
        }
    }
}

/// The brief is being written: a shimmer where it will be, and the sources are ready below, or beside it.
struct StoryPendingBrief: View {
    let sourceCount: Int
    let style: StoryReaderStyle
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulsing = false

    var body: some View {
        let ink = style.ink
        VStack(alignment: .leading, spacing: Spacing.s3) {
            HStack(spacing: Spacing.s2) {
                Circle()
                    .fill(ink.primary)
                    .frame(width: 8, height: 8)
                    .opacity(pulsing ? 0.35 : 1)
                Text("Compiling Pantopus Brief from \(sourceCount == 1 ? "1 local source" : "\(sourceCount) local sources")…")
                    .scaledFont(12, weight: .bold, relativeTo: .caption)
                    .foregroundStyle(ink.primary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Shimmer(height: 14, cornerRadius: Radii.xs).padding(.trailing, Spacing.s6)
            Shimmer(height: 14, cornerRadius: Radii.xs).padding(.trailing, Spacing.s16)
            Shimmer(height: 14, cornerRadius: Radii.xs).padding(.trailing, Spacing.s10)
            Text("Source links \(style.sourcesPlace) are already ready to open.")
                .scaledFont(11, relativeTo: .caption2)
                .foregroundStyle(ink.textSecondary)
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ink.briefBox, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(ink.briefBorder, lineWidth: 1))
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 0.9).repeatForever()) { pulsing = true }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Compiling the Pantopus Brief. The sources \(style.sourcesPlace) are ready to open.")
        .accessibilityIdentifier("storyBriefPending")
    }
}

/// The brief isn't ready (it failed, or is taking too long): the original reporting is below, or beside it.
struct StorySourcesOnlyNote: View {
    let style: StoryReaderStyle
    var message: String?
    let canRetry: Bool
    let onRetry: @MainActor () -> Void

    var body: some View {
        let ink = style.ink
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(message ?? "This brief isn't ready. The original reporting is \(style.sourcesPlace).")
                .scaledFont(13, weight: .semibold, relativeTo: .footnote)
                .foregroundStyle(ink.textStrong)
                .fixedSize(horizontal: false, vertical: true)
            if canRetry {
                Button("Try again", action: onRetry)
                    .scaledFont(13, weight: .semibold, relativeTo: .footnote)
                    .foregroundStyle(ink.primary)
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("storyBriefRetry")
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ink.surfaceRaised, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).strokeBorder(ink.border, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storySourcesOnly")
    }
}
