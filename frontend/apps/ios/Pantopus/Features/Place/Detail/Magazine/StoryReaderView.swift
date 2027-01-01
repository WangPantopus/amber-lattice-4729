//
//  StoryReaderView.swift
//  Pantopus
//
//  The Story Reader (Around you Magazine, approved design 2026-12-02): a
//  story as an editorial page on the paper the person picked. Its chrome
//  (← Edition, "Topic · Town", Aa, Save, Share), the hero, the topic pill
//  with the read time and times, the serif headline (it grows with Dynamic
//  Type), the dek, the rights badge, the Pantopus Brief (or its shimmer while
//  it is written), the sources, "Locals talking", and Prev / Next. On a phone
//  a sideways swipe steps to the next or previous story too.
//

import SwiftUI
import UIKit

/// Which story the reader shows: the magazine's open one. Pushed on a phone; beside the magazine where two pages fit.
struct StoryReaderScreen: View {
    let magazine: AroundYouMagazineModel
    let showsBack: Bool
    let onBack: @MainActor () -> Void
    /// Which way the last step went: the new story slides in from that side.
    @State private var forward = true

    var body: some View {
        ZStack {
            if let storyId = magazine.openedStoryId {
                StoryReaderView(
                    reader: magazine.reader(for: storyId),
                    magazine: magazine,
                    showsBack: showsBack,
                    onBack: onBack,
                    onStep: step
                )
                .id(storyId)
                .transition(.asymmetric(
                    insertion: .move(edge: forward ? .trailing : .leading),
                    removal: .move(edge: forward ? .leading : .trailing)
                ))
            } else {
                StoryReaderPlaceholder()
            }
        }
        // Keeps a sliding story inside its page, while the paper still runs under the status bar and the tab bar.
        .mask(Rectangle().ignoresSafeArea())
    }

    /// Prev or Next: the story before or after this one in the list it was opened from.
    private func step(to storyId: String, forward isForward: Bool) {
        forward = isForward
        withAnimation(.easeInOut(duration: 0.28)) {
            magazine.open(storyId: storyId, in: magazine.readingOrder)
        }
    }
}

/// The page beside the magazine before a story is picked.
struct StoryReaderPlaceholder: View {
    var body: some View {
        VStack(spacing: Spacing.s3) {
            Icon(.fileText, size: 28, color: Theme.Color.appTextMuted)
            Text("Pick a story to read its brief here.")
                .scaledFont(14, weight: .semibold, relativeTo: .subheadline)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
        }
        .padding(Spacing.s8)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("storyReaderPlaceholder")
    }
}

struct StoryReaderView: View {
    let reader: StoryReaderModel
    let magazine: AroundYouMagazineModel
    let showsBack: Bool
    let onBack: @MainActor () -> Void
    let onStep: @MainActor (String, Bool) -> Void
    @AppStorage(StoryReaderSettings.paperKey) private var paperRaw = ""
    @AppStorage(StoryReaderSettings.sizeKey) private var textSize = 16.0
    @Environment(\.colorScheme) private var appScheme
    @Environment(\.storyFromChat) private var fromChat
    @ScaledMetric(relativeTo: .body) private var typeScale: CGFloat = 100
    @State private var showsAa = false
    @State private var sharing = false
    @State private var calendarDenied: MagazineCalendarEvent?
    @State private var width: CGFloat = 0
    /// The room the chrome's words need at this text size; in a narrower reader its buttons show only their icons.
    @ScaledMetric(relativeTo: .caption) private var chromeWordsWidth: CGFloat = 360

    var body: some View {
        let paper = ReaderPaper(rawValue: paperRaw) ?? .following(appScheme)
        let style = StoryReaderStyle(paper: paper, bodySize: CGFloat(textSize) * typeScale / 100, wide: width >= 560)
        VStack(spacing: 0) {
            chrome(style)
            content(style)
        }
        .background(paper.ink.surface.ignoresSafeArea())
        .environment(\.colorScheme, paper.colorScheme)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .sheet(item: Binding { reader.openedLink } set: { reader.openedLink = $0 }) { link in
            // A web page: page-sized on an iPad, not a narrow form.
            SafariPage(url: link.url).ignoresSafeArea().presentationSizingPageOnIPad()
        }
        .modifier(MagazineCalendarFlow(deniedEvent: $calendarDenied))
        .modifier(StoryReaderTalkSurfaces(talk: reader.talk))
        .onAppear { reader.start() }
        .accessibilityIdentifier("storyReader")
    }

    // MARK: - Chrome

    private func chrome(_ style: StoryReaderStyle) -> some View {
        let ink = style.ink
        let compact = width > 0 && width < chromeWordsWidth
        return HStack(spacing: Spacing.s2) {
            if showsBack {
                chromeButton(ink: ink, named: backWords, identifier: "storyReader.back", action: onBack) {
                    HStack(spacing: Spacing.s1) {
                        Icon(.arrowLeft, size: 14, color: ink.text)
                        if !compact {
                            Text(fromChat ? "Back" : "Edition").scaledFont(12, weight: .bold, relativeTo: .caption)
                        }
                    }
                }
            }
            Text(chromeTitle)
                .scaledFont(12, weight: .semibold, relativeTo: .caption)
                .foregroundStyle(ink.textSecondary)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
            chromeButton(ink: ink, named: "Text and paper", identifier: "storyReaderAaButton", selected: showsAa) {
                showsAa.toggle()
            } label: {
                Text("Aa").scaledFont(13, weight: .bold, relativeTo: .footnote)
            }
            .popover(isPresented: $showsAa, arrowEdge: .top) {
                StoryReaderAaPanel(followedScheme: appScheme)
                    .frame(minWidth: 320, idealWidth: 360)
                    .presentationCompactAdaptation(.sheet)
                    // Only where the popover becomes a sheet (a phone).
                    // swiftlint:disable:next raw_presentation_detents
                    .presentationDetents([.height(240), .medium])
            }
            if let talk = reader.talk {
                let saved = talk.isSaved
                chromeButton(ink: ink, named: saved ? "Saved. Remove from Saved" : "Save", identifier: "storyReaderSave") {
                    Task { await talk.toggleSave() }
                } label: {
                    HStack(spacing: Spacing.s1) {
                        Icon(saved ? .starFill : .star, size: 13, color: saved ? ink.primary : ink.textSecondary)
                        if !compact {
                            Text(saved ? "Saved" : "Save").scaledFont(12, weight: .semibold, relativeTo: .caption)
                        }
                    }
                    .foregroundStyle(saved ? ink.primary : ink.textSecondary)
                }
            }
            if let share = shareURL {
                chromeButton(ink: ink, named: "Share this story", identifier: "storyReaderShare") {
                    sharing = true
                } label: {
                    Group {
                        if compact {
                            Icon(.share, size: 14, color: ink.textSecondary)
                        } else {
                            Text("Share").scaledFont(12, weight: .semibold, relativeTo: .caption)
                        }
                    }
                    .foregroundStyle(ink.textSecondary)
                }
                // The share sheet comes from the button itself: on an iPad its popover points at Share.
                .background(StoryShareAnchor(url: share, isPresented: $sharing))
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .background(ink.surface)
        .overlay(alignment: .bottom) { Rectangle().fill(ink.border).frame(height: 1) }
    }

    private func chromeButton(
        ink: ReaderInk,
        named label: String,
        identifier: String,
        selected: Bool = false,
        action: @escaping () -> Void,
        @ViewBuilder label content: () -> some View
    ) -> some View {
        Button(action: action) {
            content()
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
                .foregroundStyle(ink.text)
                .modifier(StoryChromeButtonShape(ink: ink, selected: selected))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }

    /// "Politics & gov · Vancouver, WA".
    private var chromeTitle: String {
        guard let story = reader.story else { return "" }
        return [story.topicText, story.placeLabel].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var shareURL: URL? {
        ExternalLink.webURL(reader.story?.shareURL) ?? reader.talk?.shareURL
    }

    // MARK: - Content

    @ViewBuilder
    private func content(_ style: StoryReaderStyle) -> some View {
        switch reader.phase {
        case .loading:
            StoryReaderSkeleton(ink: style.ink)
        case .notFound:
            StoryReaderMessage(
                ink: style.ink,
                title: "This story isn't available",
                message: "It may have been removed. The rest of your edition is still here.",
                action: backAction
            )
        case let .failed(message):
            StoryReaderMessage(ink: style.ink, title: "Couldn't open this story", message: message) {
                Task { await reader.refresh() }
            }
        case .loaded:
            if let story = reader.story {
                StoryReaderPage(
                    reader: reader,
                    magazine: magazine,
                    story: story,
                    readerStyle: style,
                    swipes: showsBack,
                    onStep: onStep,
                    onOpenLink: openLink,
                    onAddToCalendar: addToCalendar,
                    onMuted: mutedTopic
                )
            }
        }
    }

    /// "Back to the edition" under a story that is gone, where the reader was pushed.
    private var backAction: (String, @MainActor () -> Void)? {
        guard showsBack else { return nil }
        let back: @MainActor () -> Void = onBack
        return (backWords, back)
    }

    private var backWords: String {
        fromChat ? "Back" : "Back to the edition"
    }

    private func openLink(_ url: URL) {
        reader.openedLink = MagazineLink(url: url)
    }

    /// "Mute <topic>" on a sensitive story: the topic is muted and the reader goes back to the edition.
    private func mutedTopic() {
        reader.muteTopic()
        if showsBack { onBack() } else { magazine.closeStory() }
    }

    private func addToCalendar(_ action: AroundYouActionItemDTO, story: AroundYouStoryCardDTO) {
        let id = "story_\(story.id)"
        guard let event = MagazineCalendarEvent(id: id, action: action, storyURL: story.shareURL) else { return }
        Task {
            switch await MagazineCalendar.add(event) {
            case .added:
                magazine.markAddedToCalendar(id)
                reader.toast = "Added to your calendar."
            case .denied:
                calendarDenied = event
            case .failed:
                reader.toast = "Couldn't add it to your calendar. Try again."
            }
        }
    }
}

/// A chrome button's outline: a small rounded box, tinted while its panel is open.
private struct StoryChromeButtonShape: ViewModifier {
    let ink: ReaderInk
    let selected: Bool

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, Spacing.s2 + 2)
            .frame(minHeight: 32)
            .background(selected ? ink.primaryTint : Color.clear, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(selected ? ink.primary : ink.border, lineWidth: 1)
            )
            .pointerHighlight(cornerRadius: Radii.md)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
    }
}

/// The repost chooser and the "Repost with your words" composer of the story's post, presented by the reader.
private struct StoryReaderTalkSurfaces: ViewModifier {
    let talk: PulsePostDetailViewModel?

    func body(content: Content) -> some View {
        if let talk {
            content.modifier(PulsePostDetailRepostSurfaces(viewModel: talk))
        } else {
            content
        }
    }
}

/// The reader's placeholder while the story is read (a story opened from a link, with no card to show first). Where the
/// page will have the sources and the replies beside the story, so has this.
private struct StoryReaderSkeleton: View {
    let ink: ReaderInk
    @State private var width: CGFloat = 0
    @State private var hinge: PlaceHinge?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let aside = StoryAsideRoom(width: width, hinge: hinge, typeSize: typeSize)
        HStack(spacing: aside?.gap ?? 0) {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Shimmer(height: 180, cornerRadius: Radii.xl)
                Shimmer(width: 140, height: 14, cornerRadius: Radii.xs)
                Shimmer(height: 26, cornerRadius: Radii.sm)
                Shimmer(height: 26, cornerRadius: Radii.sm).padding(.trailing, Spacing.s16)
                Shimmer(height: 14, cornerRadius: Radii.xs)
                Shimmer(height: 14, cornerRadius: Radii.xs).padding(.trailing, Spacing.s10)
            }
            .padding(Spacing.s5)
            .frame(maxWidth: 680, maxHeight: .infinity, alignment: .top)
            .frame(maxWidth: .infinity)
            if let aside {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    Shimmer(width: 120, height: 14, cornerRadius: Radii.xs)
                    Shimmer(height: 96, cornerRadius: Radii.lg)
                    Shimmer(height: 140, cornerRadius: Radii.lg)
                }
                .padding(Spacing.s5)
                .frame(maxHeight: .infinity, alignment: .top)
                .frame(width: aside.width)
                .overlay(alignment: .leading) { Rectangle().fill(ink.border).frame(width: 1) }
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .readsPlaceHinge($hinge)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading the story")
    }
}

/// A story that can't be shown: why, and what to do.
private struct StoryReaderMessage: View {
    let ink: ReaderInk
    let title: String
    let message: String
    var action: (String, @MainActor () -> Void)?

    init(ink: ReaderInk, title: String, message: String, action: (String, @MainActor () -> Void)? = nil) {
        self.ink = ink
        self.title = title
        self.message = message
        self.action = action
    }

    init(ink: ReaderInk, title: String, message: String, retry: @escaping @MainActor () -> Void) {
        self.init(ink: ink, title: title, message: message, action: ("Try again", retry))
    }

    var body: some View {
        VStack(spacing: Spacing.s2) {
            Text(title)
                .scaledFont(17, weight: .bold, relativeTo: .headline)
                .foregroundStyle(ink.text)
            Text(message)
                .scaledFont(14, relativeTo: .subheadline)
                .foregroundStyle(ink.textSecondary)
                .multilineTextAlignment(.center)
            if let action {
                Button(action.0, action: action.1)
                    .scaledFont(14, weight: .semibold, relativeTo: .subheadline)
                    .foregroundStyle(ink.primary)
                    .frame(minHeight: 44)
            }
        }
        .padding(Spacing.s8)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storyReaderMessage")
    }
}

/// The system share sheet for a story, shown from the Share button's own place: on an iPad its popover points at the
/// button (SwiftUI's `ShareLink` pointed it at the whole page beside the magazine); on a phone it is the usual sheet.
private struct StoryShareAnchor: UIViewRepresentable {
    let url: URL
    @Binding var isPresented: Bool

    func makeUIView(context _: Context) -> UIView {
        let view = UIView()
        view.backgroundColor = .clear
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ view: UIView, context _: Context) {
        guard isPresented else { return }
        let url = url
        let presented = $isPresented
        Task { @MainActor in
            // Once, however many updates asked before this ran.
            guard presented.wrappedValue else { return }
            presented.wrappedValue = false
            guard var presenter = view.window?.rootViewController else { return }
            while let shown = presenter.presentedViewController, !shown.isBeingDismissed {
                presenter = shown
            }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = view
            sheet.popoverPresentationController?.sourceRect = view.bounds
            presenter.present(sheet, animated: true)
        }
    }
}

/// The page beside the magazine (the open iPhone Duo held sideways, an iPad window wide enough for two pages): the
/// open story in the reader, or where to tap before one is picked.
struct StoryReaderColumn: View {
    let magazine: AroundYouMagazineModel

    var body: some View {
        StoryReaderScreen(magazine: magazine, showsBack: false) { magazine.closeStory() }
            // Made once more when the reply box lost its keyboard in a fold (`giveKeyboardAgainIfLost`).
            .id(magazine.readerScreen)
            .overlay(alignment: .leading) {
                Rectangle().fill(Theme.Color.appBorder).frame(width: 1).ignoresSafeArea()
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("aroundYouReaderColumn")
    }
}
