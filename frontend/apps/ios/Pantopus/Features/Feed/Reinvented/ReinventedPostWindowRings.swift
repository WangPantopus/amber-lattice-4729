//
//  ReinventedPostWindowRings.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 6 (PHASE-6 §8 O-4): a post shown in the window over the map (today's post screen,
//  unedited) plays a ringed face's Moments in that same window, not over the whole screen. Today's ring
//  (`MomentsProfileRing`) plays on the stage its screen gives it (`momentsRingStage`); the window gives the post a
//  stage of its own and takes what starts on it. Closing those Moments shows the post again.
//

import SwiftUI

extension View {
    /// The post in the window: a ringed face's Moments play in `window`.
    func reinventedPostWindowRings(_ window: ReinventedPostWindowModel) -> some View {
        modifier(ReinventedPostWindowRings(window: window))
    }
}

private struct ReinventedPostWindowRings: ViewModifier {
    let window: ReinventedPostWindowModel
    @State private var stage = MomentsRingStage()

    func body(content: Content) -> some View {
        content
            .environment(\.momentsRingStage, stage)
            .onChange(of: stage.watching?.id) { _, id in
                guard id != nil, let session = stage.watching else { return }
                stage.watching = nil
                window.play(session)
            }
    }
}
