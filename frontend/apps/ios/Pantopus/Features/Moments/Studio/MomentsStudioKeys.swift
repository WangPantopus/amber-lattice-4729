//
//  MomentsStudioKeys.swift
//  Pantopus
//
//  Escape where a Moment is made, from an iPad's keyboard: it leaves the text box first, then does what the ✕, Cancel,
//  Done or Retake on the screen does. Where that would drop something without a question (a picture just taken, others
//  picked with it) Escape only leaves the text box, and the button is there for it.
//

import SwiftUI

extension MomentsComposerModel {
    /// What goes back from the Post screen and the Studio is called on its button.
    var retakeWord: String {
        draft == .text ? "Edit" : "Retake"
    }

    /// Retake, or the Studio's ✕, would drop a picture just taken, or others picked with this one, and ask nothing.
    var retakeDropsPictures: Bool {
        draft != .text && !retakeAsks && (mode == .camera || !waiting.isEmpty)
    }
}

/// The Studio's own Escape: it leaves the caption; while blur boxes are drawn by hand it is that bar's Done; else the ✕,
/// back to the camera, which asks first where there is work on the picture. A tool open beside the picture (a big
/// screen's panel) has its own (`MomentsStudioToolPanel`).
struct MomentsStudioStageKeys: ViewModifier {
    let model: MomentsComposerModel
    let showsTool: Bool
    @Binding var showsBlur: Bool
    @Binding var byHand: Bool

    private var rests: Bool {
        showsTool || showsBlur || (!byHand && model.retakeDropsPictures)
    }

    func body(content: Content) -> some View {
        content.mailClosesOnEscape(byHand ? "Done" : model.retakeWord, dropsWords: rests) {
            guard byHand else { return model.askRetake() }
            byHand = false
            showsBlur = true
        }
    }
}
