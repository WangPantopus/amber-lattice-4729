//
//  CrewDayPhotoCheck.swift
//  Pantopus
//
//  "Check this photo", before it goes anywhere: what to look for, and covering a part or leaving it out. Nothing is looked
//  for or suggested here. The person who took it decides.
//

import SwiftUI

struct CrewDayPhotoCheckPage: View {
    let tray: CrewDayPhotoTray
    let onUse: @MainActor () -> Void
    let onClose: @MainActor () -> Void
    @State private var shown = 0
    @State private var covering: CrewDayPhotoTray.Waiting?
    @State private var asksToLeave = false

    private var at: Int {
        min(shown, max(0, tray.waiting.count - 1))
    }

    var body: some View {
        Group {
            if let covering {
                CrewDayCoverPage(tray: tray, photo: covering) { self.covering = nil }
                    .id(covering.id)
            } else if tray.waiting.indices.contains(at) {
                check(tray.waiting[at])
            } else {
                Theme.Color.appBg
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.photos.checkPage")
    }

    private func check(_ photo: CrewDayPhotoTray.Waiting) -> some View {
        let count = tray.waiting.count
        return VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(
                title: count == 1 ? "Check this photo" : "Check these photos",
                onBack: { asksToLeave = true },
                backCloses: true,
                action: nil,
                scalesType: true
            )
            .confirmationDialog(
                count == 1 ? "Leave this photo out?" : "Leave these \(count) photos out?",
                isPresented: $asksToLeave,
                titleVisibility: .visible
            ) {
                Button("Leave \(count == 1 ? "it" : "them") out", role: .destructive) {
                    tray.leaveAllOut()
                    onClose()
                }
            } message: {
                Text("Nothing was sent.")
            }
            CrewDayColumns {
                VStack(spacing: Spacing.s3) {
                    CrewDayWholePhoto(image: photo.preview)
                        .accessibilityElement()
                        .accessibilityLabel("Photo \(at + 1) of \(count), in full")
                        .accessibilityAddTraits(.isImage)
                    if count > 1 { turns(count) }
                }
                .crewDaySection(.leading, 0)
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    CrewDayBeside(alignment: .center) {
                        CrewDayIconButton(title: "Cover a part", icon: .square) { covering = photo }
                            .accessibilityIdentifier("crewDay.photos.cover")
                        CrewDayIconButton(title: "Leave it out", icon: .trash2) { leaveOut(photo) }
                            .accessibilityIdentifier("crewDay.photos.leaveOut")
                    }
                    CrewDayPanel(title: "Make sure it shows") {
                        CrewDayChecks(items: ["No faces", "No license plates", "No house numbers or mail"])
                        CrewDayWords(text: "We remove the saved location. Nothing is sent before you use it.", isQuiet: true)
                    }
                }
                .crewDaySection(.trailing, 1)
            }
            CrewDayDock {
                PrimaryButton(title: count == 1 ? "Use this photo" : "Use these \(count) photos") { onUse() }
                    .accessibilityIdentifier("crewDay.photos.use")
            }
        }
    }

    private func turns(_ count: Int) -> some View {
        HStack {
            CrewDayGlyphButton(icon: .chevronLeft, label: "Photo before") { shown = (at + count - 1) % count }
            Text("Photo \(at + 1) of \(count)")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .frame(maxWidth: .infinity)
            CrewDayGlyphButton(icon: .chevronRight, label: "Next photo") { shown = (at + 1) % count }
        }
    }

    private func leaveOut(_ photo: CrewDayPhotoTray.Waiting) {
        tray.leaveOut(photo)
        if tray.waiting.isEmpty { onClose() }
    }
}

/// A photo as large as the page allows, in its own shape, with something of the same size over it.
private struct CrewDayWholePhoto<Over: View>: View {
    let image: UIImage
    @ViewBuilder var over: () -> Over

    var body: some View {
        Image(uiImage: image)
            .resizable()
            .aspectRatio(max(image.size.width, 1) / max(image.size.height, 1), contentMode: .fit)
            .overlay { over() }
            .frame(maxWidth: .infinity, maxHeight: 440)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }
}

extension CrewDayWholePhoto where Over == EmptyView {
    init(image: UIImage) {
        self.init(image: image) { EmptyView() }
    }
}

private struct CrewDayGlyphButton: View {
    let icon: PantopusIcon
    let label: String
    let perform: @MainActor () -> Void

    var body: some View {
        Button(action: perform) {
            Icon(icon, size: 18, color: Theme.Color.appText)
                .frame(width: 46, height: 46)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

// MARK: - Covering a part

/// Solid boxes over parts of one photo, drawn with a finger or set with buttons.
private struct CrewDayCoverPage: View {
    let tray: CrewDayPhotoTray
    let photo: CrewDayPhotoTray.Waiting
    let onDone: @MainActor () -> Void
    @State private var boxes: [CrewDayCover] = []
    @State private var chosen: Int?
    @State private var isWorking = false
    @State private var problem: String?
    @State private var isDrawing = false

    private static let step: CGFloat = 0.02

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Cover a part", onBack: { if !isWorking { onDone() } }, action: nil, scalesType: true)
            CrewDayColumns {
                CrewDayWholePhoto(image: photo.preview) {
                    CrewDayCoverArea(boxes: boxes, chosen: chosen, isDrawing: $isDrawing) { box in
                        put(boxes + [box], choosing: boxes.count)
                    } onChoose: { chosen = $0 }
                        .disabled(isWorking)
                }
                .crewDaySection(.leading, 0)
                controls.disabled(isWorking).crewDaySection(.trailing, 1)
            }
            // The finger draws; the page moves beside the photo.
            .scrollDisabled(isDrawing)
            CrewDayDock {
                CrewDayProblemNote(text: problem)
                PrimaryButton(title: "Cover it", isLoading: isWorking, isEnabled: !boxes.isEmpty) { await cover() }
                    .accessibilityIdentifier("crewDay.cover.use")
            }
        }
        .onChange(of: words) { _, now in AccessibilityNotification.Announcement(now).post() }
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayWords(
                text: "Draw over a face, a license plate or a house number. What you cover is gone from the photo.",
                isQuiet: true
            )
            if let chosen { moves(chosen) }
            CrewDayIconButton(title: "Add a box", icon: .plus) { put(boxes + [.middle], choosing: boxes.count) }
                .accessibilityIdentifier("crewDay.cover.add")
            if !boxes.isEmpty {
                CrewDayBeside(alignment: .center) {
                    CrewDayQuietButton(title: "Undo", icon: .undo2) { put(Array(boxes.dropLast())) }
                    CrewDayQuietButton(title: "Start again") { put([]) }
                }
                CrewDayWords(text: boxes.count == 1 ? "1 part is covered." : "\(boxes.count) parts are covered.", isQuiet: true)
                    .accessibilityLabel(words)
            }
        }
    }

    /// For a finger, and for whoever uses a screen reader: they move the chosen box, change its size or take it off.
    private func moves(_ index: Int) -> some View {
        let step = Self.step
        return LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: Spacing.s2)], alignment: .leading, spacing: Spacing.s2) {
            CrewDayGlyphButton(icon: .arrowLeft, label: "Move left") { change(index) { $0.changed(x: -step) } }
            CrewDayGlyphButton(icon: .arrowRight, label: "Move right") { change(index) { $0.changed(x: step) } }
            CrewDayGlyphButton(icon: .arrowUp, label: "Move up") { change(index) { $0.changed(y: -step) } }
            CrewDayGlyphButton(icon: .arrowDown, label: "Move down") { change(index) { $0.changed(y: step) } }
            CrewDayGlyphButton(icon: .plus, label: "Larger") {
                change(index) { $0.changed(x: -step / 2, y: -step / 2, w: step, h: step) }
            }
            CrewDayGlyphButton(icon: .minus, label: "Smaller") {
                change(index) { $0.changed(x: step / 2, y: step / 2, w: -step, h: -step) }
            }
            CrewDayGlyphButton(icon: .trash2, label: "Take this box off") {
                put(boxes.enumerated().filter { $0.offset != index }.map(\.element))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Covered part \(index + 1)")
    }

    /// Where the chosen box is, for whoever can't see it.
    private var words: String {
        let count = boxes.count == 1 ? "1 part is covered." : "\(boxes.count) parts are covered."
        guard let chosen, boxes.indices.contains(chosen) else { return count }
        let box = boxes[chosen]
        let part = { (value: CGFloat) in "\(Int((value * 100).rounded()))%" }
        return "\(count) Part \(chosen + 1) starts \(part(box.x)) from the left and \(part(box.y)) from the top. "
            + "It is \(part(box.w)) wide and \(part(box.h)) high."
    }

    private func put(_ now: [CrewDayCover], choosing index: Int? = nil) {
        boxes = now
        chosen = index
        problem = nil
    }

    private func change(_ index: Int, _ by: (CrewDayCover) -> CrewDayCover) {
        guard boxes.indices.contains(index) else { return }
        boxes[index] = by(boxes[index])
    }

    private func cover() async {
        isWorking = true
        defer { isWorking = false }
        if await tray.cover(photo, with: boxes) {
            onDone()
        } else {
            problem = "This phone couldn't draw the covered photo. Your photo is as it was. Leave it out, or try again."
        }
    }
}

/// The boxes where they will be drawn. A drag draws one, a tap picks one.
private struct CrewDayCoverArea: View {
    let boxes: [CrewDayCover]
    let chosen: Int?
    @Binding var isDrawing: Bool
    let onDrawn: @MainActor (CrewDayCover) -> Void
    let onChoose: @MainActor (Int?) -> Void
    @State private var drawn: CrewDayCover?

    var body: some View {
        GeometryReader { room in
            ZStack(alignment: .topLeading) {
                Color.clear
                    .contentShape(Rectangle())
                    .accessibilityElement()
                    .accessibilityLabel("Your photo")
                    .accessibilityAddTraits(.isImage)
                ForEach(Array((boxes + [drawn].compactMap { $0 }).enumerated()), id: \.offset) { index, box in
                    let place = box.rect(in: room.size)
                    Rectangle()
                        .fill(Color.black)
                        .overlay {
                            if index == chosen { Rectangle().strokeBorder(Theme.Color.primary500, lineWidth: 2) }
                        }
                        .frame(width: place.width, height: place.height)
                        .offset(x: place.minX, y: place.minY)
                        .accessibilityElement()
                        .accessibilityLabel("Covered part \(index + 1) of \(boxes.count)")
                        .accessibilityAddTraits(index == chosen ? [.isButton, .isSelected] : .isButton)
                        .accessibilityAction { onChoose(index) }
                }
            }
            .highPriorityGesture(drawing(in: room.size))
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.cover.area")
    }

    private func drawing(in size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { drag in
                isDrawing = true
                drawn = CrewDayCover.between(drag.startLocation, drag.location, in: size)
            }
            .onEnded { drag in
                isDrawing = false
                drawn = nil
                if let box = CrewDayCover.between(drag.startLocation, drag.location, in: size) {
                    onDrawn(box)
                } else {
                    onChoose(boxes.lastIndex { $0.holds(drag.location, in: size) })
                }
            }
    }
}
