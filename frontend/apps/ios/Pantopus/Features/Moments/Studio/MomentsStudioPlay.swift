//
//  MomentsStudioPlay.swift
//  Pantopus
//
//  The Play part of the Studio's "Stamps and Play" tray ("Pulse, reinvented" phase 2; CONTRACT 7b, 7g; board B5): a poll,
//  a slider, the spectrum dial, "where do you stand", a question box, guess and reveal, a countdown, a quote lifted from
//  the photo, fog and a swatch. Up to four on a post (a before and after counts). Each is placed on the picture as a
//  stamp is, dragged where it belongs, and goes out with the Moment (`play`); it can't be changed after posting.
//

import SwiftUI
import Vision

extension MomentsComposerModel {
    static let playLimit = 4

    var studioPlayItems: [MomentPlayItem] {
        guard draft != nil else { return [] }
        return (marking.studio?.play ?? []).filter { item in
            switch item.kind {
            case .fog, .swatch: draft != .text
            case .movingWords: offersLooks
            default: true
            }
        }
    }

    /// Room for one more item on this post.
    var offersMorePlay: Bool {
        (studioPlay?.count ?? 0) < Self.playLimit
    }

    func addStudioPlay(_ item: MomentPlayItem) {
        guard offersMorePlay else { return }
        if marking.studio == nil { marking.studio = MomentsStudioTools() }
        var placed = item
        let count = Double(marking.studio?.play.count ?? 0)
        placed.y = min(0.3 + count * 0.12, 0.7)
        marking.studio?.play.append(placed)
        marking.studio?.pickedPlay = placed.id
    }

    func removeStudioPlay(_ id: String) {
        marking.studio?.play.removeAll { $0.id == id }
        marking.studio?.pickedPlay = nil
        // Post was stopped for a countdown that had ended, and it is off now: its words go with it.
        if error == Self.countdownEndedWords, !studioCountdownEnded { error = nil }
    }

    /// What Post says, instead of posting, while a countdown on the picture has already ended.
    static let countdownEndedWords = "Your countdown has ended. Take it off, or make a new one."

    /// A countdown that goes out with this post ended while the rest was being made. The server takes a countdown only
    /// while it is still to come, and refused the whole post for it in words that did not say which part was wrong.
    var studioCountdownEnded: Bool {
        // A kind's text card carries no items, so none of its can stop it.
        guard studioPostKind == nil || draft != .text else { return false }
        return (studioPlay ?? []).contains { $0.kind == .countdown && (MomentTime.parse($0.endsAt) ?? .distantFuture) <= Date() }
    }

    func moveStudioPlay(_ id: String, x: Double, y: Double) {
        guard let index = marking.studio?.play.firstIndex(where: { $0.id == id }) else { return }
        // On the first screen the item was held already (anywhere on the canvas, PHASE-6 F2).
        let edge = studioWholeOffered ? 0 : 0.05
        marking.studio?.play[index].x = (min(max(x, edge), 1 - edge) * 1000).rounded() / 1000
        marking.studio?.play[index].y = (min(max(y, edge), 1 - edge) * 1000).rounded() / 1000
    }

    /// A fresh id for an item of `kind` ("poll-1", "poll-2"…); never "c-" or "k-" (those are a dot's answers).
    func playId(_ kind: MomentPlayItem.Kind) -> String {
        let base = kind == .beforeAfter ? "pair" : kind.rawValue
        var number = 1
        while (marking.studio?.play ?? []).contains(where: { $0.id == "\(base)-\(number)" }) {
            number += 1
        }
        return "\(base)-\(number)"
    }
}

extension String {
    /// At most `units` as the server counts a length (UTF-16), never cutting a letter in two. Counted in letters, words
    /// with emoji in them passed the phone's limit and not the server's, which refused the whole post for a field that
    /// looked well inside its limit.
    func studioCut(_ units: Int) -> String {
        guard utf16.count > units else { return self }
        var count = 0
        var kept = ""
        for letter in self {
            count += letter.utf16.count
            if count > units { break }
            kept.append(letter)
        }
        return kept
    }
}

/// Lines of words found in the Studio's photo, for lifting a quote (on the phone; nothing is sent).
enum MomentsQuoteLifter {
    static func lines(in image: UIImage) async -> [String] {
        await Task.detached(priority: .userInitiated) {
            guard let cgImage = image.cgImage else { return [] }
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            // The way up the photo is shown (I-M10): read as its pixels lie, a photo taken upright (most are stored
            // on their side) had its words looked for sideways, and few were found.
            let turned = MomentsBlurFinder.orientation(image)
            try? VNImageRequestHandler(cgImage: cgImage, orientation: turned, options: [:]).perform([request])
            return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.filter { $0.count > 2 }
        }.value
    }
}

/// Items placed on the Studio's picture: drawn as readers will see them; drag to move, tap to pick, then remove.
struct MomentsStudioPlayLayer: View {
    let model: MomentsComposerModel
    let picture: CGSize?

    var body: some View {
        GeometryReader { geo in
            let frame = picture.map { MomentMarks.fill($0, in: geo.size) } ?? CGRect(origin: .zero, size: geo.size)
            // A swatch's area, as readers will see it outlined; it takes no touch.
            ForEach(model.studioPlayItems.filter { $0.kind == .swatch }) { item in
                let rect = MomentSwatchLayer.rect(item, in: frame)
                RoundedRectangle(cornerRadius: 6)
                    .stroke(Color.white, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                    .frame(width: rect.width, height: rect.height)
                    .position(x: rect.midX, y: rect.midY)
                    .allowsHitTesting(false)
            }
            ForEach(model.studioPlayItems.filter { $0.kind != .fog && $0.kind != .swatch }) { item in
                MomentsStudioPlacedPlay(model: model, item: item, frame: frame, screen: geo.size)
            }
            // Fog and a swatch cover the whole picture rather than sit on it: each says it is on, and comes off with ✕.
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(model.studioPlayItems.filter { $0.kind == .fog || $0.kind == .swatch }) { item in
                    MomentsStudioCoverChip(item: item) { model.removeStudioPlay(item.id) }
                }
            }
            .padding(.leading, Spacing.s4)
            .padding(.top, 128)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
    }
}

/// "Fog-wipe on" or a swatch's paints, at the top left of the Studio's picture (clear of the tool rail), with ✕.
private struct MomentsStudioCoverChip: View {
    let item: MomentPlayItem
    let onRemove: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            if item.kind == .swatch {
                HStack(spacing: -4) {
                    ForEach(Array((item.colors ?? []).compactMap(MomentSwatchLayer.color).enumerated()), id: \.offset) { _, color in
                        Circle().fill(color).frame(width: 16, height: 16).overlay(Circle().stroke(Color.white, lineWidth: 1))
                    }
                }
                .accessibilityHidden(true)
            } else {
                Icon(.cloud, size: 15, strokeWidth: 2.2, color: .white)
                    .accessibilityHidden(true)
            }
            Text(item.kind == .fog ? "Fog-wipe on" : "Swatch on")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(.white)
                .lineLimit(1)
                .accessibilityLabel(item.kind == .fog ? "Fog-wipe: the picture opens frosted" : "Swatch: people try these colours on")
            Button(action: onRemove) {
                Icon(.x, size: 14, strokeWidth: 2.6, color: .white)
                    .frame(width: 24, height: 24)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(item.kind == .fog ? "Take the fog off" : "Take the swatch off")
            .accessibilityIdentifier("moments.studio.play.\(item.id).remove")
        }
        .padding(.leading, 12)
        .padding(.trailing, 6)
        .frame(height: 34)
        .background(Capsule().fill(Color.black.opacity(0.55)))
        // The words and the x stay two elements, so VoiceOver reaches the x.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.studio.play.\(item.id)")
    }
}

private struct MomentsStudioPlacedPlay: View {
    let model: MomentsComposerModel
    let item: MomentPlayItem
    let frame: CGRect
    let screen: CGSize
    @GestureState private var moving: CGSize = .zero
    /// The item's own size as drawn, for the 24 pt that stay on the canvas.
    @State private var size = CGSize(width: 215, height: 120)

    var body: some View {
        let picked = model.marking.studio?.pickedPlay == item.id
        // A card is drawn the size readers will see it against the picture (I-H13): the viewer lays it 268 points wide
        // and sizes it by the picture's width (`MomentPlayOverlay`). Laid 250 wide at a fixed 0.86 here, it was about a
        // quarter larger once posted, and its lines broke differently.
        let shown: CGFloat = item.kind == .movingWords
            ? 0.86 : CGFloat(item.scale) * min(min(frame.width, screen.width) / 402, MomentPlayOverlay.largest)
        VStack(spacing: Spacing.s1) {
            if picked {
                Button { model.removeStudioPlay(item.id) } label: {
                    Text("Remove")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Capsule().fill(Color.black.opacity(0.7)))
                        .pointerHighlight(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("moments.studio.play.remove")
            }
            if item.kind == .movingWords {
                // Moving words are drawn as readers will see them, moving.
                MomentMovingWordsView(item: item)
                    .padding(6)
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.white, lineWidth: picked ? 2 : 0))
            } else {
                MomentPlayCard(moment: nil, item: item, preview: true)
                    .frame(width: 268)
                    .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.white, lineWidth: picked ? 2 : 0))
            }
        }
        // The card is drawn as readers see it, with its own touches off (`preview`): the whole item takes the finger.
        .contentShape(Rectangle())
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = CGSize(width: $0.width * shown, height: $0.height * shown) }
        .scaleEffect(shown)
        .position(
            x: (model.studioWholeOffered
                ? frame.minX + item.x * frame.width
                : min(max(frame.minX + item.x * frame.width, 120), screen.width - 120)) + moving.width,
            y: frame.minY + item.y * frame.height + moving.height
        )
        .gesture(
            DragGesture(minimumDistance: 4)
                .updating($moving) { value, moving, _ in moving = value.translation }
                .onEnded { value in
                    let moved = CGPoint(
                        x: item.x + value.translation.width / max(frame.width, 1),
                        y: item.y + value.translation.height / max(frame.height, 1)
                    )
                    guard model.studioWholeOffered else { return model.moveStudioPlay(item.id, x: moved.x, y: moved.y) }
                    // Anywhere on the canvas, 24 pt of it kept on; off the picture, the picture goes onto its canvas.
                    let held = MomentsStudioAnywhere.hold(moved, size: size, frame: frame.size, canvas: model.studioCanvasBox)
                    model.moveStudioPlay(item.id, x: held.x, y: held.y)
                    if MomentsStudioAnywhere.offPicture(held, size: size, frame: frame.size) { model.studioWholeOntoCanvas() }
                }
        )
        // Under a finger, the Studio's controls fade and take no touches (PHASE-6 K).
        .onChange(of: moving != .zero) { _, dragging in model.studioDragging(dragging) }
        .simultaneousGesture(TapGesture().onEnded { model.marking.studio?.pickedPlay = picked ? nil : item.id })
        .accessibilityElement(children: .contain)
        .accessibilityHint("Drag to move it. Tap to pick it, then Remove.")
        .accessibilityIdentifier("moments.studio.play.\(item.id)")
    }
}
