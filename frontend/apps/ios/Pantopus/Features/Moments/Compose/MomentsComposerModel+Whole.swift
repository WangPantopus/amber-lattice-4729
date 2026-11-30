//
//  MomentsComposerModel+Whole.swift
//  Pantopus
//
//  A photo from the album or another app starts whole (founder, 2026-11-29: "default by user the full whole picture
//  instead of a cropped picture"; most are taken across). Filling a Moment's tall frame cut most of a wide photo away,
//  faces included. So in today's composer, and for "Your day", a photo whose shape no phone's viewer shows uncut starts
//  placed as Resize places it: whole inside the part every phone's viewer shows, on its own colours, so it goes up as
//  the 9:16 canvas and every app, an older one too, shows all of it. The person can still fill or move it in Resize,
//  and Reset puts it back whole. A photo about a phone screen's own shape stays as taken, and so does the camera's own
//  shot, which was framed on the screen. The Studio's first screen shows every photo whole already (phase 5 A), so
//  nothing here runs there (`wholeByDefault` is set only by today's composer and "Your day").
//

import UIKit

extension MomentPlacement {
    /// Whole inside the part every phone's viewer shows (a centered box, as wide as the narrowest frame shows the canvas
    /// and as tall as the widest does), as large as fits, upright in the middle. Nil for a picture whose shape lies
    /// between the narrowest and the widest viewer frame: shown as taken, it loses at most a sliver on any phone.
    static func whole(aspect: CGFloat) -> MomentPlacement? {
        guard aspect > 0, aspect < MomentMarks.narrowestFrame || aspect > MomentMarks.widestFrame else { return nil }
        let boxWidth = min(1, MomentMarks.narrowestFrame / canvas)
        let boxHeight = min(1, canvas / MomentMarks.widestFrame)
        return MomentPlacement(width: min(boxWidth, boxHeight * aspect / canvas), center: CGPoint(x: 0.5, y: 0.5), turn: 0)
    }
}

extension MomentsComposerModel {
    /// A photo from the album or another app starts whole (`MomentsMarking.wholeByDefault`).
    var wholeByDefault: Bool {
        get { marking.wholeByDefault }
        set { marking.wholeByDefault = newValue }
    }

    /// The photo just made the draft, from the album or another app: placed whole when its shape asks for it.
    func placeWholeByDefault(_ image: UIImage) {
        guard wholeByDefault, case .photo = draft, image.size.height > 0,
              let placement = MomentPlacement.whole(aspect: image.size.width / image.size.height) else { return }
        use(marked: image, MomentMarks(), placement: placement)
        marking.resetsToWhole = true
    }
}

extension MomentsMarking {
    /// Where Reset puts the picture: whole when it started so, else as taken.
    var resetTarget: MomentPlacement {
        if resetsToWhole, let whole = MomentPlacement.whole(aspect: pictureAspect) { return whole }
        return .cover(aspect: pictureAspect)
    }

    /// The picture is where Reset would put it: Reset is off.
    var atResetPlacement: Bool {
        guard let editing = editingPlacement else { return true }
        return resetsToWhole && MomentPlacement.whole(aspect: pictureAspect) == editing
    }
}
