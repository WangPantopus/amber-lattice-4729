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
    /// Each one was in front once: before that none can be used.
    @State private var seen: Set<UUID> = []
    @State private var covering: CrewDayPhotoTray.Waiting?
    @State private var asksToLeave = false
    @State private var asksToLeaveAll = false
    @State private var size = CGSize.zero

    private var at: Int {
        min(shown, max(0, tray.waiting.count - 1))
    }

    /// The next one after this that nobody has looked at.
    private var unseen: Int? {
        let count = tray.waiting.count
        return (1..<max(count, 1)).map { (at + $0) % count }.first { !seen.contains(tray.waiting[$0].id) }
    }

    var body: some View {
        Group {
            if let covering {
                CrewDayCoverPage(tray: tray, photo: covering, page: size) { self.covering = nil }
                    .id(covering.id)
            } else if tray.waiting.indices.contains(at) {
                check(tray.waiting[at])
                    .onChange(of: tray.waiting[at].id, initial: true) { _, id in seen.insert(id) }
            } else {
                Theme.Color.appBg
            }
        }
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.photos.checkPage")
    }

    private func check(_ photo: CrewDayPhotoTray.Waiting) -> some View {
        let count = tray.waiting.count
        return VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(
                title: count == 1 ? "Check this photo" : "Check these photos",
                onBack: { asksToLeaveAll = true },
                backCloses: true,
                action: nil,
                scalesType: true
            )
            .confirmationDialog(
                count == 1 ? "Leave this photo out?" : "Leave these \(count) photos out?",
                isPresented: $asksToLeaveAll,
                titleVisibility: .visible
            ) {
                Button("Leave \(count == 1 ? "it" : "them") out", role: .destructive) {
                    tray.leaveAllOut()
                    onClose()
                }
            } message: {
                Text(count == 1 ? "It hasn't been sent." : "They haven't been sent.")
            }
            CrewDayColumns {
                VStack(spacing: Spacing.s3) {
                    CrewDayZoomedPhoto(
                        image: photo.preview,
                        most: CrewDayWholePhoto<EmptyView>.most(size),
                        label: "Photo \(at + 1) of \(count), in full"
                    )
                    .id(photo.id)
                    if count > 1 { turns(count) }
                }
                .crewDaySection(.leading, 0)
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    if tray.isUnread { CrewDayProblemNote(text: CrewDayPhotoTray.unread) }
                    CrewDayBeside(alignment: .center) {
                        CrewDayIconButton(title: "Cover a part", icon: .square) { covering = photo }
                            .accessibilityIdentifier("crewDay.photos.cover")
                        leaveOut(photo)
                    }
                    CrewDayPanel(title: "Make sure it shows") {
                        CrewDayQuietLine(icon: .userX, text: "No faces")
                        CrewDayQuietLine(icon: .car, text: "No license plates")
                        CrewDayQuietLine(icon: .house, text: "No house numbers or mail")
                        CrewDayWords(text: "We remove the saved location. Nothing is sent before you use it.", isQuiet: true)
                    }
                }
                .crewDaySection(CrewDayWholePhoto<EmptyView>.beside(size), 1)
            }
            CrewDayDock {
                if let unseen {
                    PrimaryButton(title: "Next photo") { shown = unseen }
                        .accessibilityIdentifier("crewDay.photos.next")
                } else {
                    PrimaryButton(title: count == 1 ? "Use this photo" : "Use these \(count) photos") { onUse() }
                        .accessibilityIdentifier("crewDay.photos.use")
                }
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
            CrewDayGlyphButton(icon: .chevronRight, label: "Photo after") { shown = (at + 1) % count }
        }
    }

    /// One just taken is nowhere else: it asks, as the ✕ does.
    private func leaveOut(_ photo: CrewDayPhotoTray.Waiting) -> some View {
        CrewDayIconButton(title: "Leave it out", icon: .trash2) { asksToLeave = true }
            .accessibilityIdentifier("crewDay.photos.leaveOut")
            .confirmationDialog("Leave this photo out?", isPresented: $asksToLeave, titleVisibility: .visible) {
                Button("Leave it out", role: .destructive) {
                    tray.leaveOut(photo)
                    if tray.waiting.isEmpty { onClose() }
                }
            } message: {
                Text("It hasn't been sent.")
            }
    }
}

/// A photo as large as the page allows, in its own shape, with something of the same size over it.
struct CrewDayWholePhoto<Over: View>: View {
    let image: UIImage
    let most: CGFloat
    @ViewBuilder var over: () -> Over

    var body: some View {
        Image(uiImage: image)
            .resizable()
            .aspectRatio(max(image.size.width, 1) / max(image.size.height, 1), contentMode: .fit)
            // Whoever stands over it says what it is.
            .accessibilityHidden(true)
            .overlay { over() }
            .frame(maxWidth: .infinity, maxHeight: most)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    /// Nearly half of the page, so what can be done with it stays in view.
    static func most(_ page: CGSize) -> CGFloat {
        max(260, page.height * 0.46)
    }

    /// Beside the photo in a wide window. In an upright one the photo takes the whole width, and the rest stands under it.
    static func beside(_ page: CGSize) -> PlaceColumn {
        page.width > page.height ? .trailing : .leading
    }
}

/// Two fingers, or a double tap, bring a house number close enough to read.
private struct CrewDayZoomedPhoto: View {
    let image: UIImage
    let most: CGFloat
    let label: String
    @State private var scale: CGFloat = 1
    @State private var offset = CGSize.zero
    @GestureState private var pinch: CGFloat = 1
    @GestureState private var drag = CGSize.zero

    var body: some View {
        CrewDayWholePhoto(image: image, most: most) {
            GeometryReader { room in
                let now = min(6, max(1, scale * pinch))
                let place = kept(CGSize(width: offset.width + drag.width, height: offset.height + drag.height), now, room.size)
                Image(uiImage: image)
                    .resizable()
                    .scaleEffect(now)
                    .offset(place)
                    .contentShape(Rectangle())
                    .onTapGesture(count: 2) { withAnimation { zoom(scale > 1 ? 1 : 3) } }
                    .gesture(moving(room.size), including: scale > 1 ? .all : .subviews)
                    .simultaneousGesture(MagnifyGesture().updating($pinch) { value, state, _ in state = value.magnification }
                        .onEnded { zoom(scale * $0.magnification) })
                    .accessibilityElement()
                    .accessibilityLabel(label)
                    .accessibilityAddTraits(.isImage)
                    .accessibilityZoomAction { zoom($0.direction == .zoomIn ? scale + 1 : scale - 1) }
            }
            .clipped()
        }
    }

    private func moving(_ size: CGSize) -> some Gesture {
        DragGesture()
            .updating($drag) { value, state, _ in state = value.translation }
            .onEnded { value in
                offset = kept(
                    CGSize(width: offset.width + value.translation.width, height: offset.height + value.translation.height), scale, size
                )
            }
    }

    private func zoom(_ to: CGFloat) {
        scale = min(6, max(1, to))
        if scale == 1 { offset = .zero }
    }

    /// Never past the photo's own edge.
    private func kept(_ offset: CGSize, _ scale: CGFloat, _ size: CGSize) -> CGSize {
        let (wide, high) = (size.width * (scale - 1) / 2, size.height * (scale - 1) / 2)
        return CGSize(width: min(wide, max(-wide, offset.width)), height: min(high, max(-high, offset.height)))
    }
}

struct CrewDayGlyphButton: View {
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
