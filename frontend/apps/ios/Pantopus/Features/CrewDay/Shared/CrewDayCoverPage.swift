//
//  CrewDayCoverPage.swift
//  Pantopus
//
//  "Cover a part": solid boxes over parts of one photo, drawn with a finger or set with buttons.
//

import SwiftUI

struct CrewDayCoverPage: View {
    let tray: CrewDayPhotoTray
    let photo: CrewDayPhotoTray.Waiting
    /// The whole page's size.
    let page: CGSize
    let onDone: @MainActor () -> Void
    @State private var boxes: [CrewDayCover] = []
    @State private var chosen: Int?
    /// The boxes before each step, for "Undo". Moving one box, however far, is one step.
    @State private var earlier: [[CrewDayCover]] = []
    @State private var isMoving = false
    @State private var isWorking = false
    @State private var problem: String?
    @State private var isDrawing = false
    @State private var asksToKeep = false

    private static let step: CGFloat = 0.02

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Cover a part", onBack: back, action: nil, scalesType: true)
                // A box that is only drawn covers nothing yet.
                .confirmationDialog("Cover what you drew?", isPresented: $asksToKeep, titleVisibility: .visible) {
                    Button("Cover it") { Task { await cover() } }
                    Button("Don't cover it", role: .destructive, action: onDone)
                } message: {
                    Text("Without it the photo shows everything.")
                }
            CrewDayColumns {
                CrewDayWholePhoto(image: photo.preview, most: CrewDayWholePhoto<EmptyView>.most(page)) {
                    CrewDayCoverArea(boxes: boxes, chosen: chosen, isDrawing: $isDrawing) { box in
                        put(boxes + [box], choosing: boxes.count)
                    } onChoose: { index in
                        (chosen, isMoving) = (index, false)
                    }
                    .disabled(isWorking)
                }
                .crewDaySection(.leading, 0)
                controls.disabled(isWorking).crewDaySection(CrewDayWholePhoto<EmptyView>.beside(page), 1)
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
            // They keep their place, so a second tap never lands on something else.
            CrewDayBeside(alignment: .center) {
                CrewDayIconButton(title: "Add a box", icon: .plus) { put(boxes + [.middle], choosing: boxes.count) }
                    .accessibilityIdentifier("crewDay.cover.add")
                CrewDayIconButton(title: "Undo", icon: .undo2, perform: undo)
                    .disabled(earlier.isEmpty)
                    .opacity(earlier.isEmpty ? 0.5 : 1)
                    .accessibilityIdentifier("crewDay.cover.undo")
            }
            if let chosen, boxes.indices.contains(chosen) { moves(chosen) }
            if !boxes.isEmpty {
                CrewDayBeside(alignment: .center) {
                    CrewDayWords(text: count, isQuiet: true).accessibilityLabel(words)
                    CrewDayQuietButton(title: "Start again", fills: false) { put([]) }
                }
            }
        }
    }

    /// For a finger, and for whoever uses a screen reader: they move the chosen box, change its size or shape, or take it off.
    private func moves(_ index: Int) -> some View {
        let step = Self.step
        return LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: Spacing.s2)], alignment: .leading, spacing: Spacing.s2) {
            Group {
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
                CrewDayGlyphButton(icon: .arrowRightLeft, label: "Wider") { change(index) { $0.changed(x: -step / 2, w: step) } }
                CrewDayGlyphButton(icon: .arrowDownUp, label: "Taller") { change(index) { $0.changed(y: -step / 2, h: step) } }
            }
            // Held down they go on.
            .buttonRepeatBehavior(.enabled)
            CrewDayGlyphButton(icon: .trash2, label: "Take this box off") {
                put(boxes.enumerated().filter { $0.offset != index }.map(\.element))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Covered part \(index + 1)")
    }

    private var count: String {
        boxes.count == 1 ? "1 part is covered." : "\(boxes.count) parts are covered."
    }

    /// Where the chosen box is, for whoever can't see it.
    private var words: String {
        guard let chosen, boxes.indices.contains(chosen) else { return count }
        let box = boxes[chosen]
        let part = { (value: CGFloat) in "\(Int((value * 100).rounded()))%" }
        return "\(count) Part \(chosen + 1) starts \(part(box.x)) from the left and \(part(box.y)) from the top. "
            + "It is \(part(box.w)) wide and \(part(box.h)) high."
    }

    // MARK: Its steps

    private func put(_ now: [CrewDayCover], choosing index: Int? = nil) {
        earlier.append(boxes)
        boxes = now
        (chosen, isMoving, problem) = (index, false, nil)
    }

    private func change(_ index: Int, _ by: (CrewDayCover) -> CrewDayCover) {
        guard boxes.indices.contains(index) else { return }
        if !isMoving { earlier.append(boxes) }
        isMoving = true
        boxes[index] = by(boxes[index])
    }

    private func undo() {
        guard let before = earlier.popLast() else { return }
        boxes = before
        (chosen, isMoving, problem) = (nil, false, nil)
    }

    private func back() {
        guard !isWorking else { return }
        if boxes.isEmpty { onDone() } else { asksToKeep = true }
    }

    private func cover() async {
        guard !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        if await tray.cover(photo, with: boxes) {
            onDone()
        } else {
            problem = "This phone couldn't draw the covered photo. Your photo is as it was. Leave it out, or try again."
        }
    }
}

/// The boxes where they will be drawn. A drag draws one around the finger's whole way, a tap picks one.
private struct CrewDayCoverArea: View {
    let boxes: [CrewDayCover]
    let chosen: Int?
    @Binding var isDrawing: Bool
    let onDrawn: @MainActor (CrewDayCover) -> Void
    let onChoose: @MainActor (Int?) -> Void
    /// All that the finger went over.
    @State private var way: CGRect?
    /// False again also when the system takes the finger away: a call, or a second finger.
    @GestureState private var isDown = false

    var body: some View {
        GeometryReader { room in
            let drawn = way.flatMap { CrewDayCover.around($0, in: room.size) }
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
        .onChange(of: isDown) { _, now in
            if !now { (way, isDrawing) = (nil, false) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.cover.area")
    }

    private func drawing(in size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($isDown) { _, state, _ in state = true }
            .onChanged { drag in
                isDrawing = true
                way = reach(drag)
            }
            .onEnded { drag in
                let all = reach(drag)
                (way, isDrawing) = (nil, false)
                if let box = CrewDayCover.around(all, in: size) {
                    onDrawn(box)
                } else {
                    onChoose(boxes.lastIndex { $0.holds(drag.location, in: size) })
                }
            }
    }

    private func reach(_ drag: DragGesture.Value) -> CGRect {
        let now = CGRect(origin: drag.location, size: .zero)
        return (way ?? CGRect(origin: drag.startLocation, size: .zero)).union(now)
    }
}
