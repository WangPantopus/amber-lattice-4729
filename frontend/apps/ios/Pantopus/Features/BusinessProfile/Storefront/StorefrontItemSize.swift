//
//  StorefrontItemSize.swift
//  Pantopus
//
//  Where the parts of an item's sheet (`StorefrontItemSheet`) stand on a big screen, and how large the sheet is.
//

import SwiftUI

/// Where an item's parts stand in two columns, so that both sides end about level.
@MainActor
struct StorefrontItemPlaces {
    /// The price and what it is: under the photo, or at the top of the other side where there is nothing to choose.
    var words = PlaceColumn.leading
    /// Without a photo, so many groups of choices follow the words on the left.
    var choicesLeft = 0
    /// What to say about it, and how many.
    var rest = PlaceColumn.trailing

    /// The words, and the note with how many, at the default text size.
    private static let wordsHeight: CGFloat = 100
    private static let restHeight: CGFloat = 156

    /// `column`: a column's width, which is the photo's height.
    init(_ item: StorefrontItem, column: CGFloat) {
        let choices = item.options.map(Self.height)
        if item.imageURL != nil {
            if choices.isEmpty { words = .trailing }
            rest = choices.reduce(0, +) <= column + Self.wordsHeight ? .trailing : .leading
        } else {
            let all = choices.reduce(Self.restHeight, +)
            // How far apart the two sides end with so many groups on the left.
            let apart = (0...choices.count).map { abs(Self.wordsHeight - all + 2 * choices.prefix($0).reduce(0, +)) }
            choicesLeft = apart.indices.min { apart[$0] < apart[$1] } ?? 0
        }
    }

    /// Too many choices for a small card.
    static func isLong(_ item: StorefrontItem) -> Bool {
        item.options.count > 1 && item.options.map(height).reduce(0, +) > 440
    }

    /// A group's title and a row for each of its choices.
    private static func height(_ group: StorefrontModifierGroupDTO) -> CGFloat {
        42 + 54 * CGFloat(group.options.count)
    }
}

/// The item sheet's size: sized to the item on an iPad and by its detents on a phone, unless the sheet it is in sizes
/// itself; the drag handle shows either way.
struct StorefrontItemSheetSize: ViewModifier {
    let sizesItself: Bool
    let detents: Set<PresentationDetent>
    let groups: Int
    let choices: Int
    /// With "How you can get it" among them.
    let saysHow: Bool
    /// Without the choices, the note and how many.
    let isSoldOut: Bool
    let watchHeight: CGFloat
    /// How tall what is in it is, for one that is as wide as a page on an iPad; nil for a small card.
    let pageHeight: CGFloat?
    /// The iPad card's height at the default text size: the picture, a note, how many and the button, and a title for
    /// each group of choices with a row for each choice.
    @ScaledMetric(relativeTo: .body) private var plainHeight: CGFloat = 440
    @ScaledMetric(relativeTo: .body) private var groupHeight: CGFloat = 46
    @ScaledMetric(relativeTo: .body) private var choiceHeight: CGFloat = 54
    @ScaledMetric(relativeTo: .body) private var howHeight: CGFloat = 200
    @ScaledMetric(relativeTo: .body) private var soldOutHeight: CGFloat = 300

    private var idealHeight: CGFloat {
        if isSoldOut { return soldOutHeight + watchHeight }
        return plainHeight + groupHeight * CGFloat(groups) + choiceHeight * CGFloat(choices) + (saysHow ? howHeight : 0)
            + (watchHeight > 0 ? watchHeight + Spacing.s5 : 0)
    }

    func body(content: Content) -> some View {
        if sizesItself, let pageHeight {
            content
                .quoteCardHeight(pageHeight)
                .presentationSizingPageFittedOnIPad(detents, dragIndicator: .visible)
        } else if sizesItself {
            content
                .frame(idealHeight: idealHeight)
                .presentationDetentsFittingContentOnIPad(detents, dragIndicator: .visible)
        } else {
            content.presentationDragIndicator(.visible)
        }
    }
}
