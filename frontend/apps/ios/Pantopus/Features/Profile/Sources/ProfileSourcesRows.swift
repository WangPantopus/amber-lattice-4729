//
//  ProfileSourcesRows.swift
//  Pantopus
//
//  The row-shaped blocks of the profile with sources: the shelf, plain link
//  rows (Posts in Pulse, Moments) and "shows more to people closer", and the
//  tile row they share (the boards' `.row` with its `.tile`). Doors are in
//  ProfileDoorsCards.swift.
//

import SwiftUI

/// The square icon at the start of a row (the boards' `.tile`).
struct ProfileTile {
    enum Tint {
        case home, work, me, plain
    }

    let icon: PantopusIcon
    let tint: Tint

    var background: Color {
        switch tint {
        case .home: Theme.Color.homeBg
        case .work: Theme.Color.businessBg
        case .me: Theme.Color.personalBg
        case .plain: Theme.Color.appSurfaceSunken
        }
    }

    var foreground: Color {
        switch tint {
        case .home: Theme.Color.home
        case .work: Theme.Color.business
        case .me: Theme.Color.personal
        case .plain: Theme.Color.appTextStrong
        }
    }
}

/// A row of a card: an optional tile, a title and detail, and a chevron when it opens something.
struct ProfileTileRow: View {
    var tile: ProfileTile?
    let title: String
    var detail: String?
    var action: (() -> Void)?

    var body: some View {
        if let action {
            Button(action: action) { row(chevron: true) }
                .buttonStyle(.plain)
                .pointerRowHover()
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isButton)
        } else {
            row(chevron: false).accessibilityElement(children: .combine)
        }
    }

    private func row(chevron: Bool) -> some View {
        HStack(spacing: Spacing.s3) {
            if let tile {
                Icon(tile.icon, size: 18, color: tile.foreground)
                    .frame(width: 36, height: 36)
                    .background(tile.background, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(title)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if let detail {
                    Text(detail)
                        .scaledFont(12)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if chevron {
                Icon(.chevronRight, size: 18, color: Theme.Color.appTextMuted)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}

struct ProfileRowDivider: View {
    var inset: CGFloat = Spacing.s4

    var body: some View {
        Rectangle()
            .fill(Theme.Color.appBorderSubtle)
            .frame(height: 1)
            .padding(.leading, inset)
            .accessibilityHidden(true)
    }
}

// MARK: - shelf

/// "On Maria's shelf" (board 1). The owner always gets it: empty, it offers "Add to your shelf"; else "Change"
/// opens their shelf (P3.1).
struct ProfileShelfBlock: View {
    let title: String?
    let objects: [ProfileShelfObjectDTO]
    /// The owner's own page: open the shelf editor.
    var onEdit: (() -> Void)?

    @Environment(\.dynamicTypeSize) private var typeSize
    /// How wide the shelf is, once it's laid out.
    @State private var captionsWidth: CGFloat = 0

    var body: some View {
        if objects.isEmpty {
            if let onEdit {
                ProfileBlockCard {
                    VStack(alignment: .leading, spacing: Spacing.s3) {
                        if let title { ProfileBlockTitle(title: title) }
                        Text("Put up to five things on your shelf, each a picture and a few words.")
                            .scaledFont(15)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                        GhostButton(title: "Add to your shelf") { onEdit() }
                            .accessibilityIdentifier("profileShelfAddFirst")
                    }
                }
            }
        } else {
            filled
        }
    }

    private var filled: some View {
        ProfileBlockCard {
            VStack(alignment: .leading, spacing: 10) {
                if title != nil || onEdit != nil {
                    HStack(alignment: .firstTextBaseline) {
                        if let title { ProfileBlockTitle(title: title) }
                        Spacer(minLength: Spacing.s2)
                        if let onEdit {
                            Button(action: onEdit) {
                                Text("Change")
                                    .scaledFont(13, weight: .semibold)
                                    .foregroundStyle(Theme.Color.primaryInk)
                                    .frame(minWidth: 44, minHeight: 44)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .pointerHighlightsWords()
                            .accessibilityLabel("Change your shelf")
                            .accessibilityIdentifier("profileShelfChange")
                        }
                    }
                    .padding(.vertical, onEdit == nil ? 0 : -12)
                }
                if let captionSize {
                    shelf(captionSize: captionSize)
                } else {
                    // Five captions side by side break mid-word in larger text or a narrow column: one object a row.
                    ForEach(Array(objects.enumerated()), id: \.element.id) { index, object in
                        HStack(spacing: Spacing.s3) {
                            picture(object)
                                .frame(width: 64, height: 64)
                                .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                caption(object, ink: inks[index], size: plainCaptionSize)
                                if oneInk == nil { inkWord(inks[index]) }
                            }
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                // The web's HowLine: where the captions come from, once, when every object has the same ink.
                if let oneInk {
                    HStack(spacing: 6) {
                        ProfileInkGlyph(ink: oneInk)
                        Text(oneInk.word)
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { captionsWidth = $0 }
        }
    }

    private func shelf(captionSize: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            // The things stand on the board.
            VStack(spacing: Spacing.s0) {
                HStack(alignment: .bottom, spacing: 4) {
                    ForEach(objects) { object in
                        picture(object)
                            .frame(maxWidth: .infinity, maxHeight: 96, alignment: .bottom)
                            .accessibilityLabel(object.caption)
                    }
                }
                .frame(height: 96, alignment: .bottom)
                RoundedRectangle(cornerRadius: 3)
                    .fill(Theme.Color.warmAmber.opacity(0.55))
                    .frame(height: 9)
                    .accessibilityHidden(true)
            }
            // Each caption in its ink, as the web's LineText draws it (the server sends Said: the person's own words).
            HStack(alignment: .top, spacing: 4) {
                ForEach(Array(objects.enumerated()), id: \.element.id) { index, object in
                    VStack(spacing: Spacing.s1) {
                        caption(object, ink: inks[index], size: captionSize)
                            .multilineTextAlignment(.center)
                        if oneInk == nil { inkWord(inks[index]) }
                    }
                    .frame(maxWidth: .infinity)
                    .accessibilityHidden(true)
                }
            }
        }
    }

    /// A caption's 12, grown with the reader's text size, in points on the screen.
    private var plainCaptionSize: CGFloat {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
        return UIFontMetrics(forTextStyle: .caption1).scaledValue(for: 12, compatibleWith: traits)
    }

    /// One size for the whole shelf, small enough that its longest word stays in one piece; nil when that's under 10, or
    /// in larger text, and each object has a row of its own. Set as it is: `scaledFont` grows a smaller size by another
    /// system style, past what's measured here.
    private var captionSize: CGFloat? {
        guard typeSize < .xxLarge else { return nil }
        var size = plainCaptionSize
        guard captionsWidth > 0 else { return size }
        let place = (captionsWidth - 4 * CGFloat(objects.count - 1)) / CGFloat(objects.count) - 1
        // Measured again at each smaller size: the serif is drawn wider for its size as it shrinks.
        for _ in 0..<3 {
            let longest = longestWord(at: size)
            guard longest > place else { break }
            size *= place / longest
        }
        return size < 10 ? nil : size
    }

    /// How wide the captions' longest word is at this size.
    private func longestWord(at size: CGFloat) -> CGFloat {
        let plain = UIFont.systemFont(ofSize: size)
        let italic = plain.fontDescriptor.withDesign(.serif)?.withSymbolicTraits(.traitItalic)
        let serif = UIFont(descriptor: italic ?? plain.fontDescriptor, size: size)
        let widths = zip(objects, inks).flatMap { object, ink in
            object.caption.split(separator: " ").map { word in
                (String(word) as NSString).size(withAttributes: [.font: ink == .said ? serif : plain]).width
            }
        }
        return widths.max() ?? 0
    }

    /// Each object's ink, and the one ink when they all share it (then it is written once, under the shelf).
    private var inks: [ProfileInk] {
        objects.map { ProfileInk(serverValue: $0.ink) }
    }

    private var oneInk: ProfileInk? {
        inks.allSatisfy { $0 == inks.first } ? inks.first : nil
    }

    /// A caption in its ink: a Said one in the person's serif, anything else plainly.
    @ViewBuilder
    private func caption(_ object: ProfileShelfObjectDTO, ink: ProfileInk, size: CGFloat) -> some View {
        if ink == .said {
            Text(object.caption)
                .font(.system(size: size, design: .serif).italic())
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
        } else {
            Text(object.caption)
                .font(.system(size: size))
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// Under each caption when the inks differ: "Said", "Seen" or "Signed".
    private func inkWord(_ ink: ProfileInk) -> some View {
        Text(ink.word)
            .scaledFont(11)
            .foregroundStyle(Theme.Color.appTextMuted)
    }

    private func picture(_ object: ProfileShelfObjectDTO) -> some View {
        CachedAsyncImage(url: object.pictureURL.flatMap(URL.init(string:))) { phase in
            if let image = phase.image {
                image.resizable().scaledToFit()
            } else {
                Color.clear
            }
        }
    }
}

// MARK: - rows

struct ProfileRowsBlock: View {
    let rows: [ProfilePageRowDTO]
    let context: ProfileBlockContext

    var body: some View {
        ProfileBlockCard(padded: false) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                if index > 0 { ProfileRowDivider(inset: 0) }
                ProfileTileRow(
                    title: row.title,
                    detail: row.detail,
                    action: row.link.map { link in { context.openLink(link) } }
                )
                .accessibilityIdentifier("profileRow_\(row.key)")
            }
        }
    }
}

// MARK: - more_closer

struct ProfileMoreCloserBlock: View {
    let title: String
    let text: String
    let onConnect: (() -> Void)?

    var body: some View {
        ProfileBlockCard {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(.users, size: 18, color: Theme.Color.appTextStrong)
                    .frame(width: 36, height: 36)
                    .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                VStack(alignment: .leading, spacing: 6) {
                    Text(title)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(text)
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if let onConnect {
                        Button(action: onConnect) {
                            Text("Ask to connect")
                                .scaledFont(14, weight: .semibold)
                                .foregroundStyle(Theme.Color.appText)
                                .padding(.horizontal, Spacing.s4)
                                .frame(minHeight: 44)
                                .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .pointerLift(cornerRadius: 12)
                        .padding(.top, 6)
                        .accessibilityIdentifier("profileMoreCloserConnect")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

// MARK: - notice

/// One row for something waiting for the owner that this app can't show yet: the server's words, opened on
/// pantopus.com. The owner's own page only, at the top of the first tab.
struct ProfileNoticeRow: View {
    let text: String
    let onOpen: (() -> Void)?

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ProfileBlockCard {
            Button { onOpen?() } label: {
                // At the largest sizes the bell takes its own line, so the words keep the whole width.
                if typeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: Spacing.s2) {
                        HStack {
                            bell
                            Spacer(minLength: Spacing.s2)
                            arrow
                        }
                        words
                    }
                    .contentShape(Rectangle())
                } else {
                    HStack(alignment: .top, spacing: Spacing.s3) {
                        bell
                        words
                        arrow.padding(.top, Spacing.s2)
                    }
                    .contentShape(Rectangle())
                }
            }
            .buttonStyle(.plain)
            .pointerRowHoverPastEdges(vertical: 6)
            .disabled(onOpen == nil)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(onOpen == nil ? [] : .isLink)
        .accessibilityIdentifier("profileNotice")
    }

    private var bell: some View {
        Icon(.bell, size: 18, color: Theme.Color.primary600)
            .frame(width: 36, height: 36)
            .background(Theme.Color.infoBg, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
    }

    private var words: some View {
        Text(text)
            .scaledFont(14, weight: .medium)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var arrow: some View {
        if onOpen != nil {
            Icon(.externalLink, size: 16, color: Theme.Color.appTextMuted)
        }
    }
}
