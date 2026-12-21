//
//  MomentsStudioDuo.swift
//  Pantopus
//
//  "Pulse, reinvented", the Studio on the iPhone Duo held open sideways (flat or
//  half folded like a book; LEAD-9, 2026-11-28, for the founder's ninth point):
//  the canvas whole in the left screen, the X, the tool rail, the caption and
//  the bar in the right screen, nothing under the fold. The closed Duo and every
//  phone keep the Studio as it is; the open Duo held upright or standing as a
//  table keeps today's Post screen (`MomentsStudioComposer`).
//

import SwiftUI

extension MomentsStudioRoom {
    /// The open Duo held sideways: the left screen, from the safe area's top to its bottom, up to the fold.
    static func besideFold(_ duo: MomentsDuoScreen, top: CGFloat) -> CGRect? {
        guard duo.pose.isWide, let fold = duo.divide, fold.minX > 120 else { return nil }
        let bottom = duo.size.height - duo.insets.bottom
        guard bottom > top + 120 else { return nil }
        return CGRect(x: 0, y: top, width: fold.minX, height: bottom - top)
    }
}

/// The Studio's controls on the open Duo held sideways: moved past the fold into the right screen, and the canvas's
/// room set to the left screen. Anywhere else nothing changes.
struct MomentsStudioBesideFold: ViewModifier {
    let room: MomentsStudioRoom
    @Environment(\.momentsDuoScreen) private var duo

    func body(content: Content) -> some View {
        let fold = duo.pose.isWide ? duo.divide : nil
        content
            // The controls' own frame starts at the safe area's leading edge; past the fold by the card's 7.5 pt.
            .padding(.leading, fold.map { max($0.maxX + 7.5 - duo.insets.leading, 0) } ?? 0)
            .onChange(of: StudioFoldKey(duo: duo, top: room.top), initial: true) { _, key in
                room.besideFold = MomentsStudioRoom.besideFold(key.duo, top: key.top)
            }
    }
}

private struct StudioFoldKey: Equatable {
    let duo: MomentsDuoScreen
    let top: CGFloat
}
