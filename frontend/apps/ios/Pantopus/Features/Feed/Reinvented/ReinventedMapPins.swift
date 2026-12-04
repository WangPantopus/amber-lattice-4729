//
//  ReinventedMapPins.swift
//  Pantopus
//
//  "Pulse, reinvented" PHASE-6 L, every pin shows the picture first (the founder, 11-28: "Yes, picture first"). On the new
//  Pulse map a post that stays and a kept Moment are a round picture, the post's small picture (a video's still), with the
//  author's face in a small circle at the bottom left; words only are their card's colours, or the face. Pins that overlap at
//  this zoom are one group: the newest unseen picture with the count, and a tap zooms in until they part. A ring keeps
//  today's pin, which already draws its newest Moment's picture with the face at the bottom left (`MomentPinPreview`).
//  Only what the answer carries is drawn (a picture held back from the reader is not sent: the pin is the face), pictures
//  for the 40 pins nearest the map's middle, loaded lazily and kept in memory; a picture that fails stays the face. Nothing
//  here changes while a finger moves the map: groups and pictures are worked out when it rests.
//

import MapKit
import SwiftUI
import UIKit

/// The small pictures of posts and kept Moments on the new map, by link: in memory only, each loaded once.
@MainActor
final class ReinventedPinPictures {
    static let shared = ReinventedPinPictures()

    /// The account signed out (or another signed in): nothing of the last one's stays here for the next.
    func signedOut() {
        loading.values.forEach { $0.cancel() }
        loading = [:]
        images = [:]
        order = []
        failedAt = [:]
        ReinventedTilePictures.shared.signedOut()
        ReinventedLivingMap.shared.signedOut() // the map's light and beams go with its pictures
    }

    private static let limit = 200
    /// A picture that didn't load isn't asked for again this soon.
    private static let retryAfter: TimeInterval = 60
    /// A pin's picture is 46 pt across: 180 px covers it at 3x (held as they come, 200 were well over 100 MB).
    private static let maxPixelSize = 180

    private let session = URLSession(configuration: .ephemeral)
    private var images: [URL: UIImage] = [:]
    private var order: [URL] = []
    private var loading: [URL: Task<UIImage?, Never>] = [:]
    private var failedAt: [URL: Date] = [:]

    private var warned: (any NSObjectProtocol)?

    private init() {
        // Up to 200 pictures are held: under memory pressure they go, and load again as their pins show (I-H9).
        warned = NotificationCenter.default.addObserver(
            forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.images = [:]
                self?.order = []
            }
        }
    }

    func held(_ url: URL) -> UIImage? {
        images[ReinventedPictureKey.of(url)]
    }

    /// The picture behind a link, kept by its stored file (`ReinventedPictureKey`): a kept Moment's picture has a new
    /// link in every answer, and by the whole link its pin went back to the face and loaded again at every rest.
    func picture(_ url: URL) async -> UIImage? {
        let key = ReinventedPictureKey.of(url)
        if let image = images[key] { return image }
        if let failed = failedAt[url], Date().timeIntervalSince(failed) < Self.retryAfter { return nil }
        if let running = loading[key] { return await running.value }
        // Read and decoded off the main thread (I-H9): made on it, each picture was decoded there as its pin drew.
        let maxPixels = Self.maxPixelSize
        let task = Task.detached(priority: .utility) { [session] () -> UIImage? in
            guard let (data, response) = try? await session.data(from: url),
                  (response as? HTTPURLResponse)?.statusCode ?? 200 < 400 else { return nil }
            return ReinventedTilePictures.downsample(data: data, maxPixelSize: maxPixels)
        }
        loading[key] = task
        let image = await task.value
        loading[key] = nil
        if let image {
            images[key] = image
            order.append(key)
            while order.count > Self.limit {
                images.removeValue(forKey: order.removeFirst())
            }
        } else {
            if failedAt.count > 200 { failedAt = [:] }
            failedAt[url] = Date()
        }
        return image
    }
}

/// What a pin of the new map shows inside its circle.
enum ReinventedPinLook: Equatable {
    case picture(URL)
    /// A text card's colours (its background's name).
    case card(String?)
    case face
}

extension ReinventedMapModel.Item {
    /// The picture first: a post's first small picture, a Moment's preview; words only, the card; else the face.
    var look: ReinventedPinLook {
        switch self {
        case let .ring(ring):
            guard let preview = ring.preview, preview.canShow else { return .face }
            return preview.thumbURL.map(ReinventedPinLook.picture) ?? .card(preview.background)
        case let .mark(mark):
            let thumb = mark.post.mediaThumbnails.first { !$0.isEmpty }
            return thumb.flatMap(URL.init(string:)).map(ReinventedPinLook.picture) ?? .face
        case let .kept(kept):
            if let preview = kept.preview, preview.canShow {
                return preview.thumbURL.map(ReinventedPinLook.picture) ?? .card(preview.background)
            }
            return kept.moment.kind == .text ? .card(kept.moment.background) : .face
        case .ticket:
            return .face
        }
    }

    /// Not watched yet (a post that stays has no watching: it counts as new).
    var unseen: Bool {
        switch self {
        case let .ring(ring): ring.unseenCount > 0
        case .mark: true
        case let .kept(kept): !kept.moment.seen
        case .ticket: false
        }
    }

    /// When its newest thing was shown.
    var newest: Date {
        let raw: String? = switch self {
        case let .ring(ring): ring.newestAt
        case let .mark(mark): mark.post.createdAt
        case let .kept(kept): kept.moment.createdAt
        case .ticket: nil
        }
        return MomentTime.parse(raw) ?? .distantPast
    }

    /// Whether it joins a group: a Heads-up stays alone on top, and a plan keeps its ticket.
    var groups: Bool {
        switch self {
        case .ring, .kept: true
        case let .mark(mark): !mark.headsUp
        case .ticket: false
        }
    }
}

/// Pins that overlap at this zoom, drawn as one: `lead` is the newest unseen picture among them.
struct ReinventedPinGroup: Identifiable, Equatable {
    let lead: ReinventedMapModel.Item
    let members: [ReinventedMapModel.Item]
    /// True when the map is zoomed close enough to show local low-elevation tags on single pins.
    var closeZoom = false

    var id: String {
        lead.id
    }

    var count: Int {
        members.count
    }

    /// Subtle visual hierarchy by activity density while staying inside the clustering separation radius.
    var clusterScale: CGFloat {
        switch count {
        case 50...: 1.12
        case 10...: 1.06
        default: 1.0
        }
    }

    /// The pin in the group that matches what the map was asked, if any (I-M5): a group is lit by any of its pins.
    /// Judged by its lead alone, a group holding the match was dimmed with everything that didn't match.
    @MainActor var litAs: String? {
        count > 1 ? members.first { ReinventedMapAsk.shared.words($0.id) != nil }?.id : nil
    }

    private struct GridCell: Hashable {
        let x: Int
        let y: Int
    }

    /// Groups overlapping pins in O(N) average time using a 2D spatial grid and Euclidean screen-space distance.
    /// Leads are chosen first (a picture, then unseen, then newest), so each group shows its newest unseen picture.
    static func make(
        _ items: [ReinventedMapModel.Item],
        apart: (latitude: Double, longitude: Double),
        alone: String?,
        closeZoom: Bool = false
    ) -> [ReinventedPinGroup] {
        // Each pin's keys once (a date parsed per comparison would be slow with hundreds of pins).
        struct Ranked {
            let item: ReinventedMapModel.Item
            let id: String
            let pictured: Bool
            let unseen: Bool
            let newest: Date
            let joins: Bool
            let cell: GridCell
        }
        let stepLat = max(apart.latitude, 1e-6)
        let stepLng = max(apart.longitude, 1e-6)
        let cellOf: (CLLocationCoordinate2D) -> GridCell = { coord in
            let cx = Int(max(min((coord.longitude / stepLng).rounded(.down), 1e8), -1e8))
            let cy = Int(max(min((coord.latitude / stepLat).rounded(.down), 1e8), -1e8))
            return GridCell(x: cx, y: cy)
        }
        let keyed = items.map { item in
            Ranked(
                item: item,
                id: item.id,
                pictured: item.look != .face,
                unseen: item.unseen,
                newest: item.newest,
                joins: item.groups && item.id != alone,
                cell: cellOf(item.coordinate)
            )
        }
        let ranked = keyed.sorted { first, second in
            if first.pictured != second.pictured { return first.pictured }
            if first.unseen != second.unseen { return first.unseen }
            return first.newest > second.newest
        }
        var grid: [GridCell: [Int]] = [:]
        grid.reserveCapacity(ranked.count)
        for (idx, entry) in ranked.enumerated() where entry.joins {
            grid[entry.cell, default: []].append(idx)
        }
        var taken = Array(repeating: false, count: ranked.count)
        var groups: [ReinventedPinGroup] = []
        groups.reserveCapacity(ranked.count)
        for (leadIdx, lead) in ranked.enumerated() where !taken[leadIdx] {
            taken[leadIdx] = true
            guard lead.joins else {
                groups.append(ReinventedPinGroup(lead: lead.item, members: [lead.item], closeZoom: closeZoom))
                continue
            }
            let here = lead.item.coordinate
            var joined: [Int] = []
            for dx in -1...1 {
                for dy in -1...1 {
                    guard let bucket = grid[GridCell(x: lead.cell.x + dx, y: lead.cell.y + dy)] else { continue }
                    for idx in bucket where !taken[idx] {
                        let there = ranked[idx].item.coordinate
                        let dLat = (there.latitude - here.latitude) / stepLat
                        let dLng = (there.longitude - here.longitude) / stepLng
                        if dLat * dLat + dLng * dLng < 1.0 {
                            taken[idx] = true
                            joined.append(idx)
                        }
                    }
                }
            }
            // In rank order (a picture, then unseen, then newest), as before the grid: a group's run plays them so (`run`).
            let members = [lead.item] + joined.sorted().map { ranked[$0].item }
            groups.append(ReinventedPinGroup(lead: lead.item, members: members, closeZoom: closeZoom))
        }
        return groups
    }

    /// The area that holds every member, a little wider, for a tap that zooms in on the group.
    var region: MKCoordinateRegion {
        let lats = members.map(\.coordinate.latitude), lngs = members.map(\.coordinate.longitude)
        let south = lats.min() ?? 0, north = lats.max() ?? 0, west = lngs.min() ?? 0, east = lngs.max() ?? 0
        return MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: (south + north) / 2, longitude: (west + east) / 2),
            span: MKCoordinateSpan(latitudeDelta: max((north - south) * 2.2, 0.0015), longitudeDelta: max((east - west) * 2.2, 0.0015))
        )
    }

    /// Its pins stand at one spot (within 0.0003° both ways, as on the web): no zoom parts them, so a tap opens it.
    var oneSpot: Bool {
        let lats = members.map(\.coordinate.latitude), lngs = members.map(\.coordinate.longitude)
        return (lats.max() ?? 0) - (lats.min() ?? 0) < 0.0003 && (lngs.max() ?? 0) - (lngs.min() ?? 0) < 0.0003
    }

    /// A group tapped where it no longer zooms in (its pins at one spot), its `members` lead first, as one run in the
    /// viewer (2026-12-01: the circle said 3 and the viewer had 1): each person's Moments from their first new one, the
    /// lead's first. Pins that open elsewhere stay out (`runRing`); nil when the lead is one of them or nothing else joins
    /// it, and the lead then opens as before.
    @MainActor static func run(of pins: [ReinventedMapModel.Item], isMine: (MomentDTO) -> Bool) -> [MomentRingDTO]? {
        guard pins.count > 1, let lead = pins.first.flatMap({ runRing($0, isMine: isMine) }) else { return nil }
        var played = Set<String>() // a kept Moment that is also in a ring plays once
        let rings = ([lead] + pins.dropFirst().compactMap { runRing($0, isMine: isMine) }).compactMap { ring -> MomentRingDTO? in
            var ring = ring
            ring.moments = ring.moments.filter { played.insert($0.id).inserted }
            return ring.moments.isEmpty ? nil : ring
        }
        return rings.count > 1 ? rings : nil
    }

    /// What a pin adds to a group's run: a ring's Moments, or someone's kept Moment while it is live. Nil for a pin that
    /// opens elsewhere: a post, a plan, a kept Moment that has ended (its kept card) or opens its Retake, sky or board.
    @MainActor private static func runRing(_ pin: ReinventedMapModel.Item, isMine: (MomentDTO) -> Bool) -> MomentRingDTO? {
        switch pin {
        case let .ring(ring):
            return ring.moments.isEmpty ? nil : ring
        case let .kept(kept):
            let moment = kept.moment, together = moment.together
            if let end = moment.expiresAtDate, end <= Date() { return nil }
            guard together.retake == nil, together.convergence == nil, together.pinboard == nil else { return nil }
            return MomentRingDTO(moment: moment, mine: isMine(moment))
        case .mark, .ticket:
            return nil
        }
    }
}

/// A post that stays or a kept Moment: its picture in a circle with the author's face at the bottom left, the kind's small
/// mark at the top right; a Heads-up keeps its red, pulsing.
struct ReinventedPicturePin: View {
    let item: ReinventedMapModel.Item
    /// False beyond the 40 pins nearest the map's middle: the face until the map rests nearer.
    let pictures: Bool
    /// False on multi-item clusters so one person's face/kind icon doesn't clash with the cluster count badge.
    var clustered = false
    @State private var image: UIImage?
    @State private var pulsing = false

    static let size: CGFloat = 46
    private static let faceSize: CGFloat = 17

    var body: some View {
        ZStack(alignment: .topLeading) {
            if headsUp { halo }
            inside
                .frame(width: Self.size, height: Self.size)
                .clipShape(Circle())
                .overlay(Circle().stroke(headsUp ? Theme.Color.error : MomentsPalette.pinSurface, lineWidth: 2.5))
                .shadow(color: .black.opacity(0.28), radius: 2, y: 1.5)
            if showsFace, !clustered {
                face
                    .offset(x: -2, y: Self.size - Self.faceSize + 2)
            }
            if !clustered, let mark {
                mark
                    .offset(x: Self.size - 14, y: -3)
            }
        }
        .frame(width: Self.size, height: Self.size, alignment: .topLeading)
        .frame(width: 48, height: 48)
        .task(id: pictureURL) { await load() }
    }

    private var headsUp: Bool {
        ReinventedMapModel.isHeadsUp(item)
    }

    private var pictureURL: URL? {
        guard pictures, case let .picture(url) = item.look else { return nil }
        return url
    }

    /// The picture once it is in memory, or the card's colours.
    private var drawn: ReinventedPinLook {
        switch item.look {
        case let .picture(url):
            guard pictures, image != nil || ReinventedPinPictures.shared.held(url) != nil else { return .face }
            return .picture(url)
        case let look:
            return look
        }
    }

    /// The face is drawn small only over a picture or a card; alone, it fills the circle.
    private var showsFace: Bool {
        drawn != .face
    }

    @ViewBuilder
    private var inside: some View {
        switch drawn {
        case let .picture(url):
            if let picture = image ?? ReinventedPinPictures.shared.held(url) {
                Image(uiImage: picture).resizable().scaledToFill()
            }
        case let .card(background):
            let colors = MomentsPalette.card(background)
            LinearGradient(colors: [colors.top, colors.bottom], startPoint: .top, endPoint: .bottom)
                .overlay {
                    Text("Aa")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.92))
                }
        case .face:
            if headsUp {
                Theme.Color.error.overlay { Icon(.alertTriangle, size: 18, strokeWidth: 2.2, color: .white) }
            } else {
                authorFace(size: Self.size)
            }
        }
    }

    private var face: some View {
        authorFace(size: Self.faceSize)
            .padding(1.5)
            .background(Circle().fill(MomentsPalette.pinSurface))
    }

    @ViewBuilder
    private func authorFace(size: CGFloat) -> some View {
        switch item {
        case let .mark(mark):
            let name = mark.post.creator?.displayName ?? "?"
            FeedAvatar(
                initials: PulseFeedViewModel.initials(from: name),
                tint: mark.post.creator?.accountType == "business" || mark.post.businessAuthorId != nil ? .violet : .sky,
                size: size,
                imageURL: mark.post.creator?.profilePictureURL.flatMap(URL.init(string:))
            )
        case let .kept(kept):
            MomentAvatar(author: kept.moment.author, size: size)
        case let .ring(ring):
            MomentAvatar(author: ring.author, size: size)
        case .ticket:
            EmptyView()
        }
    }

    /// The kind's small mark over a picture or a face: a Heads-up's warning, a post's kind.
    private var mark: AnyView? {
        guard case let .mark(post) = item else { return nil }
        if post.headsUp, drawn == .face { return nil }
        let icon: PantopusIcon = post.headsUp ? .alertTriangle : PulseIntent.from(postType: post.post.postType).icon
        return AnyView(
            Circle()
                .fill(post.headsUp ? Theme.Color.error : MomentsPalette.pinSurface)
                .frame(width: 18, height: 18)
                .overlay { Icon(icon, size: 10, strokeWidth: 2.4, color: post.headsUp ? .white : Theme.Color.primaryTint) }
                .shadow(color: .black.opacity(0.2), radius: 1, y: 0.5)
        )
    }

    private var halo: some View {
        Circle()
            .fill(Theme.Color.error.opacity(0.35))
            .frame(width: Self.size, height: Self.size)
            .scaleEffect(pulsing ? 1.45 : 0.9)
            .opacity(pulsing ? 0 : 1)
            .animation(.easeOut(duration: 1.4).repeatForever(autoreverses: false), value: pulsing)
            .onAppear { pulsing = true }
    }

    private func load() async {
        // The pin shows this picture or none (I-M3): with no picture now, or while another loads, the last one's stayed
        // on a pin it no longer belonged to.
        guard let pictureURL else {
            image = nil
            return
        }
        image = ReinventedPinPictures.shared.held(pictureURL)
        let loaded = await ReinventedPinPictures.shared.picture(pictureURL)
        // Another picture was asked for meanwhile: this one is no longer the pin's.
        guard !Task.isCancelled else { return }
        image = loaded
    }
}

/// A group's count, at the top right of its lead's pin, with subtle color hierarchy for busy hotspots.
struct ReinventedPinCount: View {
    let count: Int

    private var fill: Color {
        count >= 50 ? MomentsPalette.card("amber").top : Theme.Color.primarySolid
    }

    var body: some View {
        Text(count > 99 ? "99+" : "\(count)")
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(.white)
            .padding(.horizontal, 6)
            .frame(minWidth: 21, minHeight: 21)
            .background(Capsule().fill(fill))
            .overlay(Capsule().stroke(MomentsPalette.pinSurface, lineWidth: 1.75))
            .shadow(color: .black.opacity(0.28), radius: 2, y: 1)
            .accessibilityHidden(true)
    }
}

extension ReinventedMapPin {
    /// A group's lead, lit by any pin of the group (`ReinventedPinGroup.litAs`).
    @MainActor
    init(lead group: ReinventedPinGroup, focused: Bool, pictures: Bool) {
        self.init(
            item: group.lead,
            focused: focused,
            pictures: pictures,
            litAs: group.litAs,
            clustered: group.count > 1,
            showElevation: group.closeZoom
        )
    }
}
