//
//  ReinventedAtlas.swift
//  Pantopus
//
//  My Atlas ("Pulse, reinvented" phase 1, PHASE-1 §5 step 7; CONTRACT 6e): the switch's third choice, List | Map |
//  Atlas. Every Moment the person posts while the switch is on is kept for them alone after it fades for everyone
//  else: by date in the list's place, and on the map as their own pins. One opens with its picture, when and where,
//  and "Delete for good" (it ends if still live, and its picture is removed at once).
//

import SwiftUI

@MainActor
@Observable
final class ReinventedAtlasModel {
    enum Phase: Equatable {
        case loading, loaded, failed
    }

    private(set) var phase = Phase.loading
    private(set) var moments: [MomentDTO] = []
    private(set) var loadingMore = false
    /// Moments (My Atlas as it was) or Posts (the posts that stay: published and saved). Here with the search, so a fold, which
    /// moves the Atlas between the sheet and the list window, leaves both as they were.
    var showsPosts = false
    var searched = ""
    let search = ReinventedAtlasSearchModel()
    @ObservationIgnored private var cursor: String?
    @ObservationIgnored private var hasMore = false
    /// Counts reads from the top.
    @ObservationIgnored private var reads = 0

    /// The kept Moments by day, newest first.
    var days: [(day: String, moments: [MomentDTO])] {
        var out: [(day: String, moments: [MomentDTO])] = []
        for moment in moments {
            let day = Self.dayWords(moment.createdAtDate)
            if out.last?.day == day { out[out.count - 1].moments.append(moment) } else { out.append((day, [moment])) }
        }
        return out
    }

    /// My Atlas opens: on Moments, with nothing searched.
    func opens() {
        (showsPosts, searched) = (false, "")
        search.clear()
    }

    func load() async {
        if moments.isEmpty { phase = .loading }
        reads += 1
        await read(cursor: nil)
    }

    func loadMoreIfNeeded(after moment: MomentDTO) async {
        guard hasMore, !loadingMore, moment.id == moments.last?.id else { return }
        loadingMore = true
        defer { loadingMore = false }
        await read(cursor: cursor)
    }

    private func read(cursor: String?) async {
        let number = reads
        do {
            let page: ReinventedAtlasPage = try await APIClient.shared.request(ReinventedEndpoints.atlas(cursor: cursor))
            // A next page asked before the list was read again from the top (I-M6): its answer belongs to the list
            // that was, and its cursor would send the new list past rows it never showed.
            guard number == reads else { return }
            moments = cursor == nil ? page.moments : moments + page.moments.filter { new in !moments.contains { $0.id == new.id } }
            self.cursor = page.nextCursor
            hasMore = page.nextCursor != nil
            phase = .loaded
        } catch {
            if case APIError.forbidden = error { await PulseReinventedFlags.shared.recheck() }
            if cursor == nil, moments.isEmpty { phase = .failed }
        }
    }

    /// Delete for good. Nil when done, else the words to show.
    func deleteForGood(_ moment: MomentDTO) async -> String? {
        do {
            _ = try await APIClient.shared.request(ReinventedEndpoints.deleteForGood(id: moment.id))
            moments.removeAll { $0.id == moment.id }
            return nil
        } catch let APIError.clientError(status, message) where status == 409 {
            return Self.serverWords(message) ?? "This Moment is being reviewed. You can delete it for good once the review is done."
        } catch {
            if case APIError.forbidden = error { await PulseReinventedFlags.shared.recheck() }
            return "Couldn't delete it. Try again."
        }
    }

    private static func serverWords(_ body: String?) -> String? {
        guard let data = body?.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return (json["message"] as? String) ?? (json["error"] as? String)
    }

    static func dayWords(_ date: Date?) -> String {
        guard let date else { return "" }
        if Calendar.current.isDateInToday(date) { return "Today" }
        if Calendar.current.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.weekday(.wide).month(.wide).day())
    }

    static func timeWords(_ date: Date?) -> String {
        date?.formatted(.dateTime.hour().minute()) ?? ""
    }
}

/// One line of a day's photos, by its first one's id.
private struct PhotoLine: Identifiable {
    let id: String
    let photos: [MomentDTO]
}

/// My Atlas by date, in the list's place.
struct ReinventedAtlasView: View {
    @Bindable var model: ReinventedAtlasModel
    let onOpen: (MomentDTO) -> Void
    /// One of the person's published or saved posts, opened from Posts.
    let onOpenPost: (String) -> Void
    @State private var posts = ReinventedAtlasPostsModel()
    /// "Went because of you" (CONTRACT 8c), read beside the Atlas.
    @State private var strands = ReinventedStrandsModel()
    /// The strands the reader is in, each theirs to take back (CONTRACT 8c, the follower's side).
    @State private var strandsMine = ReinventedStrandsMineModel()
    @State private var keys = ReinventedListKeys()
    /// The width the photos have, for their lines; read only where a big screen is possible.
    @State private var gridWidth: CGFloat = 0

    /// 3 across on phones, in the list window (306 to 380 pt) and in a 320 pt iPad window; more where the Atlas spans a
    /// wider screen (the tray of an iPad window under the list window's width).
    private var columns: [GridItem] {
        WideLayout.gridColumns(phone: 3, minimum: 86, spacing: 6)
    }

    /// How many photos stand in a line, as `columns` has them; three until the width is known.
    private var across: Int {
        gridWidth > 0 ? WideLayout.gridColumnCount(width: gridWidth, phone: 3, minimum: 86, spacing: 6) : 3
    }

    /// The photos line by line as they lie on the page, each day starting a new line.
    private var keyLines: [ReinventedKeyLine] {
        guard WideLayout.isBigScreen else { return [] }
        return model.days.flatMap { day in
            photoLines(of: day.moments).map { ReinventedKeyLine(id: $0.id, rows: $0.photos.map(\.id)) }
        }
    }

    private func photoLines(of moments: [MomentDTO]) -> [PhotoLine] {
        moments.inLines(of: across).map { PhotoLine(id: $0[0].id, photos: $0) }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            HStack {
                Spacer(minLength: 0)
                ReinventedAtlasShelfPill(showsPosts: $model.showsPosts)
            }
            .padding(.horizontal, Spacing.s4)
            if model.showsPosts {
                ReinventedAtlasPostsView(model: posts, onOpenPost: onOpenPost)
            } else {
                moments
            }
        }
        .task { await model.load() }
        .task { await strands.load() }
        .task { await strandsMine.load() }
    }

    /// My Atlas as it was: the person's kept Moments by day.
    private var moments: some View {
        Group {
            switch model.phase {
            case .loading:
                // The grid's own shape while it loads.
                LazyVGrid(columns: columns, spacing: 6) {
                    ForEach(0..<9, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .fill(Theme.Color.appSurfaceRaised)
                            .aspectRatio(3 / 4, contentMode: .fit)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Loading your Atlas")
            case .failed:
                VStack(spacing: Spacing.s3) {
                    Text("Your Atlas couldn't load.")
                        .pulseFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Button("Try again") { Task { await model.load() } }
                        .accessibilityIdentifier("reinventedAtlas.retry")
                }
                .frame(maxWidth: .infinity, minHeight: 160)
            case .loaded:
                ScrollViewReader { proxy in
                    ScrollView { loaded(proxy).modifier(ReinventedRaisesSheet()) }
                        .refreshable {
                            await model.load()
                            await strands.load()
                            await strandsMine.load()
                        }
                        .modifier(ReinventedListArrowKeys(keys: keys, lines: keyLines, proxy: proxy) { id in
                            if let moment = model.moments.first(where: { $0.id == id }) { onOpen(moment) }
                        })
                }
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .accessibilityIdentifier("reinventedAtlas")
    }

    private func loaded(_ proxy: ScrollViewProxy) -> some View {
        LazyVStack(alignment: .leading, spacing: Spacing.s3) {
            ReinventedAtlasSearch(onOpenOwn: onOpen, model: model.search, text: $model.searched) // phase 4: Atlas search (CONTRACT 9b)
            Text("My Atlas: every Moment you take is kept here for you alone, after it fades for everyone else.")
                .pulseFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            // Strands (CONTRACT 8c): "Dana went because of your Moment", private to you; nothing when there are none.
            ReinventedWentBecauseOfYou(model: strands)
            ReinventedStrandsYoureIn(model: strandsMine)
            if model.moments.isEmpty {
                Text("Nothing here yet. The Moments you post from now on are kept here.")
                    .pulseFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .padding(.vertical, Spacing.s6)
                    .accessibilityIdentifier("reinventedAtlas.empty")
            }
            ForEach(model.days, id: \.day) { day in
                Text(day.day)
                    .pulseFont(15, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                if WideLayout.mayBeBigScreen {
                    // Each line is a row of this one lazy stack: the arrow keys find a line there before it is laid out,
                    // which a photo in a day's own lazy grid is not.
                    ForEach(photoLines(of: day.moments)) { line in
                        lineOfPhotos(line)
                            // 6 pt between two lines, half of it each one's: the keys' ring is whole at both edges.
                            .padding(.top, line.id == day.moments.first?.id ? 0 : (6 - Spacing.s3) / 2)
                            .padding(.bottom, line.photos.last?.id == day.moments.last?.id ? 0 : (6 - Spacing.s3) / 2)
                    }
                } else {
                    LazyVGrid(columns: columns, spacing: 6) {
                        ForEach(day.moments) { photo($0) }
                    }
                }
            }
            if model.loadingMore {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { if WideLayout.mayBeBigScreen { measured($0, proxy) } }
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s6)
    }

    /// With another number of photos in a line nearly every line is a new one: the list goes back to the photo that was first
    /// on the screen. Near its top it keeps its head.
    private func measured(_ width: CGFloat, _ proxy: ScrollViewProxy) {
        let was = across
        let first = gridWidth > 0 ? model.moments.first { keys.onScreen.contains($0.id) }?.id : nil
        gridWidth = width
        guard let first, first != model.moments.first?.id, across != was,
              let line = keyLines.first(where: { $0.rows.contains(first) }) else { return }
        Task { proxy.scrollTo(line.id, anchor: .top) }
    }

    /// As `columns` lays a line: the last one's photos are as wide as the others'.
    private func lineOfPhotos(_ line: PhotoLine) -> some View {
        HStack(alignment: .top, spacing: 6) {
            ForEach(line.photos) { photo($0).frame(maxWidth: .infinity) }
            ForEach(line.photos.count..<max(across, line.photos.count), id: \.self) { _ in
                Color.clear.frame(maxWidth: .infinity, maxHeight: 1)
            }
        }
    }

    private func photo(_ moment: MomentDTO) -> some View {
        card(moment)
            .reinventedKeyLine(moment.id, keys)
            .task { await model.loadMoreIfNeeded(after: moment) }
    }

    private func card(_ moment: MomentDTO) -> some View {
        Button {
            keys.opened(moment.id)
            onOpen(moment)
        } label: {
            ReinventedAtlasPicture(moment: moment)
                .aspectRatio(3 / 4, contentMode: .fill)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(alignment: .bottomLeading) {
                    Text(ReinventedAtlasModel.timeWords(moment.createdAtDate))
                        .pulseFont(11, weight: .semibold)
                        .foregroundStyle(.white)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(Color.black.opacity(0.5)))
                        .padding(5)
                }
                .contentShape(Rectangle())
                .modifier(ReinventedOpenTrait())
                .reinventedKeyRing(keys, row: moment.id, shows: "moment-\(moment.id)", cornerRadius: 10)
                .pointerLift(cornerRadius: 10)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Self.spoken(moment))
        .accessibilityIdentifier("reinventedAtlas.moment.\(moment.id)")
    }

    static func spoken(_ moment: MomentDTO) -> String {
        [ReinventedAtlasModel.timeWords(moment.createdAtDate), moment.placeLabel, moment.caption ?? moment.text ?? ""]
            .filter { !$0.isEmpty }
            .joined(separator: ", ")
    }
}

/// A kept Moment's picture: the photo, a video's poster, or the text card.
struct ReinventedAtlasPicture: View {
    let moment: MomentDTO
    /// The opened Moment's picture (bigger words) rather than a tile of the grid.
    var large = false

    var body: some View {
        switch moment.kind {
        case .text:
            // The card's colors and words, sized for a tile (today's card is drawn for a whole screen).
            let colors = MomentsPalette.card(moment.background ?? "teal")
            LinearGradient(colors: [colors.top, colors.bottom], startPoint: UnitPoint(x: 0.33, y: 0), endPoint: UnitPoint(x: 0.67, y: 1))
                .overlay {
                    Text(moment.text ?? "")
                        .pulseFont(large ? 24 : 14, weight: .semibold)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.white)
                        .lineLimit(large ? 8 : 5)
                        .minimumScaleFactor(0.8)
                        .padding(large ? Spacing.s6 : Spacing.s2)
                }
        case .photo, .video:
            let url = moment.kind == .video ? moment.poster ?? moment.media : moment.media
            Color.clear.overlay {
                CachedAsyncImage(url: url, keepsOnDisk: false, maxPixelSize: large ? 1600 : 720) { image in
                    image.resizable().scaledToFill()
                } placeholder: { Theme.Color.appSurfaceRaised }
            }
            .clipped()
        }
    }
}

/// One kept Moment, opened from the Atlas or its pin: when and where, its words, and Delete for good.
struct ReinventedAtlasItem: View {
    let moment: MomentDTO
    let model: ReinventedAtlasModel
    /// In the window over the map, where anybody else's kept Moment opens too, laid out as theirs (`ReinventedKeptWindow`);
    /// else in a sheet.
    var inWindow = false
    var laid: ReinventedPostWindowHost.Layout?
    let onClose: () -> Void
    @State private var asking = false
    @State private var busy = false
    @State private var error: String?
    @State private var insights: InsightsPath?
    /// The sheet's own width, read only where a big screen is possible.
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Group {
            if inWindow { ReinventedKeptWindow(moment: moment, laid: laid) { details } } else { card }
        }
        .background(Theme.Color.appBg)
        // Esc keeps the Moment while the question is asked, then closes. In the window over the map Esc is the window's.
        .closesOnEscape(asking ? "Keep it" : "Close", enabled: !inWindow && !busy) {
            if asking { asking = false } else { onClose() }
        }
        .accessibilityIdentifier("reinventedAtlas.item")
    }

    private var card: some View {
        let beside = ReinventedKeptPicture.size(of: moment, inPage: width, textSize: dynamicTypeSize)
        // One tree either way, so a fold keeps "Delete for good" where it was.
        let layout = beside == nil
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s3))
            : AnyLayout(HStackLayout(alignment: .top, spacing: WideLayout.gap))
        return layout {
            picture(beside: beside)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .layoutPriority(1)
            details
        }
        .padding(Spacing.s4)
        .frame(minWidth: 0, maxWidth: WideLayout.isBigScreen ? .infinity : nil, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { if WideLayout.mayBeBigScreen { width = $0 } }
    }

    /// Whole on a big screen, where it gives way to the details in a low window; on a phone as it was.
    @ViewBuilder
    private func picture(beside: CGSize?) -> some View {
        if WideLayout.isBigScreen {
            let height = beside?.height ?? ReinventedKeptPicture.height(across: width)
            ReinventedKeptPicture(moment: moment)
                .frame(minWidth: beside?.width, maxWidth: beside?.width ?? .infinity)
                .frame(minHeight: 200, idealHeight: height, maxHeight: height)
        } else {
            ReinventedAtlasPicture(moment: moment, large: true)
                .frame(maxWidth: .infinity)
                .frame(height: 300)
        }
    }

    private var details: some View {
        // On a phone the card doesn't scroll: a long caption is cut there, as it was, and leaves the buttons their room.
        let whole = WideLayout.isBigScreen
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(ReinventedAtlasModel.dayWords(moment.createdAtDate))
                .pulseFont(17, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: whole)
            Text([ReinventedAtlasModel.timeWords(moment.createdAtDate), moment.placeLabel].filter { !$0.isEmpty }.joined(separator: " · "))
                .pulseFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: whole)
            if let caption = moment.caption, !caption.isEmpty {
                Text(caption)
                    .pulseFont(15)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: whole)
            }
            Text("Only you see your Atlas.")
                .pulseFont(13)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: whole)
            if let error {
                Text(error)
                    .pulseFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: whole)
                    .accessibilityIdentifier("reinventedAtlas.error")
            }
            Spacer(minLength: 0)
            actions
        }
    }

    @ViewBuilder private var actions: some View {
        if asking {
            Text("Delete this Moment for good? Its picture is removed now and can't come back.")
                .pulseFont(14)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Spacing.s3) {
                Button(busy ? "Deleting…" : "Delete for good", role: .destructive) { Task { await remove() } }
                    .buttonStyle(.borderedProminent)
                    .tint(Theme.Color.error)
                    .disabled(busy)
                    .accessibilityIdentifier("reinventedAtlas.confirmDelete")
                Button("Keep it") { asking = false }
                    .buttonStyle(.bordered)
                    .disabled(busy)
                    .accessibilityIdentifier("reinventedAtlas.keep")
            }
        } else {
            // One under the other where larger text needs the room.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Spacing.s3) { ways }
                VStack(alignment: .leading, spacing: Spacing.s3) { ways }
            }
            .buttonStyle(.bordered)
            .insightsSheet($insights)
        }
    }

    @ViewBuilder private var ways: some View {
        Button("Close", action: onClose).accessibilityIdentifier("reinventedAtlas.close")
        Button("View insights") { insights = InsightsPath(path: "moment/\(moment.id)") }
            .accessibilityIdentifier("reinventedAtlas.insights")
        Button("Delete for good", role: .destructive) { asking = true }
            .tint(Theme.Color.error)
            .accessibilityIdentifier("reinventedAtlas.delete")
    }

    private func remove() async {
        busy = true
        error = nil
        if let words = await model.deleteForGood(moment) {
            error = words
            busy = false
            asking = false
        } else {
            onClose()
        }
    }
}
