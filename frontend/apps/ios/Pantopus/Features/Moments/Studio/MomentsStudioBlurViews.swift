//
//  MomentsStudioBlurViews.swift
//  Pantopus
//
//  The Studio's blur before posting, drawn (`MomentsStudioBlur` finds and blurs): a line over the bar when something was
//  found ("Blur before posting?"), the Blur sheet with each spot to blur or leave, and boxes on the picture, which the
//  person can also drag by hand.
//

import SwiftUI

/// Over the bar while spots were found and not blurred yet: one tap opens the Blur sheet.
struct MomentsStudioBlurOffer: View {
    let model: MomentsComposerModel
    let open: () -> Void

    var body: some View {
        // Only for what the phone found (a box drawn by hand was the person's own choice already).
        if let state = model.studioBlur, state.blurred == nil, !state.searching, state.spots.contains(where: { $0.kind != .hand }) {
            Button(action: open) {
                HStack(spacing: Spacing.s2) {
                    Icon(.eyeOff, size: 16, strokeWidth: 2.2, color: .white)
                    Text("Blur before posting? \(Self.summary(state.spots))")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, Spacing.s2)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.black.opacity(0.55)))
                .contentShape(Rectangle())
                .pointerCardHover(cornerRadius: 14)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("moments.studio.blurOffer")
        }
    }

    /// "2 faces and a licence plate".
    static func summary(_ spots: [MomentsStudioBlurSpot]) -> String {
        let counts = Dictionary(grouping: spots, by: \.kind).mapValues(\.count)
        let order: [MomentsStudioBlurSpot.Kind] = [.face, .plate, .number, .label]
        let parts = order.compactMap { kind -> String? in
            guard let count = counts[kind], count > 0 else { return nil }
            return count == 1 ? kind.one : "\(count) \(kind.many)"
        }
        guard let last = parts.last else { return "" }
        let words = parts.count == 1 ? last : parts.dropLast().joined(separator: ", ") + " and " + last
        return words.prefix(1).uppercased() + words.dropFirst() + "."
    }
}

/// The Blur sheet: each spot found, a tap to blur or leave it; drawing boxes by hand; blurring into the photo.
struct MomentsStudioBlurSheet: View {
    let model: MomentsComposerModel
    let drawByHand: () -> Void
    let onDone: () -> Void
    @State private var working = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("Blur before posting")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text("Faces of people who didn't ask to be in it, license plates, house numbers and mail labels. "
                    + "Found on your phone. The blur is drawn into the photo, so nobody can take it off.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                spots
                MomentsStudioTrayFlow(spacing: Spacing.s2) {
                    Button(action: drawByHand) { chip("Draw a box by hand", icon: .pencil) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("moments.studio.blur.hand")
                    if model.studioBlur?.blurred != nil {
                        Button { model.undoBlur() } label: { chip("Undo the blur", icon: .x) }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("moments.studio.blur.undo")
                    }
                }
                Button {
                    working = true
                    Task {
                        await model.applyBlur()
                        working = false
                        onDone()
                    }
                } label: {
                    Text(working ? "Blurring…" : "Blur them into the photo")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity)
                        .frame(height: 46)
                        .background(Capsule().fill(Theme.Color.primarySolid))
                        .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .disabled(working || !(model.studioBlur?.spots.contains(where: \.blur) ?? false))
                .opacity(model.studioBlur?.spots.contains(where: \.blur) ?? false ? 1 : 0.5)
                .accessibilityIdentifier("moments.studio.blur.apply")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s5)
            .padding(.bottom, Spacing.s4)
        }
        .task { await model.findBlurSpots() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("moments.studio.blur")
        // What is inside scrolls at every rest; the sheet moves only by its grabber (PHASE-6 G).
        .presentationContentInteraction(.scrolls)
    }

    @ViewBuilder private var spots: some View {
        if let state = model.studioBlur {
            if state.searching {
                Text("Looking at the photo…")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else if state.spots.isEmpty {
                Text("Nothing found to blur. Draw a box by hand over anything you'd rather hide.")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                ForEach(Array(state.spots.enumerated()), id: \.element.id) { index, spot in
                    HStack {
                        Text("\(index + 1). \(spot.kind.words)")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        Spacer()
                        Button { model.setBlur(spot.id, !spot.blur) } label: {
                            chip(spot.blur ? "Blur" : "Leave it", icon: spot.blur ? .eyeOff : .eye, on: spot.blur)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(spot.kind.words): \(spot.blur ? "blur" : "leave it")")
                        .accessibilityIdentifier("moments.studio.blur.spot.\(index + 1)")
                    }
                }
            }
        }
    }

    private func chip(_ words: String, icon: PantopusIcon, on: Bool = false) -> some View {
        HStack(spacing: 6) {
            Icon(icon, size: 15, strokeWidth: 2.2, color: on ? .white : Theme.Color.primaryTint)
            Text(words)
                .font(.system(size: 14.5, weight: .semibold))
                .foregroundStyle(on ? Color.white : Theme.Color.appText)
        }
        .padding(.horizontal, 12)
        .frame(height: 38)
        .background(Capsule().fill(on ? Theme.Color.primarySolid : Theme.Color.appSurfaceRaised))
        .overlay(Capsule().stroke(Theme.Color.appBorder, lineWidth: on ? 0 : 1))
        .pointerLift(cornerRadius: Radii.pill)
        .contentShape(Capsule())
    }
}

/// Where the photo lies inside the blur layer: its middle, its size before turning, and its turn (degrees clockwise).
/// A spot's box is kept in the photo's own frame (0 to 1 across the file as taken), because that is the picture Vision
/// looks at and the one the blur is drawn into. On the first screen the layer is the photo's own box; once the photo is
/// placed on the canvas (moved, sized, turned, or Fill) the layer is the canvas, and a box has to be carried through the
/// placement both ways, or it would be drawn, and blurred, somewhere else than what the person boxed.
struct MomentsStudioBlurFrame {
    let center: CGPoint
    let size: CGSize
    let turn: CGFloat

    @MainActor init(model: MomentsComposerModel, picture: CGSize?, layer: CGSize) {
        if let placement = model.studioShownPlacement, let aspect = model.studioPictureAspect {
            center = placement.pictureCenter(on: layer)
            size = placement.pictureSize(aspect: aspect, on: layer)
            turn = placement.turn
        } else {
            let frame = picture.map { MomentMarks.fill($0, in: layer) } ?? CGRect(origin: .zero, size: layer)
            center = CGPoint(x: frame.midX, y: frame.midY)
            size = frame.size
            turn = 0
        }
    }

    /// A point on the photo (0 to 1 from its top left) as a point in the layer.
    func point(_ share: CGPoint) -> CGPoint {
        let x = (share.x - 0.5) * size.width
        let y = (share.y - 0.5) * size.height
        let angle = turn * .pi / 180
        return CGPoint(x: center.x + x * cos(angle) - y * sin(angle), y: center.y + x * sin(angle) + y * cos(angle))
    }

    /// A point in the layer as a point on the photo, held to the photo.
    func share(_ point: CGPoint) -> CGPoint {
        let dx = point.x - center.x
        let dy = point.y - center.y
        let angle = turn * .pi / 180
        let x = (dx * cos(angle) + dy * sin(angle)) / max(size.width, 1) + 0.5
        let y = (-dx * sin(angle) + dy * cos(angle)) / max(size.height, 1) + 0.5
        return CGPoint(x: min(max(x, 0), 1), y: min(max(y, 0), 1))
    }

    /// The box two points in the layer span on the photo.
    func box(from start: CGPoint, to end: CGPoint) -> CGRect {
        let first = share(start)
        let second = share(end)
        return CGRect(
            x: min(first.x, second.x),
            y: min(first.y, second.y),
            width: abs(first.x - second.x),
            height: abs(first.y - second.y)
        )
    }
}

/// The spots on the picture while blurring: those to blur shaded, those left dashed; by hand, a drag draws a box.
struct MomentsStudioBlurLayer: View {
    let model: MomentsComposerModel
    let picture: CGSize?
    /// Drawing boxes by hand: a drag on the picture draws one.
    let byHand: Bool
    let onFinished: () -> Void
    @State private var drawing: CGRect?

    var body: some View {
        if let state = model.studioBlur, byHand || state.blurred == nil {
            GeometryReader { geo in
                let frame = MomentsStudioBlurFrame(model: model, picture: picture, layer: geo.size)
                ZStack(alignment: .topLeading) {
                    if byHand {
                        Color.clear
                            .contentShape(Rectangle())
                            .gesture(drawGesture(frame))
                    }
                    ForEach(state.spots) { spot in
                        box(spot.box, in: frame, on: spot.blur)
                    }
                    if let drawing {
                        box(drawing, in: frame, on: true)
                    }
                    if byHand {
                        handBar
                            .padding(.top, geo.safeAreaInsets.top + 64)
                            .frame(maxWidth: .infinity)
                    }
                }
            }
        }
    }

    private var handBar: some View {
        HStack(spacing: Spacing.s3) {
            Text("Drag over what to blur")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(.white)
            Button("Done", action: onFinished)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(.white)
                .accessibilityIdentifier("moments.studio.blur.handDone")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .background(Capsule().fill(Color.black.opacity(0.62)))
    }

    /// A box on the photo, drawn where the photo shows it: sized by the photo, turned with it.
    private func box(_ share: CGRect, in frame: MomentsStudioBlurFrame, on: Bool) -> some View {
        let middle = frame.point(CGPoint(x: share.midX, y: share.midY))
        return RoundedRectangle(cornerRadius: 8, style: .continuous)
            .fill(on ? Color.white.opacity(0.35) : Color.clear)
            .background(on ? AnyShapeStyle(.ultraThinMaterial) : AnyShapeStyle(Color.clear), in: RoundedRectangle(cornerRadius: 8))
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .stroke(Color.white, style: StrokeStyle(lineWidth: 2, dash: on ? [] : [6, 4]))
            )
            .frame(width: share.width * frame.size.width, height: share.height * frame.size.height)
            .rotationEffect(.degrees(frame.turn))
            .position(x: middle.x, y: middle.y)
            .allowsHitTesting(false)
    }

    private func drawGesture(_ frame: MomentsStudioBlurFrame) -> some Gesture {
        DragGesture(minimumDistance: 6)
            .onChanged { value in drawing = frame.box(from: value.startLocation, to: value.location) }
            .onEnded { value in
                model.addBlurBox(frame.box(from: value.startLocation, to: value.location))
                drawing = nil
            }
    }
}

/// The Blur sheet on the Studio's stage, and what its closing does.
struct MomentsStudioBlurSheetHost: ViewModifier {
    let model: MomentsComposerModel
    @Binding var shows: Bool
    @Binding var byHand: Bool

    func body(content: Content) -> some View {
        // A sheet on phones, a panel beside the picture on big screens: the spots it lists stay in view.
        content.studioToolSheet(isPresented: $shows) {
            // Closed by a swipe with a hand-drawn box not blurred in yet: it is blurred in (never while going to draw one).
            guard !byHand else { return }
            Task { await model.blurWhatWaits() }
        } content: {
            MomentsStudioBlurSheet(model: model) {
                shows = false
                byHand = true
            } onDone: {
                shows = false
            }
        }
    }
}
