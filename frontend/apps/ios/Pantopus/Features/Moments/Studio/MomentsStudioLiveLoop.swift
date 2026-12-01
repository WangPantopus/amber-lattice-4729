//
//  MomentsStudioLiveLoop.swift
//  Pantopus
//
//  "Pulse, reinvented", PHASE-5 C: "Make it a loop" on a Live Photo. The Live
//  Photo's own motion becomes the Moment's video (a copy of its clip, keeping
//  where and when it was taken), and Loop (CONTRACT 7j) opens on it. The still
//  is kept: closing Loop with no loop made, "Keep the photo", or taking the loop
//  off brings the photo back with its motion. Only while the switch is on.
//

import Foundation
import UIKit

/// The Live Photo a loop is being made from: its still, its clip, and where and when it was taken.
struct MomentsStudioLiveStill {
    let image: UIImage
    let clip: MomentsStudioMotionClip
    let capture: MediaCaptureLocation?
    let takenAt: Date?
    /// The video made from it: only while that is the draft does the still come back.
    let video: URL
}

extension MomentsComposerModel {
    /// "Make it a loop" is offered on a Live Photo whose motion is at hand, as "Motion on" is (and under a made-up
    /// name too, where "Motion on" is not: a loop has no sound).
    var offersLiveLoop: Bool {
        PulseReinventedFlags.shared.isOn && studioLiveClip != nil
    }

    /// The Live Photo's clip becomes the video (a copy: the clip stays with the still); false when it couldn't.
    func studioLiveToVideo() async -> Bool {
        guard !isPosting, offersLiveLoop, case let .photo(image) = draft, let clip = studioLiveClip else { return false }
        // Named as a library copy (I-H4): "live-loop-…" was not one of the draft's files, so neither `drop` below nor the
        // sweep ever removed it.
        let copy = MomentsDraftFiles.newFile(MomentsDraftFiles.libraryPrefix)
        do {
            try FileManager.default.copyItem(at: clip.file, to: copy)
        } catch {
            return false
        }
        let still = MomentsStudioLiveStill(image: image, clip: clip, capture: capture, takenAt: takenAt, video: copy)
        await useVideo(copy)
        guard draft == .video(copy) else {
            MomentsDraftFiles.drop(copy)
            return false
        }
        marking.studio?.liveStill = still
        return true
    }

    /// Back to the Live Photo's still, with its motion, place and time, while no loop is on (Loop closed without one,
    /// "Keep the photo", or the loop taken off).
    func studioBackToLiveStill() {
        guard !isPosting, studioLoop == nil, let still = marking.studio?.liveStill, case let .video(url) = draft else { return }
        // Only over the video made from that still: any other (one recorded after Retake, the next picture) stays.
        guard url == still.video else { return }
        marking.studio?.liveStill = nil
        use(photo: still.image)
        capture = still.capture
        takenAt = still.takenAt
        marking.studio?.motion = still.clip
        marking.studio?.keepsMotion = true
        MomentsDraftFiles.drop(url)
    }
}
