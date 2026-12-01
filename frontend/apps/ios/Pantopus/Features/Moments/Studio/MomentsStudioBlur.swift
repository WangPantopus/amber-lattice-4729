//
//  MomentsStudioBlur.swift
//  Pantopus
//
//  Blur before posting ("Pulse, reinvented" phase 2, PHASE-2 piece 3): the Studio looks for faces of people who
//  didn't ask to be in it, licence plates, house numbers and mail labels in the photo, on the phone itself (Vision: no
//  service, no key), and offers each one with a tap to blur it or leave it. The person can also drag a box by hand
//  over anything it missed. The blur is drawn into the photo itself before it goes up, so nobody can take it off; the
//  picture check on the server stays as it is. "Undo the blur" gives the photo back while it's still the one blurred.
//

import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit
import Vision

/// Something found (or drawn) to blur: its box on the photo, 0 to 1 from the top left.
struct MomentsStudioBlurSpot: Identifiable, Hashable {
    enum Kind: String {
        case face, plate, number, label, hand

        var words: String {
            switch self {
            case .face: "A face"
            case .plate: "A licence plate"
            case .number: "A house number"
            case .label: "A mail label"
            case .hand: "Your box"
            }
        }

        /// "a face" and "faces", for the line over the bar.
        var one: String {
            words.prefix(1).lowercased() + words.dropFirst()
        }

        var many: String {
            switch self {
            case .face: "faces"
            case .plate: "licence plates"
            case .number: "house numbers"
            case .label: "mail labels"
            case .hand: "boxes"
            }
        }
    }

    let id = UUID()
    let kind: Kind
    var box: CGRect
    var blur: Bool
}

/// The Studio's blur state for the photo now in it.
struct MomentsStudioBlurState {
    /// The photo the spots were found on: while the Studio's photo is that one (or the blurred one made from it), the
    /// spots hold.
    var photo: UIImage
    var spots: [MomentsStudioBlurSpot] = []
    var searching = true
    /// The photo the blur made, and the one it was made from.
    var blurred: UIImage?
    /// The spots drawn into `blurred`.
    var baked: Set<UUID> = []
    /// A blur being drawn now: a second ask waits for it instead of drawing the same photo again beside it (the sheet
    /// closing starts one, and Post asks at once), and Post is off until it is done.
    var running: Task<Bool, Never>?
    /// This blur is what took a Live Photo's motion off (`motionSpoiled`), so undoing it gives the motion back. One
    /// drawn into a photo that had lost it already (a strip, a look over an earlier blur) leaves it off when undone.
    var spoils = false
    /// The photo before the film look `photo` wears, kept while a blur is in: the look row then starts from it blurred
    /// the same way, and "Undo the blur" puts it back.
    var plain: UIImage?

    /// A box the person drew by hand to blur that isn't in the photo yet: their own choice, still only on the screen.
    var handBoxWaits: Bool {
        spots.contains { $0.kind == .hand && $0.blur && !(blurred != nil && baked.contains($0.id)) }
    }
}

extension MomentsComposerModel {
    /// Blur is offered on a photo (the web and a video draw no blur here).
    var offersBlur: Bool {
        guard case .photo = draft, studioPair == nil else { return false }
        return true
    }

    /// Which photo is in the Studio, for looking at each new one.
    var blurKey: ObjectIdentifier? {
        guard offersBlur, case let .photo(image) = draft else { return nil }
        return ObjectIdentifier(image)
    }

    /// The blur state for the photo now in the Studio, if it still holds.
    var studioBlur: MomentsStudioBlurState? {
        guard let blur = marking.studio?.blur, case let .photo(image) = draft else { return nil }
        return image === blur.photo || image === blur.blurred ? blur : nil
    }

    /// Looks for what to blur in the photo now in the Studio, once per photo.
    func findBlurSpots() async {
        guard offersBlur, case let .photo(image) = draft, studioBlur == nil else { return }
        if marking.studio == nil { marking.studio = MomentsStudioTools() }
        marking.studio?.blur = MomentsStudioBlurState(photo: image)
        let found = await Task.detached(priority: .utility) { MomentsBlurFinder.spots(in: image) }.value
        guard marking.studio?.blur?.photo === image else { return }
        // A box drawn by hand while the photo was still being looked through stays: replaced by what was found, it
        // left the list, and the next blur drew the photo again without it.
        let byHand = marking.studio?.blur?.spots.filter { $0.kind == .hand } ?? []
        marking.studio?.blur?.spots = found + byHand
        marking.studio?.blur?.searching = false
    }

    func setBlur(_ id: UUID, _ on: Bool) {
        guard let index = marking.studio?.blur?.spots.firstIndex(where: { $0.id == id }) else { return }
        marking.studio?.blur?.spots[index].blur = on
    }

    func addBlurBox(_ box: CGRect) {
        guard studioBlur != nil, box.width > 0.02, box.height > 0.02 else { return }
        marking.studio?.blur?.spots.append(MomentsStudioBlurSpot(kind: .hand, box: box, blur: true))
    }

    /// A blur is being drawn into the photo now.
    var studioBlurring: Bool {
        studioBlur?.running != nil
    }

    /// Draws the chosen spots blurred into the photo (from the photo before any blur). One at a time: asked while one
    /// is being drawn, it waits for that one, and draws again only if what is chosen changed meanwhile.
    @discardableResult
    func applyBlur() async -> Bool {
        if let running = studioBlur?.running {
            let done = await running.value
            // Done, whichever of the two askers is told first: the next ask below never waits on a finished blur.
            if marking.studio?.blur?.running == running { marking.studio?.blur?.running = nil }
            guard done, let state = studioBlur, Set(state.spots.filter(\.blur).map(\.id)) != state.baked else { return done }
            return await applyBlur()
        }
        guard studioBlur != nil, !isPosting else { return false }
        let task = Task { @MainActor in await self.drawBlur() }
        marking.studio?.blur?.running = task
        let done = await task.value
        if marking.studio?.blur?.running == task { marking.studio?.blur?.running = nil }
        return done
    }

    private func drawBlur() async -> Bool {
        guard let state = studioBlur, !isPosting else { return false }
        let chosen = state.spots.filter(\.blur)
        let boxes = chosen.map(\.box)
        guard !boxes.isEmpty else {
            undoBlur()
            return true
        }
        let original = state.photo
        // The photo before the film look this one wears takes the same blur, so another look, or Original, starts from
        // a blurred photo too.
        let plain = lookUnder(state)
        let drawn = await Task.detached(priority: .userInitiated) { () -> (UIImage, UIImage?)? in
            guard let photo = MomentsBlurFinder.blur(original, boxes) else { return nil }
            guard let plain else { return (photo, nil) }
            guard let under = MomentsBlurFinder.blur(plain, boxes) else { return nil }
            return (photo, under)
        }.value
        guard studioBlur?.photo === original else { return false }
        // The blur couldn't be drawn: nothing is marked as blurred, and the person is told (the photo is as it was).
        guard let (made, under) = drawn else {
            error = "Couldn't blur the photo. Try again."
            return false
        }
        marking.studio?.blur?.blurred = made
        marking.studio?.blur?.baked = Set(chosen.map(\.id))
        if let under {
            // The look stays the photo's look: its record follows the blurred photo. Left on the photo before the blur,
            // the look row read "Original" over a photo still in its look, and the look could not be taken off.
            marking.studio?.blur?.plain = plain
            marking.studio?.lookOriginal = under
            marking.studio?.lookResult = made
        }
        // A Live Photo's clip would show again what was just blurred.
        if marking.studio?.motionSpoiled != true {
            marking.studio?.blur?.spoils = true
            marking.studio?.motionSpoiled = true
        }
        use(marked: made, studioFresh(marking.marks, on: made, at: marking.placement), placement: marking.placement)
        // The blurred photo is the same photo: its spots go on holding (`studioBlur`).
        return true
    }

    /// The photo before the film look the blur's photo wears, while the look still holds it; nil with no look on it.
    private func lookUnder(_ state: MomentsStudioBlurState) -> UIImage? {
        guard let tools = marking.studio, tools.look != .original, let looked = tools.lookResult,
              looked === state.photo || looked === state.blurred else { return nil }
        return state.plain ?? tools.lookOriginal
    }

    /// The photo back as it was before the blur.
    func undoBlur() {
        guard let state = studioBlur, let blurred = state.blurred, case let .photo(image) = draft, image === blurred else { return }
        marking.studio?.blur?.blurred = nil
        marking.studio?.blur?.baked = []
        // The boxes drawn by hand are switched off with it: left on, each "waited" again, and the sheet's closing (or
        // Post) blurred the photo straight back.
        var spots = state.spots
        for index in spots.indices where spots[index].kind == .hand {
            spots[index].blur = false
        }
        marking.studio?.blur?.spots = spots
        // The look's record goes back with the photo, and a Live Photo's motion comes back when this blur took it off.
        if let plain = state.plain, marking.studio?.lookResult === blurred {
            marking.studio?.lookOriginal = plain
            marking.studio?.lookResult = state.photo
        }
        marking.studio?.blur?.plain = nil
        if state.spoils {
            marking.studio?.blur?.spoils = false
            marking.studio?.motionSpoiled = false
        }
        use(marked: state.photo, studioFresh(marking.marks, on: state.photo, at: marking.placement), placement: marking.placement)
    }

    /// The Blur sheet closed without "Blur them into the photo" (a swipe down): a box the person drew by hand is blurred
    /// in all the same, with everything else the sheet showed as "Blur". They boxed it to hide it; a photo that went up
    /// with the box only ever on the screen would show exactly what they meant to cover.
    ///
    /// Post waits for it too: asked before anything of the post is prepared, so a tap on Post right after the swipe
    /// can't send the photo as it was before the blur. False when a box waits and couldn't be blurred in: the post
    /// stops there, with the reason on the screen.
    @discardableResult
    func blurWhatWaits() async -> Bool {
        guard studioBlur?.handBoxWaits == true else { return true }
        return await applyBlur()
    }
}

/// Finding and blurring, off the main thread.
enum MomentsBlurFinder {
    /// Faces, then text that reads as a plate, a house number or a mail label.
    static func spots(in image: UIImage) -> [MomentsStudioBlurSpot] {
        guard let cgImage = image.cgImage else { return [] }
        let handler = VNImageRequestHandler(cgImage: cgImage, orientation: orientation(image), options: [:])
        let faces = VNDetectFaceRectanglesRequest()
        let text = VNRecognizeTextRequest()
        text.recognitionLevel = .accurate
        text.usesLanguageCorrection = false
        try? handler.perform([faces, text])
        var found: [MomentsStudioBlurSpot] = (faces.results ?? []).map { face in
            MomentsStudioBlurSpot(kind: .face, box: padded(flip(face.boundingBox), by: 0.2), blur: true)
        }
        for line in text.results ?? [] {
            guard let words = line.topCandidates(1).first?.string, let kind = kind(of: words) else { continue }
            found.append(MomentsStudioBlurSpot(kind: kind, box: padded(flip(line.boundingBox), by: 0.12), blur: true))
        }
        return Array(found.prefix(12))
    }

    /// What a line of text is, if it's something to blur.
    static func kind(of words: String) -> MomentsStudioBlurSpot.Kind? {
        let trimmed = words.trimmingCharacters(in: .whitespacesAndNewlines)
        let compact = trimmed.replacingOccurrences(of: "[\\s-]", with: "", options: .regularExpression)
        let digits = compact.filter(\.isNumber).count
        let letters = compact.filter(\.isLetter).count
        // A house number: one to six digits, maybe a letter after.
        if compact.range(of: "^[0-9]{1,6}[A-Za-z]?$", options: .regularExpression) != nil { return .number }
        // A plate: five to eight letters and digits, both kinds in it, nothing else.
        if (5...8).contains(compact.count), digits > 0, letters > 0, compact.allSatisfy({ $0.isLetter || $0.isNumber }) {
            return .plate
        }
        // A mail label: a street line or a town line with a ZIP code.
        let street = "\\b[0-9]{1,6}\\s+\\w+.*\\b(St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Way|Blvd|Ct|Court|Pl|Place)\\b"
        if trimmed.range(of: street, options: [.regularExpression, .caseInsensitive]) != nil { return .label }
        if trimmed.range(of: "\\b[A-Z]{2}\\s+[0-9]{5}(-[0-9]{4})?\\b", options: .regularExpression) != nil { return .label }
        return nil
    }

    /// One context for every blur: making one costs as much as a blur does.
    private static let context = CIContext(options: [.cacheIntermediates: false])

    /// The photo with each box blurred hard (its own size and look otherwise). Only the boxes are blurred, each from
    /// its own surroundings: blurring the whole photo to cut the boxes out of it held three copies of a 48 MP photo at
    /// once (about 580 MB), which the system ends the app for.
    ///
    /// Nil when any box couldn't be blurred: never the photo with a box left as it was, handed back as "blurred".
    static func blur(_ image: UIImage, _ boxes: [CGRect]) -> UIImage? {
        let format = UIGraphicsImageRendererFormat()
        format.scale = image.scale
        format.opaque = true
        let size = image.size
        guard size.width > 0, size.height > 0, let source = image.cgImage else { return nil }
        var failed = false
        // The photo upright, in its own pixels (never a second drawn copy of it).
        let input = CIImage(cgImage: source).oriented(orientation(image))
        let extent = input.extent
        let radius = max(extent.width, extent.height) / 40
        let clamped = input.clampedToExtent()
        let drawn = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
            image.draw(in: CGRect(origin: .zero, size: size))
            for box in boxes {
                let whole = CGRect(x: 0, y: 0, width: 1, height: 1)
                let share = box.standardized.intersection(whole)
                guard !share.isNull, share.width > 0, share.height > 0 else { continue }
                // Core Image counts up from the bottom left; the box is from the top left.
                let pixels = CGRect(
                    x: extent.minX + share.minX * extent.width,
                    y: extent.minY + (1 - share.maxY) * extent.height,
                    width: share.width * extent.width,
                    height: share.height * extent.height
                ).integral.intersection(extent)
                guard !pixels.isNull, pixels.width >= 1, pixels.height >= 1 else { continue }
                let filter = CIFilter.gaussianBlur()
                // Blurred from the box and a little around it, so its edges are as soft as its middle.
                filter.inputImage = clamped.cropped(to: pixels.insetBy(dx: -radius * 3, dy: -radius * 3))
                filter.radius = Float(radius)
                guard let output = filter.outputImage?.cropped(to: pixels),
                      let soft = context.createCGImage(output, from: pixels) else {
                    failed = true
                    continue
                }
                let rect = CGRect(
                    x: share.minX * size.width,
                    y: share.minY * size.height,
                    width: share.width * size.width,
                    height: share.height * size.height
                )
                renderer.cgContext.saveGState()
                renderer.cgContext.addPath(UIBezierPath(roundedRect: rect, cornerRadius: min(rect.width, rect.height) * 0.2).cgPath)
                renderer.cgContext.clip()
                UIImage(cgImage: soft, scale: image.scale, orientation: .up).draw(in: rect)
                renderer.cgContext.restoreGState()
            }
        }
        return failed ? nil : drawn
    }

    /// Vision's boxes start at the bottom left; the Studio's at the top left.
    private static func flip(_ box: CGRect) -> CGRect {
        CGRect(x: box.minX, y: 1 - box.maxY, width: box.width, height: box.height)
    }

    private static func padded(_ box: CGRect, by share: CGFloat) -> CGRect {
        let grown = box.insetBy(dx: -box.width * share, dy: -box.height * share)
        return grown.intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
    }

    static func orientation(_ image: UIImage) -> CGImagePropertyOrientation {
        switch image.imageOrientation {
        case .up: .up
        case .down: .down
        case .left: .left
        case .right: .right
        case .upMirrored: .upMirrored
        case .downMirrored: .downMirrored
        case .leftMirrored: .leftMirrored
        case .rightMirrored: .rightMirrored
        @unknown default: .up
        }
    }
}
