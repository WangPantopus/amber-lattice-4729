//
//  ReinventedMomentTiles.swift
//  Pantopus
//
//  The new Pulse's list draws a Moment that fades as a tile (the founder's design of November 29, 2026): a bare 3:4
//  picture with its time left, and its words on the sheet under it, two tiles to a row. A run of fading Moments with
//  an odd count closes with one row of the same picture and its words beside it; one Moment alone is drawn that way.
//  The odd one is the last, never the first, so a page that comes while scrolling changes only the bottom row. A
//  picture with no border fades; a card with a border stays (`ReinventedPulseList`).
//

import CoreLocation
import SwiftUI

// MARK: - The list as drawn

/// A fading Moment in the list, with why it is there (Explore).
struct ReinventedMomentCell {
    let moment: MomentDTO
    let why: String?
    /// Its row in `ReinventedPulseModel.rows`: what a pin tap scrolls to.
    let rowId: String
}

/// One line of the list as drawn: the model's row, or fading Moments side by side.
enum ReinventedPulseLine: Identifiable {
    /// A band's label, a heading, a post that stays or a kept Moment.
    case row(ReinventedPulseModel.Row)
    case pair(ReinventedMomentCell, ReinventedMomentCell)
    /// The odd one of a run: its picture, and its words beside it.
    case lead(ReinventedMomentCell)
    /// The odd one at the end of a list that is still loading: a tile until the next page says what follows it.
    case waiting(ReinventedMomentCell)

    /// The first row's id, so a line keeps its place when the odd one gains a partner.
    var id: String {
        switch self {
        case let .row(row): row.id
        case let .pair(first, _), let .lead(first), let .waiting(first): first.rowId
        }
    }

    /// Whether this line shows the model's row `rowId`.
    func shows(_ rowId: String) -> Bool {
        switch self {
        case let .row(row): row.id == rowId
        case let .pair(first, second): first.rowId == rowId || second.rowId == rowId
        case let .lead(cell), let .waiting(cell): cell.rowId == rowId
        }
    }

    /// The rows as lines. `growing`: more pages will come without being asked for. `single`: one Moment to a row, for
    /// the largest text sizes.
    static func lines(of rows: [ReinventedPulseModel.Row], growing: Bool, single: Bool) -> [ReinventedPulseLine] {
        var lines: [ReinventedPulseLine] = []
        var run: [ReinventedMomentCell] = []
        func close(atEnd: Bool) {
            var cells = run[...]
            run = []
            while !single, cells.count >= 2 {
                lines.append(.pair(cells[cells.startIndex], cells[cells.startIndex + 1]))
                cells = cells.dropFirst(2)
            }
            for cell in cells {
                lines.append(atEnd && growing && !single ? .waiting(cell) : .lead(cell))
            }
        }
        for row in rows {
            if case let .moment(moment, why, kept) = row, !kept {
                run.append(ReinventedMomentCell(moment: moment, why: why, rowId: row.id))
            } else {
                close(atEnd: false)
                lines.append(.row(row))
            }
        }
        close(atEnd: true)
        return lines
    }
}

// MARK: - Words

enum ReinventedMomentWords {
    /// "5h left", "40m left", and whether it is in its last hour.
    static func timeLeft(_ moment: MomentDTO, now: Date = Date()) -> (words: String, soon: Bool) {
        guard let end = MomentTime.parse(moment.expiresAt) else { return ("", false) }
        let minutes = max(Int(end.timeIntervalSince(now) / 60), 0)
        return (minutes >= 60 ? "\(minutes / 60)h left" : "\(minutes)m left", minutes < 60)
    }

    /// "380 ft away": from where the phone is to the Moment's point. Nothing for a Moment shown as an area or with no
    /// place, or when the phone's place isn't known.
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

    /// What VoiceOver reads for a Moment's row. A kept Moment says no time left: it stays.
    static func spoken(_ moment: MomentDTO, kept: Bool, distance: String? = nil) -> String {
        var parts = ["\(moment.author.shortName)'s Moment"]
        if !kept { parts.append(timeLeft(moment).words) }
        if !moment.placeLabel.isEmpty { parts.append(moment.placeLabel) }
        if let distance { parts.append(distance) }
        if let caption = moment.caption, !caption.isEmpty { parts.append(caption) }
        return parts.filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

// MARK: - The picture

/// A Moment's picture (or its card) in the list: 3:4, nothing on it but its time left and, when true, a video mark
/// and "Live". A kept Moment shows no time left.
struct ReinventedMomentPicture: View {
    let moment: MomentDTO
    var kept = false

    /// Width over height.
    static let shape: CGFloat = 3.0 / 4.0

    private var outline: RoundedRectangle {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
    }

    var body: some View {
        Color.clear
            .aspectRatio(Self.shape, contentMode: .fit)
            .overlay { picture }
            .clipShape(outline)
            // A hairline, so a pale sky doesn't run into the sheet.
            .overlay(outline.strokeBorder(Theme.Color.appText.opacity(0.08), lineWidth: 1))
            .overlay(alignment: .topLeading) { marks.padding(Spacing.s2) }
            .overlay(alignment: .topTrailing) { if !kept { timeLeft.padding(Spacing.s2) } }
    }

    @ViewBuilder private var picture: some View {
        switch moment.kind {
        case .text:
            MomentsTextCard(text: moment.text ?? "", background: moment.background, fontSize: 15)
        case .photo, .video:
            AsyncImage(url: moment.kind == .video ? moment.poster ?? moment.media : moment.media) { image in
                image.resizable().scaledToFill()
            } placeholder: {
                Theme.Color.appSurfaceRaised
            }
        }
    }

    private var marks: some View {
        HStack(spacing: 6) {
            if moment.kind == .video {
                Icon(.play, size: 11, strokeWidth: 2.4, color: .white)
                    .frame(width: 22, height: 22)
                    .background(Circle().fill(Color.black.opacity(0.5)))
            }
            // "Live from here" (v4.1), with the meaning it has in the viewer.
            if moment.live.takenHere, moment.live.isLive(at: Date()) {
                HStack(spacing: 4) {
                    MomentsLiveSign(size: 11, color: MomentsPalette.live)
                    Text("Live")
                }
                .modifier(ReinventedPictureMark(fill: Color.black.opacity(0.5)))
            }
        }
    }

    private var timeLeft: some View {
        let left = ReinventedMomentWords.timeLeft(moment)
        // Its last hour reads in amber.
        return Text(left.words)
            .modifier(ReinventedPictureMark(fill: left.soon ? MomentsPalette.card("amber").top : Color.black.opacity(0.5)))
    }
}

/// A small mark's words on a picture: white on a filled capsule.
private struct ReinventedPictureMark: ViewModifier {
    let fill: Color

    func body(content: Content) -> some View {
        content
            .pulseFont(sized: 12, weight: .bold)
            .foregroundStyle(.white)
            .lineLimit(1)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, Spacing.s1)
            .background(Capsule().fill(fill))
    }
}

// MARK: - Who and where

/// The author's face in the ring the map's pins use: sky to green until the Moment was watched, grey after.
struct ReinventedMomentFace: View {
    let moment: MomentDTO
    let size: CGFloat

    var body: some View {
        MomentAvatar(author: moment.author, size: size)
            .padding(3)
            .overlay { MomentRingStroke(seen: [moment.seen], lineWidth: size > 24 ? 2 : 1.5) }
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
            Button(action: onAuthor) { label().contentShape(Rectangle()) }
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

/// A fading Moment, half the list wide: its picture, then who and where on one line, then its caption on one.
struct ReinventedMomentTile: View {
    let cell: ReinventedMomentCell
    let onOpen: () -> Void
    /// The face and the name open the author's profile; nil leaves them plain.
    var onAuthor: (() -> Void)?

    private var moment: MomentDTO {
        cell.moment
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button(action: onOpen) {
                ReinventedMomentPicture(moment: moment)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(ReinventedMomentWords.spoken(moment, kept: false))
            .accessibilityHint("Opens the Moment")
            .accessibilityIdentifier("reinventedPulse.moment.\(moment.id)")
            // The words under the picture open the Moment too, but for the face and the name.
            VStack(alignment: .leading, spacing: 6) {
                byline
                if let caption = moment.caption, !caption.isEmpty {
                    Text(caption)
                        .pulseFont(sized: 13, weight: .medium)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                        .accessibilityHidden(true)
                }
            }
            .contentShape(Rectangle())
            .onTapGesture(perform: onOpen)
            if let why = cell.why { ReinventedWhyLine(why: why) }
        }
    }

    private var byline: some View {
        HStack(spacing: 6) {
            ReinventedMomentAuthor(moment: moment, onAuthor: onAuthor) {
                HStack(spacing: 6) {
                    ReinventedMomentFace(moment: moment, size: 16)
                    Text(moment.author.shortName)
                        .pulseFont(sized: 13, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                }
            }
            .layoutPriority(1)
            if !moment.placeLabel.isEmpty {
                Text("· \(moment.placeLabel)")
                    .pulseFont(sized: 12, weight: .medium)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
                    .accessibilityHidden(true)
            }
        }
    }
}

// MARK: - The odd one

/// A Moment with a row to itself: the same picture on the left, and beside it who, the place in full, how far, and
/// the whole caption. The odd one of a run, one Moment alone, and (kept) a Moment that stays, inside its card.
struct ReinventedMomentLead: View {
    let cell: ReinventedMomentCell
    var kept = false
    /// Where the phone is, for "380 ft away".
    let here: CLLocation?
    let onOpen: () -> Void
    /// The face and the name open the author's profile; nil leaves them plain.
    var onAuthor: (() -> Void)?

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
                    ReinventedMomentPicture(moment: moment, kept: kept)
                        .frame(maxWidth: .infinity)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(ReinventedMomentWords.spoken(moment, kept: kept, distance: distance))
                .accessibilityHint("Opens the Moment")
                .accessibilityIdentifier("reinventedPulse.moment.\(moment.id)")
                // The words beside the picture open the Moment too, but for the face and the name.
                words
                    .padding(.leading, Spacing.s1)
                    .padding(.top, Spacing.s1)
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                    .contentShape(Rectangle())
                    .onTapGesture(perform: onOpen)
            }
            if let why = cell.why { ReinventedWhyLine(why: why) }
        }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 6) {
            ReinventedMomentAuthor(moment: moment, onAuthor: onAuthor) {
                HStack(spacing: Spacing.s2) {
                    ReinventedMomentFace(moment: moment, size: 30)
                    Text(moment.author.shortName)
                        .pulseFont(sized: 15, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(2)
                }
            }
            Group {
                if !moment.placeLabel.isEmpty {
                    Text(moment.placeLabel)
                        .pulseFont(sized: 14, weight: .medium)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(3)
                }
                if let distance {
                    Text(distance)
                        .pulseFont(sized: 12, weight: .medium)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if let caption = moment.caption, !caption.isEmpty {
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
