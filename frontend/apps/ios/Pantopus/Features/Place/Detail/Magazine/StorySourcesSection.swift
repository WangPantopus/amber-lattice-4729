//
//  StorySourcesSection.swift
//  Pantopus
//
//  "Sources & Further Reading" in the Story Reader: each source with its
//  citation number, outlet, access (Official · Free, Free, Subscription),
//  time, original title and, only here, the outlet's thumbnail. A tap opens
//  the original story in Safari's view over the app; ⋯ says a source is not
//  local, low quality or a broken link. A `[n]` tapped in the brief scrolls
//  here and the source's card flashes.
//

import SafariServices
import SwiftUI

struct StorySourcesSection: View {
    let sources: [AroundYouStorySourceDTO]
    let style: StoryReaderStyle
    let reported: Set<String>
    /// The source a citation was tapped for, and how many taps there were (each flashes it again).
    let cited: Int?
    let citeCount: Int
    let onOpen: @MainActor (URL) -> Void
    let onReport: @MainActor (AroundYouStorySourceDTO, String) -> Void

    var body: some View {
        let ink = style.ink
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Rectangle().fill(ink.border).frame(height: 1)
            // Side by side where it fits; the note goes under the heading on a narrow reader.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    heading(ink)
                    Spacer(minLength: Spacing.s2)
                    note(ink)
                }
                VStack(alignment: .leading, spacing: 2) {
                    heading(ink)
                    note(ink)
                }
            }
            VStack(spacing: Spacing.s2) {
                ForEach(sources) { source in
                    StorySourceCard(
                        source: source,
                        ink: ink,
                        reported: reported.contains(source.id),
                        flashCount: cited == source.citationIndex ? citeCount : 0,
                        onOpen: onOpen,
                        onReport: onReport
                    )
                    .id(StorySourcesSection.anchor(source.citationIndex))
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("storySources")
    }

    private func heading(_ ink: ReaderInk) -> some View {
        Text("Sources & Further Reading (\(sources.count))".uppercased())
            .scaledFont(12, weight: .heavy, relativeTo: .caption)
            .kerning(0.6)
            .foregroundStyle(ink.textSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
    }

    private func note(_ ink: ReaderInk) -> some View {
        Text("Opens original reporting")
            .scaledFont(11, relativeTo: .caption2)
            .foregroundStyle(ink.textMuted)
    }

    /// The scroll anchor of the source cited as `[index]`.
    static func anchor(_ index: Int) -> String {
        "storySource-\(index)"
    }
}

private struct StorySourceCard: View {
    let source: AroundYouStorySourceDTO
    let ink: ReaderInk
    let reported: Bool
    /// Changes each time a citation of this source is tapped: the card flashes.
    let flashCount: Int
    let onOpen: @MainActor (URL) -> Void
    let onReport: @MainActor (AroundYouStorySourceDTO, String) -> Void
    @State private var flashing = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The original story's address, only as a web page: without one the card shows its words and opens nothing.
    private var link: URL? {
        ExternalLink.webURL(source.originalURL)
    }

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Button(action: open) {
                HStack(spacing: Spacing.s3) {
                    Text("[\(source.citationIndex)]")
                        .scaledFont(11, weight: .bold, relativeTo: .caption2)
                        .foregroundStyle(ink.primary)
                        .frame(minWidth: 26, minHeight: 26)
                        .background(ink.primaryTintStrong, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        MagazineFlow(spacing: Spacing.s1 + 2) {
                            Text(source.outletName)
                                .scaledFont(12, weight: .bold, relativeTo: .caption)
                                .foregroundStyle(ink.text)
                            accessBadge
                            if let time = MagazineTime.ago(source.publishedAt) {
                                Text("· \(time)")
                                    .scaledFont(11, relativeTo: .caption2)
                                    .foregroundStyle(ink.textMuted)
                                    .lineLimit(1)
                            }
                        }
                        if let title = source.originalTitle, !title.isEmpty {
                            Text(title)
                                .scaledFont(12, relativeTo: .caption)
                                .foregroundStyle(ink.textSecondary)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if let thumb = ExternalLink.webURL(source.thumbnailURL) {
                        CachedAsyncImage(url: thumb, maxPixelSize: 160) { phase in
                            if case let .success(image) = phase {
                                image.resizable().scaledToFill()
                            } else {
                                ink.surfaceSunken
                            }
                        }
                        .frame(width: 44, height: 44)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .accessibilityHidden(true)
                    }
                    if link != nil {
                        Text("↗")
                            .scaledFont(13, weight: .bold, relativeTo: .footnote)
                            .foregroundStyle(ink.primary)
                            .accessibilityHidden(true)
                    }
                }
                .contentShape(Rectangle())
                .pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .disabled(link == nil)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(accessibilityText)
            .accessibilityHint(link == nil ? "" : "Opens the original story.")
            .accessibilityIdentifier("storySource_\(source.citationIndex)")
            menu
        }
        .padding(.leading, Spacing.s3)
        .padding(.vertical, Spacing.s2 + 2)
        .background(ink.surfaceRaised, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(flashing ? ink.primary : ink.border, lineWidth: flashing ? 2 : 1)
        )
        .shadow(color: flashing ? ink.primary.opacity(0.45) : .clear, radius: flashing ? 8 : 0)
        .onChange(of: flashCount) { _, count in
            guard count > 0 else { return }
            flash()
        }
    }

    private var menu: some View {
        Menu {
            if reported {
                Text("Thanks, sent")
            } else {
                Button("Not local") { onReport(source, "not_local") }
                Button("Low quality") { onReport(source, "low_quality") }
                Button("Broken link") { onReport(source, "broken_link") }
            }
        } label: {
            Icon(.moreHorizontal, size: 16, color: ink.textMuted)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.md)
        }
        .accessibilityLabel("More about \(source.outletName)")
        .accessibilityHint("Report a source that isn't local, is low quality or has a broken link.")
        .accessibilityIdentifier("storySourceMenu_\(source.citationIndex)")
    }

    private var accessBadge: some View {
        let (fill, text): (Color, Color) = switch source.access {
        case "official": (ink.emeraldTint, ink.emerald)
        case "subscription": (ink.surfaceSunken, ink.textSecondary)
        default: (ink.primaryTint, ink.primary)
        }
        return Text(MagazineAccess.label(source.access))
            .scaledFont(10, weight: .bold, relativeTo: .caption2)
            .foregroundStyle(text)
            .lineLimit(1)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 1)
            .background(fill, in: Capsule())
    }

    private var accessibilityText: String {
        let parts = [
            "Source \(source.citationIndex)", source.outletName, MagazineAccess.label(source.access),
            MagazineTime.ago(source.publishedAt), source.originalTitle
        ]
        return parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    private func open() {
        guard let link else { return }
        onOpen(link)
    }

    /// Two pulses of the border, as the design's citation flash (one steady highlight with Reduce Motion on).
    private func flash() {
        Task { @MainActor in
            let rounds = reduceMotion ? 1 : 2
            for _ in 0..<rounds {
                withAnimation(.easeOut(duration: 0.25)) { flashing = true }
                try? await Task.sleep(for: .milliseconds(reduceMotion ? 1200 : 550))
                withAnimation(.easeIn(duration: 0.3)) { flashing = false }
                try? await Task.sleep(for: .milliseconds(300))
            }
        }
    }
}

/// A web page in Safari's view over the app (a story's source, an official page).
struct MagazineSafari: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context _: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }

    func updateUIViewController(_: SFSafariViewController, context _: Context) {}
}
