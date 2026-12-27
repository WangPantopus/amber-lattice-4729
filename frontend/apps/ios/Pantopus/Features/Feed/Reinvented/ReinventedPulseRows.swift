//
//  ReinventedPulseRows.swift
//  Pantopus
//
//  "Pulse, reinvented": the new Pulse's list as drawn, from what `ReinventedPulseModel` holds (its file is at its length
//  limit). Each band's line where the band changes, Explore's two headings, one row for a Retake, sky piece or pinboard,
//  and a person's Moments side by side stacked into one tile of the 2-column Moment Mosaic.
//

import Foundation

extension ReinventedPulseModel {
    /// One row of the list: a band's line, a heading (Explore's "Today, elsewhere"), a Moment, or a post; in Explore
    /// each item carries why it is there.
    enum Row: Identifiable {
        case band(ReinventedBandDTO)
        case heading(String)
        case moment(MomentDTO, why: String?, kept: Bool)
        case post(PulsePostCardContent, why: String?)

        var id: String {
            switch self {
            case let .band(band): "band-\(band.band)"
            case let .heading(words): "heading-\(words)"
            case let .moment(moment, _, _): "moment-\(moment.id)"
            case let .post(card, _): "post-\(card.id)"
            }
        }
    }

    var isEmpty: Bool {
        items.isEmpty
    }

    /// Hidden, or its author muted, anywhere in the app: the row isn't drawn, and the ones around it stay.
    static func shows(_ post: FeedPostDTO) -> Bool {
        FeedModerationStore.shared.isVisible(postId: post.id, userId: post.userId, businessAuthorId: post.businessAuthorId)
    }

    /// How many posts of the last read have left the list since: hidden, or their author muted.
    var leftList: Int {
        items.count { item in
            if case let .post(post) = item.content { !Self.shows(post) } else { false }
        }
    }

    /// What follows a hide or a mute from a card.
    static var takeOut: ProfilePostTakeOut {
        ProfilePostTakeOut(
            hidden: { ReinventedViewerPresenter.shared.postHidden() },
            muted: { ReinventedViewerPresenter.shared.authorChanged() }
        )
    }

    /// The person watching (for "Pass it on", never on their own post).
    var viewer: String? {
        viewerId
    }

    /// A post's travel (CONTRACT 8f): who passed it on or carried it here, an Eyes-on Ask's window.
    func travel(of postId: String) -> ReinventedTravelDTO? {
        items.first { $0.id == postId }?.travel
    }

    /// The Moment's author is the person watching.
    func isMine(_ moment: MomentDTO) -> Bool {
        moment.author.id == viewerId
    }

    /// The list as drawn: each band's line where the band changes, then its items.
    var rows: [Row] {
        let cardsById = Dictionary(cards.cards.map { ($0.id, $0) }) { first, _ in first }
        var rows: [Row] = []
        var lastBand: String?
        // A Retake is one row (CONTRACT 8e): its first frame in the list opens the whole Retake.
        var retakes = Set<String>()
        var skies = Set<String>()
        var boards = Set<String>()
        var headed = Set<Bool>() // Explore's two headings, each said once
        for (index, item) in items.enumerated() {
            if case let .moment(moment) = item.content, let retake = moment.together.retake,
               !retakes.insert(retake.startId).inserted { continue }
            // A sky piece is one row too (CONTRACT 8h): its first photo in the list opens the piece.
            if case let .moment(moment) = item.content, moment.together.retake == nil, let sky = moment.together.convergence,
               !skies.insert(sky.id).inserted { continue }
            // A pinboard is one row too (CONTRACT 8i): its newest piece in the list opens the board.
            if case let .moment(moment) = item.content, moment.together.retake == nil, moment.together.convergence == nil,
               let board = moment.together.pinboard, !boards.insert(board.startId).inserted { continue }
            // Each heading goes before the first row of its part that is drawn (I-M1): tied to the part's first item, it
            // was dropped when that item was one of the rows left out above.
            if reach == "explore", pickedCount > 0, headed.insert(index < pickedCount).inserted {
                rows.append(.heading(index < pickedCount ? "Today, elsewhere" : "New elsewhere"))
            }
            if let band = item.band, band != lastBand, let line = bands.first(where: { $0.band == band }) {
                rows.append(.band(line))
                lastBand = band
            }
            switch item.content {
            case let .moment(moment): rows.append(.moment(moment, why: why[item.id], kept: item.kept))
            case let .post(post): if let card = cardsById[post.id], Self.shows(post) { rows.append(.post(card, why: why[item.id])) }
            }
        }
        return rows
    }

    /// Marks Moments watched in the viewer so grid rings immediately reflect seen state without a disruptive list reload.
    func markSeen(_ ids: Set<String>) {
        guard !ids.isEmpty else { return }
        seenIds.formUnion(ids)
    }
}

// MARK: - The list as drawn (Mosaic lines & same-author burst stacking)

/// A fading Moment (or stacked same-author burst) in the list, with why it is there (Explore).
struct ReinventedMomentCell {
    let moment: MomentDTO
    let extras: [MomentDTO]
    let why: String?
    /// Its row id in `ReinventedPulseModel.rows`: what a pin tap scrolls to.
    let rowId: String
    /// All row ids folded into this tile (so a map pin for any stacked Moment scrolls straight to this tile).
    let rowIds: [String]
    /// True once every Moment in this tile has been watched.
    let seen: Bool

    init(
        moment: MomentDTO,
        extras: [MomentDTO] = [],
        why: String?,
        rowId: String,
        rowIds: [String]? = nil,
        seen: Bool? = nil
    ) {
        self.moment = moment
        self.extras = extras
        self.why = why
        self.rowId = rowId
        self.rowIds = rowIds ?? [rowId]
        self.seen = seen ?? moment.seen
    }

    var allMoments: [MomentDTO] {
        [moment] + extras
    }

    var count: Int {
        1 + extras.count
    }

    func shows(_ target: String) -> Bool {
        rowIds.contains(target)
    }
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

    private struct Entry {
        let moment: MomentDTO
        let why: String?
        let rowId: String
    }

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
        case let .pair(first, second): first.shows(rowId) || second.shows(rowId)
        case let .lead(cell), let .waiting(cell): cell.shows(rowId)
        }
    }

    /// The posts' and Moments' rows it shows; none for a band's label or a heading.
    var things: [String] {
        switch self {
        case .row(.band), .row(.heading): []
        case let .row(row): [row.id]
        case let .pair(first, second): first.rowIds + second.rowIds
        case let .lead(cell), let .waiting(cell): cell.rowIds
        }
    }

    /// Every stacked fading-Moment cell across `rows`, in display order (shared by the grid and the continuous viewer stream).
    static func stackedCells(of rows: [ReinventedPulseModel.Row], seenIds: Set<String> = []) -> [ReinventedMomentCell] {
        var result: [ReinventedMomentCell] = []
        var run: [Entry] = []
        func flush() {
            guard !run.isEmpty else { return }
            result.append(contentsOf: collapse(run, seenIds: seenIds))
            run = []
        }
        for row in rows {
            if case let .moment(moment, why, kept) = row, !kept {
                run.append(Entry(moment: moment, why: why, rowId: row.id))
            } else {
                flush()
            }
        }
        flush()
        return result
    }

    /// The rows as lines. `growing`: more pages will come without being asked for. `single`: one Moment to a row, for
    /// the largest text sizes.
    static func lines(
        of rows: [ReinventedPulseModel.Row],
        growing: Bool,
        single: Bool,
        seenIds: Set<String> = []
    ) -> [ReinventedPulseLine] {
        var lines: [ReinventedPulseLine] = []
        var run: [Entry] = []
        func close(atEnd: Bool) {
            let collapsed = collapse(run, seenIds: seenIds)
            run = []
            var cells = collapsed[...]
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
                run.append(Entry(moment: moment, why: why, rowId: row.id))
            } else {
                close(atEnd: false)
                lines.append(.row(row))
            }
        }
        close(atEnd: true)
        return lines
    }

    /// Folds a person's fading Moments that stand next to each other in one run (one band) into a single stacked tile, as
    /// the web does (`stackFadingBursts`). Only neighbours fold, so the list keeps its order (nearest first) and a page that
    /// comes while scrolling can only add to the last tile, in the bottom row. A step deck, a Retake, a sky piece and a
    /// pinboard never fold.
    private static func collapse(_ run: [Entry], seenIds: Set<String>) -> [ReinventedMomentCell] {
        var buckets: [[Entry]] = []
        var lastAuthor: String?
        for entry in run {
            let m = entry.moment
            let stackable = entry.why == nil
                && !m.author.id.isEmpty
                && m.author.kind != .pantopus
                && m.layers.deck == nil
                && m.together.retake == nil
                && m.together.convergence == nil
                && m.together.pinboard == nil
            if stackable, m.author.id == lastAuthor, !buckets.isEmpty {
                buckets[buckets.count - 1].append(entry)
            } else {
                buckets.append([entry])
            }
            lastAuthor = stackable ? m.author.id : nil
        }
        return buckets.map { entries in
            let isSeen: (MomentDTO) -> Bool = { $0.seen || seenIds.contains($0.id) }
            // Keep the first unseen Moment on top so a burst stays fresh while anything in it is unwatched.
            let leadIndex = entries.firstIndex { !isSeen($0.moment) } ?? 0
            let lead = entries[leadIndex]
            let extras = entries.enumerated().compactMap { $0.offset == leadIndex ? nil : $0.element.moment }
            let allSeen = entries.allSatisfy { isSeen($0.moment) }
            return ReinventedMomentCell(
                moment: lead.moment,
                extras: extras,
                why: lead.why,
                rowId: entries[0].rowId,
                rowIds: entries.map(\.rowId),
                seen: allSeen
            )
        }
    }
}

extension ReinventedPulseModel {
    /// The post whose first photo carries a stamp, playable items or dots, for its grid and viewer; nil for others.
    func cover(of postId: String) -> PostMediaCover? {
        guard let item = items.first(where: { $0.id == postId }), item.placed, case let .post(post) = item.content else { return nil }
        return PostMediaCover(postId: post.id, authorId: post.userId ?? "", placed: true)
    }
}

// MARK: - "Alive elsewhere" (2026-11-30)

extension ReinventedPulseModel {
    /// The band the server puts Explore's items under after a thin Around me.
    nonisolated static let elsewhereBand = "elsewhere"

    /// Nothing of the reader's own area: no item, or only "Alive elsewhere · Explore", which the server adds after a
    /// thin Around me. The wider first look looks past that shelf.
    var isLocallyEmpty: Bool {
        items.allSatisfy { $0.band == Self.elsewhereBand }
    }

    /// The list says that it is quiet here: not over posts from other towns while no place of the person's is known.
    var saysQuiet: Bool {
        isLocallyEmpty && !(placeUnknown && !items.isEmpty)
    }

    /// Everything within reach, as drawn, has something of the person's own area.
    var holdsOwnArea: Bool {
        items.contains(where: \.isOfOwnArea)
    }
}

extension ReinventedListItemDTO {
    /// Under one of the distance headings of Around me's whole list. The person's own new post put on top and a notice for
    /// everyone have none; posts without a place and Explore's shelf have their own.
    var isOfOwnArea: Bool {
        band != nil && band != "no_place" && band != ReinventedPulseModel.elsewhereBand
    }
}

extension ReinventedListResponse {
    /// The whole list has something of the person's own area; never without a place to read around.
    var holdsOwnArea: Bool {
        !needsPlace && items.contains(where: \.isOfOwnArea)
    }

    /// It holds anything besides Explore's shelf.
    var holdsRows: Bool {
        items.contains { $0.band != ReinventedPulseModel.elsewhereBand }
    }
}

extension ReinventedPulseList {
    /// The one line over a post that stays: its kind (`ReinventedPostKind`), or an Around you story's topic.
    static func status(of card: PulsePostCardContent) -> String {
        card.story?.topic ?? card.postKind.line(
            answers: card.commentCount,
            wantToGo: card.reaction.signals.map { PostSignalStore.shared.shown($0).count(of: .wantToGo) } ?? 0,
            going: card.reaction.likeCount
        )
    }
}
