//
//  ProfileSourcesHeader.swift
//  Pantopus
//
//  The top of the profile with sources (boards 1–4), drawn full width on the
//  phone: the person's own picture when they have put one there, else the sky
//  over their city when the server sends a place, running up under the status
//  bar and the page's top bar; the mark around
//  the portrait; the name and headline; the city and its time, and how the
//  viewer sees the page; the buttons for where the viewer stands; the record
//  strip ("On record since 2023", Record ›); and up to three key lines. The
//  tab bar follows it directly.
//

import SwiftUI

struct ProfileSourcesHeader<Actions: View>: View {
    let content: ProfileSourcesContent
    /// The colour behind initials when there's no photo (today's feed tint for this person).
    let avatarColor: ProfileAvatarColor
    /// The lines under the record strip (`key_lines`), when the first tab starts with them.
    let keyLines: [ProfilePageLineDTO]
    /// The room the status bar and the page's top bar take above the header: the sky runs up under them, and
    /// without a sky the mark starts below them. 0 where nothing lies over the page (a preview, under its banner).
    var topRoom: CGFloat = 0
    /// Opens the Record tab; nil when there is none.
    var onOpenRecord: (() -> Void)?
    var onOpenLink: ((ProfilePageLinkDTO) -> Void)?
    /// A tap on the top: the picture there on the whole screen, or, on your own page without one, setting it up.
    var onOpenCover: (() -> Void)?
    /// How much of the picture or the sky shows below the top bar; the mark covers its lower half.
    var belowBar: CGFloat = Self.skyBelowBar
    /// Where the name's last line is in the scroll view, as the page scrolls: the top bar takes the name once it's gone.
    var onNameMoved: ((CGFloat) -> Void)?
    /// Your own page, not a preview of it.
    var canSetCover = false
    @ViewBuilder let actions: () -> Actions

    @Environment(\.dynamicTypeSize) private var typeSize
    /// The picture couldn't be opened: the sky stands in for it.
    @State private var coverFailed = false
    /// The profile's reading width, grown with the text size as the profile's column is.
    @ScaledMetric(relativeTo: .body) private var readingWidth: CGFloat = ProfileWidth.reading

    /// How much sky shows below the top bar; the mark covers its lower half.
    static var skyBelowBar: CGFloat {
        80
    }

    /// The sky's height: up under the status bar and the top bar, or a band of its own under a preview's banner (as
    /// Android and the web draw it).
    private var skyHeight: CGFloat {
        topRoom > 0 ? topRoom + belowBar : header.cover == nil ? 120 : 170
    }

    private var header: ProfilePageHeaderDTO {
        content.header
    }

    /// "Seen from nearby", "Seen as a connection": for anyone but the owner on their own page.
    private var seenAs: String? {
        content.isOwner ? nil : trimmed(header.seenAs)
    }

    private var markSize: CGFloat {
        typeSize.isAccessibilitySize ? 120 : 140
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            top
            // Under the sky, the header keeps the profile's reading width on a page as wide as the window (an iPad's
            // two-column profile); narrower screens are within it, as before. On a half-folded Duo it takes the side beside
            // the fold, with the mark over it, and only the sky runs across.
            details
                .frame(maxWidth: readingWidth)
                .besideFold()
            Color.clear.frame(height: Spacing.s4)
        }
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profileSourcesHeader")
    }

    /// The name, headline and place, the buttons, the record strip and the key lines.
    private var details: some View {
        VStack(spacing: Spacing.s0) {
            VStack(spacing: 2) {
                Text(header.name)
                    .scaledFont(26, weight: .bold)
                    .tracking(-0.5)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("profileSourcesName")
                    .onGeometryChange(for: CGFloat.self) { $0.frame(in: .scrollView).maxY } action: { onNameMoved?($0) }
                if let headline = trimmed(header.headline) {
                    Text(headline)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityLabel(ProfileSourceLine.spokenJoin(headline, "Said"))
                }
                if header.place != nil || seenAs != nil {
                    ProfilePlaceLine(place: header.place, seenAs: seenAs)
                        .padding(.top, 6)
                }
                if let accountName = trimmed(header.accountName), accountName != header.name {
                    ProfilePrivateNameLine(text: "Your account name, \(accountName), stays private.")
                        .padding(.top, Spacing.s2)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Spacing.s5)
            .padding(.top, Spacing.s1)
            .padding(.bottom, Spacing.s4)

            actions()
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s3)

            if let summary = content.page.summary, summary.seenMonths + summary.signedMonths + summary.saidMonths > 0 {
                ProfileRecordWell(summary: summary, since: since(summary), onOpen: onOpenRecord)
                    .padding(.horizontal, Spacing.s4)
            }

            if !keyLines.isEmpty {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    ForEach(Array(keyLines.enumerated()), id: \.offset) { index, line in
                        ProfileInkLineView(line: line.sourceLine(at: index), onOpen: linkOpener(line))
                    }
                }
                .padding(.horizontal, Spacing.s5)
                .padding(.top, Spacing.s4)
            }
        }
    }

    private func linkOpener(_ line: ProfilePageLineDTO) -> ((String) -> Void)? {
        guard let link = line.link, let onOpenLink else { return nil }
        return { _ in onOpenLink(link) }
    }

    /// The first year on record: the centre ring's year, as the server sends it; else counted back from the years.
    private func since(_ summary: ProfilePageSummaryDTO) -> Int {
        if let first = content.rings?.firstYear, first > 0 { return first }
        return Calendar.current.component(.year, from: .now) - max(1, summary.years) + 1
    }

    /// The person's picture, or the sky, edge to edge with the mark half over it; without either, the mark alone under
    /// the top bar.
    @ViewBuilder private var top: some View {
        if header.cover != nil || header.place != nil {
            VStack(spacing: Spacing.s0) {
                band
                    .frame(height: skyHeight)
                    .overlay { coverDoor }
                mark
                    .besideFold()
                    .padding(.top, -markSize / 2)
            }
            .onChange(of: header.cover?.url) { coverFailed = false }
        } else {
            mark
                .besideFold()
                .frame(maxWidth: .infinity)
                .overlay(alignment: .topTrailing) { coverStart }
                .padding(.top, topRoom + Spacing.s3)
        }
    }

    @ViewBuilder private var band: some View {
        if let cover = header.cover, !coverFailed || header.place == nil {
            ProfileCoverBand(cover: cover) { coverFailed = true }
        } else if let place = header.place {
            let sky = ProfileSky(place.sky)
            ProfileSkyBand(sky: sky)
                .accessibilityElement()
                .accessibilityLabel("The sky over \(place.label) now: \(sky.spoken)")
                .accessibilityIdentifier("profileSourcesSky")
        }
    }

    /// The whole top is one button; on your own page a camera says so.
    @ViewBuilder private var coverDoor: some View {
        if let onOpenCover {
            Button(action: onOpenCover) {
                Color.clear
                    .overlay(alignment: .bottomTrailing) {
                        if canSetCover {
                            PictureBarButtonFace(icon: .camera, iconSize: 17).padding(6)
                        }
                    }
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(
                header.cover == nil ? "Add a picture to the top of your profile"
                    : canSetCover ? "Your picture at the top" : "\(header.firstName)'s picture at the top"
            )
            .accessibilityHint(header.cover == nil ? "" : "Opens the whole picture")
            .accessibilityIdentifier(header.cover == nil ? "profileCoverAdd" : "profileCoverOpen")
        }
    }

    /// The same way in on your own page with no city and no picture, where nothing is drawn at the top.
    @ViewBuilder private var coverStart: some View {
        if let onOpenCover {
            Button(action: onOpenCover) {
                VStack(spacing: Spacing.s1) {
                    Icon(.camera, size: 17, strokeWidth: 2, color: Theme.Color.appText)
                        .frame(width: 36, height: 36)
                        .overlay(Circle().strokeBorder(Theme.Color.appBorderStrong, lineWidth: 1))
                    Text("Add a picture")
                        .scaledFont(12, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                }
                .frame(width: 72)
                .padding(.vertical, Spacing.s1)
                .contentShape(Rectangle())
                .pointerHighlight(cornerRadius: Radii.lg)
            }
            .buttonStyle(.plain)
            .padding(.trailing, Spacing.s2)
            .accessibilityLabel("Add a picture to the top of your profile")
            .accessibilityIdentifier("profileCoverAdd")
        }
    }

    /// The rings around the portrait; a tap on the rings opens the record, a tap on the portrait its Moments.
    private var mark: some View {
        let portraitSize = (markSize * 88 / 140).rounded()
        return ZStack {
            if let onOpenRecord {
                Button(action: onOpenRecord) { rings(portraitSize: portraitSize) }
                    .buttonStyle(.plain)
                    .pointerCardHover(cornerRadius: Radii.pill)
                    .accessibilityLabel(markLabel)
                    .accessibilityHint("Opens the record")
                    .accessibilityIdentifier("profileSourcesMark")
            } else {
                rings(portraitSize: portraitSize)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(markLabel)
                    .accessibilityAddTraits(.isImage)
            }
            // The photo lets a tap through to the rings, but for its own Moments ring, which plays them.
            portrait(size: portraitSize)
        }
        .frame(width: markSize, height: markSize)
        .accessibilityElement(children: .contain)
    }

    private func rings(portraitSize: CGFloat) -> some View {
        Group {
            if let rings = content.rings {
                ProfileRingMark(rings: rings, size: markSize, portraitRatio: portraitSize / markSize) { Color.clear }
            } else {
                Circle().fill(Theme.Color.appSurface)
            }
        }
        .frame(width: markSize, height: markSize)
        .contentShape(Circle())
    }

    private func portrait(size: CGFloat) -> some View {
        ProfileAvatarDisc(
            name: header.name,
            showsInitials: !header.name.isEmpty,
            imageURL: header.portraitURL,
            color: avatarColor,
            size: size
        )
        .frame(width: size, height: size)
        .allowsHitTesting(false)
        .momentsRing(of: header.userId, profileMark: false)
    }

    private var markLabel: String {
        guard let summary = content.page.summary, summary.years > 0 else { return "\(header.name)'s photo" }
        return "\(header.name)'s photo, in rings: \(ProfileRecordWell.sinceText(since(summary)))"
    }

    private func trimmed(_ text: String?) -> String? {
        guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }
}

// MARK: - The place line

/// "Camas, WA · 7:12 PM", the city and its time now (kept running from the city's time zone), then how the viewer
/// sees the page as a small pill: one centred line, or one under the other when they don't fit.
struct ProfilePlaceLine: View {
    let place: ProfilePagePlaceDTO?
    let seenAs: String?

    var body: some View {
        TimelineView(.everyMinute) { context in
            let placeText = place.map { label($0, at: context.date) }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) {
                    if let placeText {
                        Text(placeText).lineLimit(1)
                        if seenAs != nil { Text("·").accessibilityHidden(true) }
                    }
                    if let seenAs { ProfileSeenAsChip(text: seenAs, onSky: false, compact: true) }
                }
                VStack(spacing: 6) {
                    if let placeText {
                        Text(placeText).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                    }
                    if let seenAs { ProfileSeenAsChip(text: seenAs, onSky: false, compact: true) }
                }
            }
            .scaledFont(13, weight: .medium)
            .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("profileSourcesPlace")
    }

    private func label(_ place: ProfilePagePlaceDTO, at date: Date) -> String {
        guard let time = time(place, at: date) else { return place.label }
        return "\(place.label) · \(time)"
    }

    private func time(_ place: ProfilePagePlaceDTO, at date: Date) -> String? {
        guard let id = place.timeZone, let zone = TimeZone(identifier: id) else { return place.time }
        let style = Date.FormatStyle(date: .omitted, time: .shortened, timeZone: zone)
        return date.formatted(style)
    }
}

/// "Seen from nearby", "Seen as a connection".
struct ProfileSeenAsChip: View {
    let text: String
    let onSky: Bool
    /// The small pill on the place line.
    var compact = false

    var body: some View {
        HStack(spacing: compact ? 4 : 6) {
            Icon(.eye, size: compact ? 12 : 13, strokeWidth: 2.2, color: compact ? Theme.Color.appTextSecondary : Theme.Color.appText)
            Text(text)
                .scaledFont(12, weight: .semibold)
                .foregroundStyle(compact ? Theme.Color.appTextSecondary : Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, compact ? Spacing.s2 : 10)
        .frame(minHeight: compact ? 24 : 28)
        .background(onSky ? Theme.Color.appSurface : Theme.Color.appSurfaceSunken, in: Capsule())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("profileSourcesSeenAs")
    }
}

// MARK: - The record strip

/// "On record since 2023 ⓘ · Record ›", a slim meter, and each ink with how long it covers, on one line. An ink with no
/// months is left out of both, never shown as zero. The whole strip opens the record.
struct ProfileRecordWell: View {
    let summary: ProfilePageSummaryDTO
    /// The first year on record.
    let since: Int
    var onOpen: (() -> Void)?

    @Environment(\.dynamicTypeSize) private var typeSize

    static func sinceText(_ year: Int) -> String {
        "On record since \(String(year))"
    }

    /// Months as the board writes them: under two years in months, from two years in years.
    static func amount(_ months: Int) -> String {
        if months >= 24 {
            let years = Int((Double(months) / 12).rounded())
            return "\(years) years"
        }
        return months == 1 ? "1 month" : "\(months) months"
    }

    private var inks: [(ProfileInk, Int)] {
        [(ProfileInk.seen, summary.seenMonths), (.signed, summary.signedMonths), (.said, summary.saidMonths)].filter { $0.1 > 0 }
    }

    var body: some View {
        // At the accessibility sizes "Record ›" goes under the year instead of squeezing it.
        let top = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Spacing.s2))
        let content = VStack(alignment: .leading, spacing: Spacing.s2) {
            top {
                HStack(spacing: 5) {
                    Text(Self.sinceText(since))
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Icon(.info, size: 13, strokeWidth: 2.2, color: Theme.Color.appTextMuted)
                }
                if !typeSize.isAccessibilitySize { Spacer(minLength: Spacing.s2) }
                if onOpen != nil {
                    HStack(spacing: 2) {
                        Text("Record")
                            .scaledFont(12, weight: .semibold)
                        Icon(.chevronRight, size: 12, strokeWidth: 2.4, color: Theme.Color.primaryInk)
                    }
                    .foregroundStyle(Theme.Color.primaryInk)
                }
            }
            ProfileRecordMeter(seen: summary.seenMonths, signed: summary.signedMonths, said: summary.saidMonths, slim: true)
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                : AnyLayout(HStackLayout(alignment: .center, spacing: Spacing.s2))
            layout {
                ForEach(Array(inks.enumerated()), id: \.element.0) { index, item in
                    if index > 0, !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                    HStack(spacing: 5) {
                        ProfileInkGlyph(ink: item.0)
                        inkLabel(item.0, months: item.1)
                            .scaledFont(12)
                            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                    }
                }
            }
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: 12, style: .continuous))

        if let onOpen {
            Button(action: onOpen) { content }
                .buttonStyle(.plain)
                .pointerCardHover(cornerRadius: 12)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spoken)
                .accessibilityHint("Opens the record")
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("profileSourcesRecordWell")
        } else {
            content
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spoken)
        }
    }

    /// "Seen 2 months": the ink in its strong colour, how long in the quiet one.
    private func inkLabel(_ ink: ProfileInk, months: Int) -> Text {
        Text(ink.word)
            .fontWeight(.semibold)
            .foregroundStyle(Theme.Color.appTextStrong)
            + Text(" \(Self.amount(months))")
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    private var spoken: String {
        ([Self.sinceText(since)] + inks.map { "\($0.0.word), \(Self.amount($0.1))" }).joined(separator: ". ")
    }
}

extension ProfilePageLineDTO {
    /// The line as the views draw it.
    func sourceLine(at position: Int) -> ProfileSourceLine {
        ProfileSourceLine(
            ink: ProfileInk(serverValue: ink),
            text: text,
            how: how,
            lane: lane.flatMap(ProfileLane.init(rawValue:)),
            link: link == nil ? nil : "link",
            position: position
        )
    }
}
