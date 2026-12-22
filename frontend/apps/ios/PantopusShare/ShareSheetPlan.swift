//
//  ShareSheetPlan.swift
//  PantopusShare
//
//  Where things go on the extension's sheet: the cards, and on an iPad and the
//  open iPhone Duo what is being shared above them, wherever the cards leave
//  room for it. Half folded, what is shared takes the half that stands up and
//  the cards the half by the hand. A phone's sheet and the closed Duo's keep
//  their one row of cards in the middle.
//

import CoreGraphics

struct ShareSheetPlan: Equatable {
    /// Less than this, in height or width, shows nothing worth looking at.
    private static let leastThing: CGFloat = 160
    private static let gap: CGFloat = 24
    /// Above and below a phone's row, so its shadows aren't cut.
    private static let shadow: CGFloat = 12

    /// The cards, larger than a phone's; nil for a phone's row, which goes in `row`.
    let grid: ShareCardGrid?
    let row: CGRect
    /// Where what is being shared goes; nil where it isn't shown.
    let thing: CGRect?

    /// `tallest`: the most height what is being shared is worth; nil where it isn't shown at all (phones, the closed Duo).
    init(count: Int, box: CGSize, fold: CGRect?, tallest: CGFloat?) {
        let whole = CGRect(origin: .zero, size: box)
        let sides = fold.flatMap { ShareCardGrid.sides(of: $0, in: box) }
        if let tallest, let fold, let sides, let halves = Self.halves(sides, across: fold.width > fold.height, count: count) {
            grid = halves.cards
            row = whole
            thing = Self.centered(min(tallest, halves.room.height), in: halves.room)
            return
        }
        let cards = ShareCardGrid(count: count, box: box, fold: fold)
        let phone = ShareCardGrid.phoneRow(count: count, box: box).width
        let height = cards?.height(count: count)
            ?? phone * ShareCardGrid.shape + ShareCardGrid.aboveButton + ShareCardGrid.phoneButton
        let room = min(box.height - 2 * ShareCardGrid.margin - Self.gap - height, tallest ?? 0)
        guard sides == nil, count > 0, room >= Self.leastThing else {
            grid = cards
            row = whole
            thing = nil
            return
        }
        // The two together in the middle of the sheet.
        let top = (box.height - room - Self.gap - height) / 2
        let below = CGRect(x: 0, y: top + room + Self.gap, width: box.width, height: height)
        thing = CGRect(x: ShareCardGrid.margin, y: top, width: box.width - 2 * ShareCardGrid.margin, height: room)
        grid = cards?.moved(to: below)
        row = below.insetBy(dx: 0, dy: -Self.shadow)
    }

    /// Half folded: the room for what is shared, and the cards in the other half. Held like a laptop, the upper half stands
    /// up facing the person and the lower one is by the hand; with the fold down the sheet, the cards take the larger side.
    /// Nil where either wouldn't fit.
    private static func halves(_ sides: [CGRect], across: Bool, count: Int) -> (room: CGRect, cards: ShareCardGrid)? {
        let near = across || sides[1].width > sides[0].width ? 1 : 0
        let room = sides[1 - near].insetBy(dx: ShareCardGrid.margin, dy: ShareCardGrid.margin)
        guard room.width >= leastThing, room.height >= leastThing,
              let cards = ShareCardGrid(count: count, in: sides[near]) else { return nil }
        return (room, cards)
    }

    private static func centered(_ height: CGFloat, in room: CGRect) -> CGRect {
        CGRect(x: room.minX, y: room.midY - height / 2, width: room.width, height: height)
    }
}

/// How the cards fill the large sheet an iPad and the open iPhone Duo give the extension: in one row, or in two when that
/// makes them about as large or larger. Nil where it would gain nothing, and on every sheet of a phone and the closed Duo:
/// none is both 500 pt wide and 440 pt tall under the header, whichever way up, so those keep their one row.
struct ShareCardGrid: Equatable {
    /// A phone card's width, the most it gets there.
    static let phoneWidth: CGFloat = 96
    /// A card's height for its width: a phone's screen.
    static let shape: CGFloat = 1.75
    static let aboveButton: CGFloat = 14
    static let button: CGFloat = 38
    static let gap: CGFloat = 20
    static let rowGap: CGFloat = 20
    static let margin: CGFloat = 20
    private static let widest: CGFloat = 200

    let across: Int
    let width: CGFloat
    /// Where the rows are centered: in the whole sheet together, or one each side of the fold.
    let areas: [CGRect]

    /// `fold`: the iPhone Duo's while it is half folded across `box`; no card lies on it. Held like a laptop, the cards are a
    /// row above it and a row below when that makes them no smaller (five do, four are larger in one row). Fewer, or with the
    /// fold down the sheet, take the larger side together.
    init?(count: Int, box: CGSize, fold: CGRect? = nil) {
        guard count > 0 else { return nil }
        if let fold, let sides = Self.sides(of: fold, in: box) {
            let larger = sides[0].width * sides[0].height >= sides[1].width * sides[1].height ? sides[0] : sides[1]
            let together = Self.largest(count: count, box: larger.size)
            let half = (count + 1) / 2
            let apart = sides.map { Self.width(across: half, rows: 1, box: $0.size) }.min() ?? 0
            let splits = count > 3 && fold.width > fold.height && apart >= together.width
            across = splits ? half : together.across
            width = splits ? apart : together.width
            areas = splits ? sides : [larger]
            guard width > 0 else { return nil }
            return
        }
        guard box.width >= 500, box.height >= 440 else { return nil }
        (across, width) = Self.largest(count: count, box: box)
        areas = [CGRect(origin: .zero, size: box)]
        guard width > Self.phoneRow(count: count, box: box).width else { return nil }
    }

    /// All the cards together in `area`, as large as fit there; nil where they'd be smaller than a phone's.
    init?(count: Int, in area: CGRect) {
        guard count > 0 else { return nil }
        (across, width) = Self.largest(count: count, box: area.size)
        areas = [area]
        guard width >= Self.phoneWidth else { return nil }
    }

    private init(_ grid: ShareCardGrid, in area: CGRect) {
        (across, width) = (grid.across, grid.width)
        areas = [area]
    }

    /// The same cards, the rows centered in `area`.
    func moved(to area: CGRect) -> ShareCardGrid {
        ShareCardGrid(self, in: area)
    }

    /// How tall this many cards stand, their rows together.
    func height(count: Int) -> CGFloat {
        let rows = CGFloat((count + across - 1) / across)
        return rows * (width * Self.shape + Self.aboveButton + Self.button) + (rows - 1) * Self.rowGap
    }

    /// The rows centered in one of `areas`.
    func rows<Item>(of items: [Item], in area: Int) -> [[Item]] {
        let rows = stride(from: 0, to: items.count, by: across).map { Array(items[$0..<min($0 + across, items.count)]) }
        return areas.count == 1 ? rows : Array(rows.dropFirst(area).prefix(1))
    }

    /// A phone's button.
    static let phoneButton: CGFloat = 34

    /// A phone's row. All of them show at once: four across at the size of the phone's own share cards, five a little
    /// smaller and closer. Sized for four when there are fewer, so two or three aren't oversized.
    static func phoneRow(count: Int, box: CGSize) -> (width: CGFloat, gap: CGFloat) {
        let across = CGFloat(min(max(count, 4), 5))
        let gap: CGFloat = across > 4 ? 8 : 12
        return (min(phoneWidth, (box.width - 32 - gap * (across - 1)) / across), gap)
    }

    /// One row, or two where that makes the cards about as large or larger.
    private static func largest(count: Int, box: CGSize) -> (across: Int, width: CGFloat) {
        let one = width(across: count, rows: 1, box: box)
        let half = (count + 1) / 2
        let two = width(across: half, rows: 2, box: box)
        // Two rows fill the sheet: worth cards a little smaller.
        return count > 3 && two >= one * 0.9 ? (half, two) : (count, one)
    }

    /// The sheet above and below a fold across it, or left and right of one down it; nil where it isn't inside the sheet.
    static func sides(of fold: CGRect, in box: CGSize) -> [CGRect]? {
        if fold.height > fold.width {
            guard fold.minX > 0, fold.maxX < box.width else { return nil }
            return [
                CGRect(x: 0, y: 0, width: fold.minX, height: box.height),
                CGRect(x: fold.maxX, y: 0, width: box.width - fold.maxX, height: box.height)
            ]
        }
        guard fold.minY > 0, fold.maxY < box.height else { return nil }
        return [
            CGRect(x: 0, y: 0, width: box.width, height: fold.minY),
            CGRect(x: 0, y: fold.maxY, width: box.width, height: box.height - fold.maxY)
        ]
    }

    private static func width(across: Int, rows: Int, box: CGSize) -> CGFloat {
        let cards = CGFloat(across), lines = CGFloat(rows)
        let byWidth = (box.width - 2 * margin - gap * (cards - 1)) / cards
        let byHeight = ((box.height - 2 * margin - rowGap * (lines - 1)) / lines - aboveButton - button) / shape
        return min(byWidth, byHeight, widest).rounded(.down)
    }
}
