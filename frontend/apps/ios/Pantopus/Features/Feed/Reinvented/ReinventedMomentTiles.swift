//
//  ReinventedMomentTiles.swift
//  Pantopus
//
//  The new Pulse's list draws a Moment that fades as a tile (the founder's design of November 29, 2026): a bare 3:4
//  picture with its tap cues, and its words on the sheet under it, two tiles to a row. No time left on the picture: it
//  shows once the Moment is open (founder, 2026-12-01). A person's Moments side by side fold into one stacked tile;
//  tapping opens the stack and goes on across the grid. A run with an odd count closes with one row of the same picture
//  and its words beside it. A picture with no border fades; a card with a border stays (`ReinventedPulseList`).
//

import CoreLocation
import SwiftUI

// MARK: - Words

enum ReinventedMomentWords {
    /// "5h left", "40m left" (VoiceOver only: the list's pictures show no time left), and whether it is in its last hour.
    static func timeLeft(_ moment: MomentDTO, now: Date = Date()) -> (words: String, soon: Bool) {
        guard let end = MomentTime.parse(moment.expiresAt) else { return ("", false) }
        let minutes = max(Int(end.timeIntervalSince(now) / 60), 0)
        return (minutes >= 60 ? "\(minutes / 60)h left" : "\(minutes)m left", minutes < 60)
    }

    /// Caption only when it adds new words beyond `placeLabel` (prevents repeating the place name twice under a tile).
    static func distinctCaption(_ moment: MomentDTO) -> String? {
        guard let raw = moment.caption?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return nil }
        let place = moment.placeLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        if !place.isEmpty, normalize(raw) == normalize(place) { return nil }
        return raw
    }

    private static func normalize(_ text: String) -> String {
        text.lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// "380 ft away": from where the phone is to the Moment's point. Nothing for a Moment shown as an area or with no
    /// place, or when the phone's place isn't known.
    @MainActor
    static func distance(to moment: MomentDTO, from here: CLLocation?) -> String? {
        guard let here, !moment.noLocation, !moment.showArea, moment.latitude != 0 || moment.longitude != 0 else { return nil }
        let meters = here.distance(from: CLLocation(latitude: moment.latitude, longitude: moment.longitude))
        return "\(PlacePickerSheet.distanceLabel(meters: meters)) away"
    }

    /// The profile a face in the list opens: none for the Pantopus account, nor for a made-up name (its id is the
    /// made-up name's, never the account's).
    static func authorLink(_ author: MomentAuthorDTO) -> PulseAuthorLink? {
        guard author.kind != .pantopus, !author.madeUpName, !author.id.isEmpty else { return nil }
        return author.kind == .business ? .business(author.id) : .person(userId: author.id)
    }

    /// Where it was; nothing for a business's at its own storefront, which reads as its name a second time.
    static func place(_ moment: MomentDTO) -> String {
        moment.author.kind == .business && moment.placeLabel == moment.author.name ? "" : moment.placeLabel
    }

    /// What VoiceOver reads for a Moment's row. A kept Moment says no time left: it stays.
    static func spoken(_ moment: MomentDTO, kept: Bool, stackCount: Int = 1, distance: String? = nil) -> String {
        var parts = [stackCount > 1 ? "\(moment.author.shortName)'s \(stackCount) Moments" : "\(moment.author.shortName)'s Moment"]
        if !kept { parts.append(timeLeft(moment).words) }
        if moment.author.kind == .business, moment.author.verified { parts.append("Verified business") }
        parts.append(place(moment))
        if let distance { parts.append(distance) }
        if let caption = distinctCaption(moment) { parts.append(caption) }
        if let cue = ReinventedTileCue.primary(for: moment) { parts.append(cue.label) }
        return parts.filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

// MARK: - The picture

/// A Moment's picture (or its card) in the list: 3:4, with no time left (the viewer shows it), its stack's count, and
/// what a tap opens (voice, play, Field Cards, replies).
struct ReinventedMomentPicture: View {
    let moment: MomentDTO
    var stackCount = 1

    /// Width over height.
    static let shape: CGFloat = 3.0 / 4.0
    static let radius = Radii.xl

    private var outline: RoundedRectangle {
        RoundedRectangle(cornerRadius: Self.radius, style: .continuous)
    }

    var body: some View {
        ZStack(alignment: .top) {
            if stackCount > 1 {
                outline
                    .fill(Theme.Color.appSurfaceRaised)
                    .overlay(outline.strokeBorder(Theme.Color.appText.opacity(0.1), lineWidth: 1))
                    .padding(.horizontal, 10)
                    .frame(height: 18)
                    // Above the picture, in the gap over the row: the pictures of a row stay level.
                    .offset(y: -4)
            }
            Color.clear
                .aspectRatio(Self.shape, contentMode: .fit)
                .overlay { picture }
                .clipShape(outline)
                // A hairline, so a pale sky doesn't run into the sheet.
                .overlay(outline.strokeBorder(Theme.Color.appText.opacity(0.08), lineWidth: 1))
                .overlay(alignment: .top) {
                    HStack(spacing: 4) {
                        marks
                        Spacer(minLength: 0)
                        topTrailingMarks
                    }
                    .padding(Spacing.s2)
                }
                .overlay(alignment: .bottom) {
                    HStack(spacing: 4) {
                        bottomLeadingCue
                        Spacer(minLength: 0)
                        replyBadge
                    }
                    .padding(Spacing.s2)
                }
        }
    }

    @ViewBuilder private var picture: some View {
        switch moment.kind {
        case .text:
            MomentsTextCard(text: moment.text ?? "", background: moment.background, fontSize: 15)
        case .photo, .video:
            ReinventedTileImage(url: moment.kind == .video ? moment.poster ?? moment.media : moment.media)
        }
    }

    private var marks: some View {
        HStack(spacing: 6) {
            if moment.kind == .video {
                Icon(.play, size: 11, strokeWidth: 2.4, color: .white)
                    .frame(width: 22, height: 22)
                    .background(Circle().fill(Color.black.opacity(0.55)))
            }
            // "Live from here" (v4.1), with the meaning it has in the viewer.
            if moment.live.takenHere, moment.live.isLive(at: Date()) {
                HStack(spacing: 4) {
                    MomentsLiveSign(size: 10, color: MomentsPalette.live)
                    Text("Live")
                }
                .modifier(ReinventedPictureMark(fill: Color.black.opacity(0.58)))
            }
        }
    }

    @ViewBuilder private var topTrailingMarks: some View {
        if stackCount > 1 {
            HStack(spacing: 3) {
                Icon(.layers, size: 11, strokeWidth: 2.2, color: .white)
                Text("\(stackCount)")
            }
            .modifier(ReinventedPictureMark(fill: Color.black.opacity(0.62)))
        }
    }

    @ViewBuilder private var bottomLeadingCue: some View {
        if let cue = ReinventedTileCue.primary(for: moment) {
            HStack(spacing: 4) {
                Icon(cue.icon, size: 11, strokeWidth: 2.2, color: .white)
                Text(cue.label)
            }
            .modifier(ReinventedPictureMark(fill: Color.black.opacity(0.6)))
        }
    }

    @ViewBuilder private var replyBadge: some View {
        let count = ReinventedTileCue.replyCount(for: moment)
        if count > 0 {
            HStack(spacing: 3) {
                Icon(.messageCircle, size: 11, strokeWidth: 2.2, color: .white)
                Text("\(count)")
            }
            .modifier(ReinventedPictureMark(fill: Color.black.opacity(0.58)))
        }
    }
}

/// A small mark's words on a picture: white on a filled capsule.
private struct ReinventedPictureMark: ViewModifier {
    let fill: Color

    func body(content: Content) -> some View {
        content
            .pulseFont(sized: 11.5, weight: .bold)
            .foregroundStyle(.white)
            .lineLimit(1)
            .padding(.horizontal, 7)
            .padding(.vertical, 3.5)
            .background(Capsule().fill(fill))
    }
}

// MARK: - Who and where

/// The author's face in the ring the map's pins use: sky to green until watched, grey after.
struct ReinventedMomentFace: View {
    let moment: MomentDTO
    let size: CGFloat
    var seenOverride: Bool?

    var body: some View {
        let isSeen = seenOverride ?? moment.seen
        MomentAvatar(author: moment.author, size: size)
            .padding(3)
            .overlay { MomentRingStroke(seen: [isSeen], lineWidth: size > 24 ? 2 : 1.5) }
    }
}

/// The face and the name: a button to the author's profile when the list gives one (founder, 2026-11-29: from a
/// Moment to the person and the rest of what they posted), else drawn plain. The rest of the Moment's words still open
/// the Moment.
struct ReinventedMomentAuthor<Label: View>: View {
    let moment: MomentDTO
    let onAuthor: (() -> Void)?
    @ViewBuilder let label: () -> Label

    var body: some View {
        if let onAuthor {
            Button(action: onAuthor) { label().contentShape(Rectangle()).pointerHighlight(cornerRadius: Radii.md) }
                .buttonStyle(.plain)
                .accessibilityLabel("\(moment.author.name)'s profile")
                .accessibilityHint("Opens their profile")
                .accessibilityIdentifier("reinventedPulse.author.\(moment.id)")
        } else {
            label().accessibilityHidden(true)
        }
    }
}

/// "Why am I seeing this?", answered in one line (Explore).
struct ReinventedWhyLine: View {
    let why: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Icon(.info, size: 13, strokeWidth: 2.2, color: Theme.Color.appTextSecondary)
            Text(why)
                .pulseFont(12.5, weight: .medium)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Why you're seeing this: \(why)")
    }
}

// MARK: - A tile

/// A fading Moment, half the list wide: picture first, then distinct caption hook above a crisp author + place row.
struct ReinventedMomentTile: View {
    let cell: ReinventedMomentCell
    let onOpen: () -> Void
    /// The face and the name open the author's profile; nil leaves them plain.
    var onAuthor: (() -> Void)?
    @Environment(\.reinventedRowIsOpen) private var isOpen

    private var moment: MomentDTO {
        cell.moment
    }

    private var caption: String? {
        ReinventedMomentWords.distinctCaption(moment)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button(action: onOpen) {
                ReinventedMomentPicture(moment: moment, stackCount: cell.count)
                    .contentShape(Rectangle())
                    .pointerCardHover(cornerRadius: ReinventedMomentPicture.radius)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(ReinventedMomentWords.spoken(moment, kept: false, stackCount: cell.count))
            .accessibilityHint("Opens the Moment")
            .accessibilityAddTraits(isOpen ? .isSelected : [])
            .accessibilityIdentifier("reinventedPulse.moment.\(moment.id)")
            // The words under the picture open the Moment too, but for the face and the name.
            VStack(alignment: .leading, spacing: 4) {
                if let caption {
                    Text(caption)
                        .pulseFont(sized: 13.5, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                        .accessibilityHidden(true)
                }
                byline
            }
            .contentShape(Rectangle())
            .pointerRowHover(cornerRadius: Radii.sm)
            .onTapGesture(perform: onOpen)
            if let why = cell.why { ReinventedWhyLine(why: why) }
        }
    }

    private var byline: some View {
        HStack(spacing: 5) {
            ReinventedMomentAuthor(moment: moment, onAuthor: onAuthor) {
                HStack(spacing: 5) {
                    ReinventedMomentFace(moment: moment, size: 16, seenOverride: cell.seen)
                    Text(moment.author.shortName)
                        .pulseFont(sized: 12.5, weight: .semibold)
                        .foregroundStyle(caption == nil ? Theme.Color.appText : Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
            }
            .layoutPriority(1)
            if case let place = ReinventedMomentWords.place(moment), !place.isEmpty {
                Text("· \(place)")
                    .pulseFont(sized: 11.5, weight: .medium)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
                    .accessibilityHidden(true)
            }
        }
    }
}

// MARK: - The odd one

/// A Moment with a row to itself: the same picture on the left, and beside it who, the place in full, how far, and
/// the distinct caption. The odd one of a run, one Moment alone, and (kept) a Moment that stays, inside its card.
struct ReinventedMomentLead: View {
    let cell: ReinventedMomentCell
    var kept = false
    /// Where the phone is, for "380 ft away".
    let here: CLLocation?
    let onOpen: () -> Void
    /// The face and the name open the author's profile; nil leaves them plain.
    var onAuthor: (() -> Void)?
    @Environment(\.reinventedRowIsOpen) private var isOpen

    private var moment: MomentDTO {
        cell.moment
    }

    private var distance: String? {
        ReinventedMomentWords.distance(to: moment, from: here)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .top, spacing: Spacing.s2) {
                Button(action: onOpen) {
                    ReinventedMomentPicture(moment: moment, stackCount: kept ? 1 : cell.count)
                        .frame(maxWidth: .infinity)
                        .contentShape(Rectangle())
                        .pointerCardHover(cornerRadius: ReinventedMomentPicture.radius)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(ReinventedMomentWords.spoken(moment, kept: kept, stackCount: kept ? 1 : cell.count, distance: distance))
                .accessibilityHint("Opens the Moment")
                .accessibilityAddTraits(isOpen ? .isSelected : [])
                .accessibilityIdentifier("reinventedPulse.moment.\(moment.id)")
                // The words beside the picture open the Moment too, but for the face and the name.
                words
                    .padding(.leading, Spacing.s1)
                    .padding(.top, Spacing.s1)
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                    .contentShape(Rectangle())
                    .pointerRowHover(cornerRadius: Radii.sm)
                    .onTapGesture(perform: onOpen)
            }
            if let why = cell.why { ReinventedWhyLine(why: why) }
        }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 6) {
            ReinventedMomentAuthor(moment: moment, onAuthor: onAuthor) {
                HStack(spacing: Spacing.s2) {
                    ReinventedMomentFace(moment: moment, size: 30, seenOverride: cell.seen)
                    Text(moment.author.shortName)
                        .pulseFont(sized: 15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                }
            }
            Group {
                if moment.author.kind == .business, moment.author.verified {
                    Text("Verified business")
                        .pulseFont(sized: 12, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                }
                if case let place = ReinventedMomentWords.place(moment), !place.isEmpty {
                    Text(place)
                        .pulseFont(sized: 14, weight: .medium)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(3)
                }
                if let distance {
                    Text(distance)
                        .pulseFont(sized: 12, weight: .medium)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if let caption = ReinventedMomentWords.distinctCaption(moment) {
                    Text(caption)
                        .pulseFont(sized: 14)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(5)
                        .padding(.top, Spacing.s1)
                }
            }
            // The Moment's button above reads all of this.
            .accessibilityHidden(true)
        }
        .multilineTextAlignment(.leading)
    }
}

// MARK: - Still loading

/// A tile's shape while its picture, or the Moment beside it, is not here yet.
struct ReinventedTilePlaceholder: View {
    var body: some View {
        Color.clear
            .aspectRatio(ReinventedMomentPicture.shape, contentMode: .fit)
            .overlay {
                GeometryReader { geo in
                    Shimmer(height: geo.size.height, cornerRadius: Radii.xl)
                }
            }
            .frame(maxWidth: .infinity)
            .accessibilityHidden(true)
    }
}

/// The list while its first page is out: tiles in the shapes the Moments will take.
struct ReinventedTilesSkeleton: View {
    var body: some View {
        VStack(spacing: Spacing.s3) {
            ForEach(0..<2, id: \.self) { _ in
                HStack(alignment: .top, spacing: Spacing.s2) {
                    ForEach(0..<2, id: \.self) { _ in
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            ReinventedTilePlaceholder()
                            Shimmer(width: 120, height: 12)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, Spacing.s3)
    }
}
