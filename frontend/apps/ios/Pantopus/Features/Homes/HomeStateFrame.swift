//
//  HomeStateFrame.swift
//  Pantopus
//
//  A Home page's loading or error state inside its scrolling page. On a phone it is 400 pt tall, as drawn. On a big
//  screen (an iPad window, the open iPhone Duo) a fixed 400 pt left the state in a band at the top of a tall page, so
//  there it takes most of the page's visible height and sits in its middle.
//

import SwiftUI

extension View {
    /// 400 pt tall on a phone; most of the visible page on a big screen (`WideLayout.isBigScreen`).
    func homeStateFrame() -> some View {
        containerRelativeFrame(.vertical) { length, _ in
            WideLayout.isBigScreen ? max(400, (length * 0.8).rounded()) : 400
        }
    }
}
