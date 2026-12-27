//
//  HomeStateFrame.swift
//  Pantopus
//
//  A Home page's error or missing state inside its scrolling page. On a phone it is 400 pt tall, as drawn. On a big
//  screen (an iPad window, the open iPhone Duo) a fixed 400 pt left the state in a band at the top of a tall page, so
//  there it takes most of the page's visible height and sits in its middle.
//

import SwiftUI

extension View {
    /// 400 pt tall on a phone; most of the visible page on a big screen (`WideLayout.isBigScreen`).
    func homeStateFrame() -> some View {
        // Read here, in the body that calls it, so opening or closing the Duo redraws it; the length closure runs in
        // layout, where the read isn't followed.
        let bigScreen = WideLayout.isBigScreen
        return containerRelativeFrame(.vertical) { length, _ in
            bigScreen ? max(400, (length * 0.8).rounded()) : 400
        }
    }
}
