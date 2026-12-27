//
//  StoryAsideRoom.swift
//  Pantopus
//
//  The room beside a story's column for its sources and "Locals talking"
//  (`StoryReaderPage`): on the open iPhone Duo the page past its fold, on an
//  iPad a third of the page or so. A narrower page, and the accessibility text
//  sizes, have none: the two stand under the brief, as on a phone.
//

import SwiftUI

struct StoryAsideRoom {
    let width: CGFloat
    /// The fold itself, kept clear; none elsewhere.
    let gap: CGFloat

    /// A phone's width for the replies, and a column for the story that is wider than a phone's.
    private static let narrowest: CGFloat = 320
    private static let story: CGFloat = 540

    private init(width: CGFloat, gap: CGFloat) {
        self.width = width
        self.gap = gap
    }

    @MainActor
    init?(width: CGFloat, hinge: PlaceHinge?, typeSize: DynamicTypeSize) {
        guard WideLayout.isBigScreen, !typeSize.isAccessibilitySize else { return nil }
        if let hinge, hinge.minX >= Self.narrowest, width - hinge.maxX >= Self.narrowest {
            self.init(width: width - hinge.maxX, gap: hinge.maxX - hinge.minX)
        } else if width >= Self.story + Self.narrowest {
            self.init(width: min(420, max(Self.narrowest, (width * 0.32).rounded())), gap: 0)
        } else {
            return nil
        }
    }

    /// The side column where a page is too narrow for it, for as long as something covers the page (`isCovered`).
    static func squeezed(into width: CGFloat) -> StoryAsideRoom {
        StoryAsideRoom(width: min(narrowest, width / 2), gap: 0)
    }

    /// Something is open over the page: a reply's photo, "Delete this reply?", the text settings. The replies are made
    /// anew where they move, and what they opened would close with them, so they move once it has closed.
    /// `sceneID`: the page's own window (`\.appSceneID`), which with two side by side may not be the one in use.
    @MainActor
    static func isCovered(in sceneID: String?) -> Bool {
        let own = sceneID.flatMap { AppScenes.scene(withID: $0) }.flatMap { $0.keyWindow ?? $0.windows.first { !$0.isHidden } }
        return (own ?? AppScenes.currentWindow)?.rootViewController?.presentedViewController != nil
    }
}
