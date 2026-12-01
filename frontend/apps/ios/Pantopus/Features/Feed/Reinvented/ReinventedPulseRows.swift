//
//  ReinventedPulseRows.swift
//  Pantopus
//
//  "Pulse, reinvented": the new Pulse's list as drawn, from what `ReinventedPulseModel` holds (its file is at its length
//  limit). Each band's line where the band changes, Explore's two headings, and one row for a Retake, a sky piece or a
//  pinboard, whichever of its pieces comes first.
//

import Foundation

extension ReinventedPulseModel {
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
            case let .post(post): if let card = cardsById[post.id] { rows.append(.post(card, why: why[item.id])) }
            }
        }
        return rows
    }
}
