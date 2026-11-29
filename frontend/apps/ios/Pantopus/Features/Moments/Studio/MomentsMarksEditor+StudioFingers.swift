//
//  MomentsMarksEditor+StudioFingers.swift
//  Pantopus
//
//  "Pulse, reinvented", PHASE-6 G (the Studio's gesture walk, 2026-11-28): in the
//  Studio's Text, two fingers pinch and twist the picked label as one gesture.
//  Today's editor attaches the pinch and the twist apart, and there a pinch with
//  no twist leaves the twist unanswered from then on. Today's editor (the switch
//  off, today's composer) keeps its two gestures as they are (LEAD-9, 14:26);
//  these are used only while the editor is the Studio's.
//

import SwiftUI

extension MomentsMarksTextLayer {
    /// The editor is open from the Studio.
    var studioFingers: Bool {
        marking.studio != nil
    }

    /// The pinch and the twist together, calling the editor's own `pinch`, `twist` and their ends as today's do.
    var studioTwoFingers: some Gesture {
        // The twist starts at once (no 1-degree threshold): a pinch whose turn never passed the threshold left the twist
        // unanswered for that label from then on.
        MagnifyGesture().simultaneously(with: RotateGesture(minimumAngleDelta: .zero))
            .onChanged { value in
                if let pinch = value.first { marking.pinch(pinch.magnification) }
                if let turn = value.second { marking.twist(turn.rotation.degrees) }
            }
            .onEnded { _ in
                marking.endPinch()
                marking.endTwist()
            }
    }
}
