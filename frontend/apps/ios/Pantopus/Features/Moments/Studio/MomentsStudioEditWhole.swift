//
//  MomentsStudioEditWhole.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 5, piece A in the 15-minute edit (`MomentsStudioEdit`): a Moment its author posted `whole`
//  opens in the edit as readers see it (`MomentWholePicture`, `MomentWholeVideo`), never cut: a photo fitted by its own
//  shape on its backdrop, a placed video on its 9:16 canvas. Its stamps sit on that same frame, so a stamp near a wide
//  photo's side stays in view and in reach. Any other Moment is drawn as before (filling the screen). The edit opens only
//  while the switch is on.
//

import SwiftUI
import UIKit

enum MomentsStudioEditWhole {
    /// Drawn whole: a photo marked `whole`, or a video marked `whole` with its place on the canvas (as the viewer draws
    /// them); never a before and after or a text card.
    static func shows(_ moment: MomentDTO) -> Bool {
        guard moment.layers.whole, moment.layers.beforeAfter == nil else { return false }
        switch moment.kind {
        case .photo: return true
        case .video: return placement(of: moment) != nil
        case .text: return false
        }
    }

    /// The frame the picture is drawn in and the stamps sit on, in `full`: whole, as large as fits; else today's fill.
    static func frame(of moment: MomentDTO, picture: CGSize?, in full: CGSize) -> CGRect {
        guard let picture else { return CGRect(origin: .zero, size: full) }
        guard shows(moment) else { return MomentMarks.fill(picture, in: full) }
        let shape = placement(of: moment) == nil ? picture.width / max(picture.height, 1) : MomentPlacement.canvas
        return MomentWholeVideo.fit(shape, in: full)
    }

    /// Where the stamps may rest: anywhere on a whole picture, which every reader sees all of (a stamp's middle stays
    /// on it, as CONTRACT 2 takes 0 to 1); today's box, the part of a filled picture every screen shows, otherwise.
    static func safe(of moment: MomentDTO, aspect: CGFloat) -> CGRect {
        shows(moment) ? CGRect(x: 0, y: 0, width: 1, height: 1) : MomentMarks.safeBox(aspect: aspect)
    }

    /// A video's place on its canvas, as the viewer reads it.
    static func placement(of moment: MomentDTO) -> MomentPlacement? {
        guard moment.kind == .video else { return nil }
        return moment.layers.placement.map {
            MomentPlacement(width: CGFloat($0.width), center: CGPoint(x: $0.x, y: $0.y), turn: CGFloat($0.turn))
        }
    }
}

/// Where the edit's picture and its controls go: over one another on phones, the closed Duo and the Duo open upright; on
/// a big screen held sideways the picture before the fold (or the middle) and the controls past it; on the Duo standing on
/// a table the picture on the half that stands and the controls on the flat one.
struct MomentsStudioEditHalves {
    /// The room the picture has, and where it stands on the screen.
    let picture: CGSize
    var alignment: Alignment = .leading
    /// A new stamp is as large as on a picture this wide.
    let stampWidth: CGFloat
    /// How far in the controls start, and how far they keep from the screen's top and bottom.
    var controlsLeading: CGFloat = 0
    var controlsTop: CGFloat
    var controlsBottom: CGFloat

    init(_ duo: MomentsDuoScreen, moment: MomentDTO, screen: CGSize, safe: EdgeInsets) {
        controlsTop = safe.top
        controlsBottom = safe.bottom
        if let fold = duo.fold, let tall = duo.tableFrame {
            // Any but a whole picture fills its room, so it gets the Moment's tall shape and is never cut to a wide one.
            picture = MomentsStudioEditWhole.shows(moment) ? CGSize(width: screen.width, height: tall.height) : tall.size
            alignment = .top
            stampWidth = tall.width
            if safe.bottom > Self.keyboardOver {
                // The keyboard has the flat half: the caption and Save stand over the picture's foot, clear of the fold.
                controlsBottom = max(safe.bottom, screen.height - fold.minY)
            } else {
                controlsTop = fold.maxY
            }
        } else if duo.pose.isWide, let divide = duo.divide, divide.minX > 120 {
            picture = CGSize(width: divide.minX, height: screen.height)
            stampWidth = divide.minX
            controlsLeading = divide.maxX + 7.5
        } else {
            picture = screen
            stampWidth = screen.width
        }
    }

    /// A bottom inset taller than this is the keyboard.
    private static let keyboardOver: CGFloat = 150
}

/// The picture of a whole Moment in the edit: its backdrop across the screen, the picture (or the placed video's
/// poster on its canvas) in `frame`.
struct MomentsStudioEditPicture: View {
    let moment: MomentDTO
    let image: UIImage
    let frame: CGRect
    let full: CGSize
    /// The picture's own two colours, read once, when the Moment carries none.
    @State private var ownBackdrop: MomentPlacement.Backdrop?

    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(uiColor: colors.top), Color(uiColor: colors.bottom)], startPoint: .top, endPoint: .bottom)
                .accessibilityHidden(true)
            picture
                .frame(width: frame.width, height: frame.height)
                .clipped()
                .position(x: frame.midX, y: frame.midY)
        }
        .frame(width: full.width, height: full.height)
        .task(id: moment.id) {
            guard moment.layers.backdrop == nil else { return }
            ownBackdrop = MomentPlacementDrawing.backdrop(of: image)
        }
    }

    @ViewBuilder private var picture: some View {
        if let placement = MomentsStudioEditWhole.placement(of: moment) {
            MomentPlacedCanvas(aspect: image.size.width / max(image.size.height, 1), placement: placement, backdrop: colors) {
                Image(uiImage: image).resizable().scaledToFill()
            }
        } else {
            Image(uiImage: image).resizable().scaledToFit()
        }
    }

    private var colors: MomentPlacement.Backdrop {
        if let sent = moment.layers.backdrop,
           let top = MomentSwatchLayer.color(sent.top), let bottom = MomentSwatchLayer.color(sent.bottom) {
            return MomentPlacement.Backdrop(top: UIColor(top), bottom: UIColor(bottom))
        }
        return ownBackdrop ?? .dark
    }
}
