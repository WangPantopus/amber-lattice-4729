//
//  StoryReaderPage.swift
//  Pantopus
//
//  The Story Reader's scrolling page: hero, headline block, the brief (or
//  its shimmer, or the sources-only note), the sources, "Locals talking"
//  and Prev / Next, in a column of 60–68 characters. The page keeps where it
//  was read to for a screen made anew by a fold or a turn, and a `[n]`
//  scrolls to its source. A page with room beside the column (a story opened
//  from a link on an iPad, or on the open Duo, one page each side of its fold)
//  has the sources and "Locals talking" there, in a scroll of their own, so a
//  `[n]` shows its source and leaves the words where they are. When a fold or a
//  turn takes that room away, the page goes to the place that was read last, in
//  the words or in the replies.
//

import SwiftUI

struct StoryReaderPage: View {
    let reader: StoryReaderModel
    let magazine: AroundYouMagazineModel
    let story: AroundYouStoryCardDTO
    /// The reader's style; `style` is the one in the story's own column.
    let readerStyle: StoryReaderStyle
    /// A sideways swipe steps to the next or previous story (the reader pushed on a phone).
    let swipes: Bool
    let onStep: @MainActor (String, Bool) -> Void
    let onOpenLink: @MainActor (URL) -> Void
    let onAddToCalendar: @MainActor (AroundYouActionItemDTO, AroundYouStoryCardDTO) -> Void
    let onMuted: @MainActor () -> Void
    @State private var topPart: String?
    /// The part at the top of the side column.
    @State private var asidePart: String?
    /// Whether the side column stood when nothing was open over the page. It comes and goes only then.
    @State private var asideStood: Bool?
    /// Where the hero is on screen: a sideways drag that starts on it (the photos' own swipe, a map) doesn't turn the
    /// story. Kept out of the view's state, so scrolling doesn't redraw the page.
    @State private var heroFrame = StoryHeroFrame()
    /// The room this page is offered, and the Duo's fold where it runs down it.
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.appSceneID) private var sceneID

    /// The reading measure: about 65 characters of the body at the default size.
    private static let measure: CGFloat = 680

    var body: some View {
        let ink = style.ink
        let room = room
        let aside = aside(where: room)
        // On a big screen nil until the page knows its width: the replies wait for their place.
        let isBeside: Bool? = width == 0 && WideLayout.mayBeBigScreen ? nil : aside != nil
        ScrollViewReader { proxy in
            HStack(spacing: aside?.gap ?? 0) {
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s5) {
                        article
                        if isBeside == false { talkAndSources }
                        footer
                            .id("footer")
                    }
                    .scrollTargetLayout()
                    .padding(.horizontal, Spacing.s5)
                    .padding(.top, Spacing.s5)
                    .padding(.bottom, Spacing.s10)
                    .frame(maxWidth: Self.measure)
                    .frame(maxWidth: .infinity)
                }
                .scrollPosition(id: $topPart, anchor: .top)
                .refreshable { await reader.refresh() }
                if let aside {
                    ScrollView {
                        VStack(alignment: .leading, spacing: Spacing.s5) { talkAndSources }
                            .scrollTargetLayout()
                            .padding(.horizontal, Spacing.s5)
                            .padding(.top, Spacing.s5)
                            .padding(.bottom, Spacing.s10)
                    }
                    .scrollPosition(id: $asidePart, anchor: .top)
                    .refreshable { await reader.refresh() }
                    .frame(width: aside.width)
                    .overlay(alignment: .leading) { Rectangle().fill(ink.border).frame(width: 1) }
                }
            }
            .onChange(of: isBeside, initial: true) { _, isBeside in
                if let isBeside { goToPlace(beside: isBeside) }
            }
            .onChange(of: topPart) { _, part in keepPlace(part, beside: aside != nil) }
            .onChange(of: asidePart) { _, part in keepAsidePlace(part) }
            .task(id: room != nil) {
                while StoryAsideRoom.isCovered(in: sceneID) {
                    try? await Task.sleep(for: .milliseconds(200))
                    guard !Task.isCancelled else { return }
                }
                asideStood = room != nil
            }
            .onChange(of: reader.citeCount) { _, _ in
                guard let index = reader.citedSource else { return }
                withAnimation(.easeInOut(duration: 0.35)) {
                    proxy.scrollTo(StorySourcesSection.anchor(index), anchor: .center)
                }
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .background(ink.surface)
        .simultaneousGesture(swipe, including: swipes ? .all : .subviews)
        .overlay(alignment: .bottom) { toast }
    }

    // MARK: - The parts

    /// The hero, the headline and the brief.
    @ViewBuilder private var article: some View {
        if let hero = reader.hero {
            StoryHeroView(
                hero: hero,
                ink: StoryHeroInk.paper(style.paper),
                headline: story.headline,
                fallback: story.pictureFallback,
                onOpenLink: onOpenLink,
                expandedMap: Binding { reader.expandedMap } set: { reader.expandedMap = $0 }
            )
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { heroFrame.rect = $0 }
            .id("hero")
        }
        StoryHeadlineBlock(
            story: story,
            brief: reader.brief,
            style: style,
            canMute: magazine.canMute(story.topic),
            onMute: onMuted
        )
        .id("headline")
        briefParts
    }

    /// Something to put beside the story, or still on its way: the column doesn't move when it comes.
    private var hasAside: Bool {
        if reader.talk != nil { return true }
        guard let detail = reader.detail else { return !reader.couldNotRead }
        return !detail.sources.isEmpty
    }

    /// The sources and "Locals talking": under the brief, or beside it.
    @ViewBuilder private var talkAndSources: some View {
        if let sources = reader.detail?.sources, !sources.isEmpty {
            StorySourcesSection(
                sources: sources,
                style: style,
                reported: reader.reportedSources,
                cited: reader.citedSource,
                citeCount: reader.citeCount,
                onOpen: onOpenLink
            ) { reader.report(source: $0, reason: $1) }
                .id("sources")
        }
        if let talk = reader.talk {
            StoryTalkSection(
                talk: talk,
                story: story,
                style: style,
                onWriting: {
                    // Beside the words: a turn or a fold while a reply is typed goes to the replies, scrolled or not.
                    if aside(where: room) != nil { (reader.asidePlace, reader.readAsideLast) = ("talk", true) }
                    magazine.readerEngaged()
                },
                onOpenProfile: { userId in DeepLinkRouter.shared.handle(path: "/u/\(userId)") }
            )
            .id("talk")
        }
    }

    // MARK: - The brief

    @ViewBuilder private var briefParts: some View {
        let ink = style.ink
        if let brief = reader.brief {
            if !brief.inFifteenSeconds.isEmpty {
                StoryInFifteen(lines: brief.inFifteenSeconds, style: style, onCite: reader.cite).id("in15")
            }
            if !brief.keyFacts.isEmpty {
                StoryKeyFacts(facts: brief.keyFacts, style: style).id("facts")
            }
            timeline
            ForEach(Array(brief.sections.enumerated()), id: \.offset) { index, section in
                StoryBody(sections: [section], style: style, onCite: reader.cite)
                    .id("section-\(index)")
            }
            if let action = brief.actionItem ?? story.actionItem {
                actionCard(action)
            }
        } else if reader.detail == nil, reader.couldNotRead {
            // Opened from its card, then the read failed: no brief and no sources to show. Never a wait without end.
            StorySourcesOnlyNote(
                style: style,
                message: "This story couldn't load. Check your connection and try again.",
                canRetry: true
            ) { reader.retryBrief() }
                .id("couldNotRead")
            if let action = story.actionItem {
                actionCard(action)
            }
        } else if reader.detail == nil || reader.briefWait == .waiting {
            if reader.detail == nil, !story.briefPending {
                // Opened from its card: the brief is a moment away.
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Shimmer(height: 14, cornerRadius: Radii.xs)
                    Shimmer(height: 14, cornerRadius: Radii.xs).padding(.trailing, Spacing.s10)
                    Shimmer(height: 14, cornerRadius: Radii.xs).padding(.trailing, Spacing.s16)
                }
                .padding(.vertical, Spacing.s2)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Loading the brief")
                .id("loading")
            } else {
                StoryPendingBrief(sourceCount: max(story.sourceCount, reader.detail?.sources.count ?? 0), style: style)
                    .id("pending")
            }
            timeline
        } else {
            StorySourcesOnlyNote(style: style, canRetry: reader.briefWait == .slow) { reader.retryBrief() }
                .id("sourcesOnly")
            timeline
            if let action = story.actionItem {
                actionCard(action)
            }
        }
        // The brief's own words end above the sources.
        Color.clear.frame(height: 0).background(ink.surface)
    }

    @ViewBuilder private var timeline: some View {
        if let entries = reader.detail?.timeline, entries.count >= 2 {
            StoryTimeline(
                entries: entries,
                style: style,
                open: Binding(get: { reader.timelineOpen }, set: { reader.timelineOpen = $0 }),
                onCite: reader.cite
            )
            .id("timeline")
        }
    }

    private func actionCard(_ action: AroundYouActionItemDTO) -> some View {
        StoryActionCard(
            action: action,
            style: style,
            added: magazine.addedToCalendar.contains("story_\(story.id)"),
            onAdd: { onAddToCalendar(action, story) },
            onOpenSite: onOpenLink
        )
        .id("action")
    }

    // MARK: - Prev / Next

    private var neighbours: (previous: StoryLink?, next: StoryLink?) {
        let fromList = magazine.neighbours(of: story.id)
        if fromList.previous != nil || fromList.next != nil { return fromList }
        // Opened from a link: the server's own neighbours.
        return (
            reader.detail?.prevStory.map { StoryLink(id: $0.id, headline: $0.headline) },
            reader.detail?.nextStory.map { StoryLink(id: $0.id, headline: $0.headline) }
        )
    }

    @ViewBuilder private var footer: some View {
        let ink = style.ink
        let (previous, next) = neighbours
        if previous != nil || next != nil {
            VStack(spacing: Spacing.s4) {
                Rectangle().fill(ink.border).frame(height: 1)
                HStack(spacing: Spacing.s2) {
                    if let previous {
                        Button {
                            onStep(previous.id, false)
                        } label: {
                            Text("← Prev")
                                .scaledFont(12, weight: .semibold, relativeTo: .caption)
                                .foregroundStyle(ink.textSecondary)
                                .padding(.horizontal, Spacing.s3)
                                .frame(minHeight: 44)
                                .overlay(
                                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                                        .strokeBorder(ink.border, lineWidth: 1)
                                )
                                .pointerHighlight(cornerRadius: Radii.lg)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Previous story: \(previous.headline)")
                        .accessibilityIdentifier("storyPrev")
                    }
                    Spacer(minLength: Spacing.s2)
                    if let next {
                        Button {
                            onStep(next.id, true)
                        } label: {
                            Text("Next: \(Self.short(next.headline)) →")
                                .scaledFont(12, weight: .bold, relativeTo: .caption)
                                .foregroundStyle(ink.primary)
                                .lineLimit(1)
                                .padding(.horizontal, Spacing.s3)
                                .frame(minHeight: 44)
                                .background(ink.surfaceRaised, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                                        .strokeBorder(ink.border, lineWidth: 1)
                                )
                                .pointerLift(cornerRadius: Radii.lg)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Next story: \(next.headline)")
                        .accessibilityIdentifier("storyNext")
                    }
                }
            }
        }
    }

    /// The first 38 characters of a headline, then "…".
    static func short(_ headline: String) -> String {
        headline.count > 38 ? String(headline.prefix(38)).trimmingCharacters(in: .whitespaces) + "…" : headline
    }

    /// A sideways swipe: left for the next story, right for the previous one (not from the screen's edge, which is
    /// the system's Back).
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 24, coordinateSpace: .global)
            .onEnded { value in
                let dx = value.translation.width
                let dy = value.translation.height
                guard abs(dx) > 90, abs(dx) > abs(dy) * 1.8, !heroFrame.rect.contains(value.startLocation) else { return }
                let (previous, next) = neighbours
                if dx < 0, let next {
                    onStep(next.id, true)
                } else if dx > 0, value.startLocation.x > 40, let previous {
                    onStep(previous.id, false)
                }
            }
    }

    @ViewBuilder private var toast: some View {
        if let message = reader.toast ?? reader.talk?.toastMessage {
            ToastView(message: ToastMessage(text: message, kind: .neutral))
                .padding(.bottom, Spacing.s6)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: message, minimum: 2) {
                    reader.toast = nil
                    reader.talk?.toastMessage = nil
                }
        }
    }
}

// MARK: - The side column

private extension StoryReaderPage {
    var room: StoryAsideRoom? {
        hasAside ? StoryAsideRoom(width: width, hinge: hinge, typeSize: typeSize) : nil
    }

    /// The side column now: where it has room, but as it was while something opened from the page is over it.
    func aside(where room: StoryAsideRoom?) -> StoryAsideRoom? {
        guard let asideStood, asideStood != (room != nil), StoryAsideRoom.isCovered(in: sceneID) else { return room }
        return asideStood ? .squeezed(into: width) : nil
    }

    /// Four key facts in a row only where the story's own column holds them: beside its sources and replies it has a
    /// part of the reader's width.
    var style: StoryReaderStyle {
        let aside = aside(where: room)
        let column = width - (aside.map { $0.width + $0.gap } ?? 0)
        let wide = readerStyle.wide && (width == 0 || column >= 560)
        return StoryReaderStyle(paper: readerStyle.paper, bodySize: readerStyle.bodySize, wide: wide, sourcesBeside: aside != nil)
    }

    /// The parts that stand in the side column where there is one.
    static let asideParts: Set<String> = ["sources", "talk"]

    /// Keeps where the page was read to.
    func keepPlace(_ part: String?, beside: Bool) {
        if let part, Self.asideParts.contains(part) {
            reader.asidePlace = part
            reader.readAsideLast = true
        } else if !beside || part != reader.scrollPlace {
            reader.scrollPlace = part
            reader.readAsideLast = false
        }
        if let part, part != "hero", part != "headline" { magazine.readerEngaged() }
    }

    func keepAsidePlace(_ part: String?) {
        guard let part, part != reader.asidePlace else { return }
        reader.asidePlace = part
        reader.readAsideLast = true
        magazine.readerEngaged()
    }

    /// A page made anew, or its side column came or went: each column goes to its place, the one column to the place
    /// that was read last.
    func goToPlace(beside: Bool) {
        if beside {
            if reader.scrollPlace == nil, let part = topPart, Self.asideParts.contains(part) {
                // Only the replies were read so far: the words start at their top.
                reader.scrollPlace = reader.hero == nil ? "headline" : "hero"
            }
            if let place = reader.scrollPlace { topPart = place }
            if let place = reader.asidePlace { asidePart = place }
        } else if let place = reader.readAsideLast ? reader.asidePlace : reader.scrollPlace {
            topPart = place
        }
    }
}

/// The topic pill with the read time and times, the serif headline, the dek, the rights badge and, on a sensitive
/// story, "Mute <topic>".
struct StoryHeadlineBlock: View {
    let story: AroundYouStoryCardDTO
    let brief: AroundYouBriefDTO?
    let style: StoryReaderStyle
    /// The story's topic can be muted (politics, crime, sports): a sensitive story about another topic offers no mute.
    let canMute: Bool
    let onMute: @MainActor () -> Void

    var body: some View {
        let ink = style.ink
        VStack(alignment: .leading, spacing: Spacing.s3) {
            MagazineFlow(spacing: Spacing.s2) {
                Text(story.topicText)
                    .scaledFont(12, weight: .semibold, relativeTo: .caption)
                    .foregroundStyle(story.isSensitive ? ink.amber : ink.primary)
                    .padding(.horizontal, Spacing.s2 + 2)
                    .padding(.vertical, 2)
                    .background(story.isSensitive ? ink.amberTint : ink.primaryTint, in: Capsule())
                ForEach(Array(metaParts.enumerated()), id: \.offset) { index, part in
                    // "2 min brief · Published 8:15 AM · Updated 18m ago", each part wrapping as a whole.
                    (Text(index == 0 ? "" : "· ").foregroundStyle(ink.textMuted)
                        + Text(part).foregroundStyle(part.hasPrefix("Updated") ? ink.primary : ink.textMuted))
                        .scaledFont(12, weight: .semibold, relativeTo: .caption)
                        .padding(.vertical, 2)
                }
            }
            Text(story.headline)
                .scaledFont(style.wide ? 30 : 26, weight: .bold, design: .serif, relativeTo: .title)
                .foregroundStyle(ink.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("storyHeadline")
            if let dek = story.dek, !dek.isEmpty {
                Text(dek)
                    .scaledFont(15, relativeTo: .subheadline)
                    .lineSpacing(4)
                    .foregroundStyle(ink.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Rectangle().fill(ink.borderSubtle).frame(height: 1)
                HStack(alignment: .firstTextBaseline) {
                    if let badge = story.rightsBadge, !badge.isEmpty {
                        Text(badge)
                            .scaledFont(12, relativeTo: .caption)
                            .foregroundStyle(ink.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: Spacing.s2)
                    if story.isSensitive, canMute {
                        Button("Mute \(story.topicText)", action: onMute)
                            .scaledFont(12, weight: .semibold, relativeTo: .caption)
                            .underline()
                            .foregroundStyle(ink.textSecondary)
                            .frame(minHeight: 44)
                            .accessibilityHint("Hides \(story.topicText) stories in Around you and your briefings.")
                            .accessibilityIdentifier("storyMuteTopic")
                    }
                }
            }
        }
    }

    /// "2 min brief", "Published 8:15 AM", "Updated 18m ago".
    private var metaParts: [String] {
        var parts: [String] = []
        if let minutes = brief?.readMinutes ?? story.readMinutes, minutes > 0 { parts.append("\(minutes) min brief") }
        if let published = MagazineTime.published(story.publishedAt) { parts.append(published) }
        if let updatedAt = story.updatedAt, updatedAt != story.publishedAt,
           let updated = MagazineTime.updated(story), !updated.hasSuffix("just now") || parts.isEmpty {
            parts.append(updated)
        }
        return parts
    }
}

/// Where the reader's hero is on screen, read by the page's sideways swipe; a plain box, so updating it as the page
/// scrolls doesn't redraw anything.
final class StoryHeroFrame {
    var rect: CGRect = .null
}
