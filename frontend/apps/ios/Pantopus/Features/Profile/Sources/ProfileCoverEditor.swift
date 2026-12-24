//
//  ProfileCoverEditor.swift
//  Pantopus
//
//  "Picture at the top" of your own profile: choose a photo or take one, then drag and pinch it in a window of the
//  top's own shape, with your portrait where it will stand. Opened from the sky when there is no picture yet, and from
//  the picture itself (`ProfileCoverScreen`) to change or adjust it.
//

import PhotosUI
import SwiftUI
import UIKit

struct ProfileCoverEditor: View {
    enum Start {
        case none, library, camera
    }

    @Bindable var model: ProfileCoverEditorModel
    let name: String
    let portraitURL: URL?
    let avatarColor: ProfileAvatarColor
    /// What opens at once: the library or the camera, when that is what was tapped.
    var start = Start.none
    /// Saved, and what follows it (the page reading itself again), before the window goes.
    let onSaved: () async -> Void
    /// The window goes: true once the picture is saved.
    let onFinished: (_ saved: Bool) -> Void

    @State private var picking = false
    @State private var picked: PhotosPickerItem?
    @State private var showsCamera = false
    @State private var taken: UIImage?
    @State private var confirmingDiscard = false
    @State private var finishing = false
    @State private var started = false
    /// The preview's width: the portrait covers as much of the picture here as it will on the page.
    @State private var room: CGFloat = 361
    @GestureState private var pinch: CGFloat = 1
    @GestureState private var drag: CGSize = .zero
    @Environment(\.dynamicTypeSize) private var typeSize

    private var busy: Bool {
        model.saving || finishing
    }

    private var hasCamera: Bool {
        UIImagePickerController.isSourceTypeAvailable(.camera)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    top
                    if model.image != nil {
                        // Cropping looks like hiding, and it isn't.
                        Text("Only this part shows at the top. A tap shows the whole picture, including what you leave out here.")
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.appText)
                            .fixedSize(horizontal: false, vertical: true)
                        zoom
                    }
                    if let problem = model.problem {
                        Text(problem)
                            .scaledFont(14)
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("profileCoverProblem")
                    }
                    choices
                    if model.image == nil {
                        Text("Anyone who opens your profile sees it at the top, and a tap shows them the whole picture.")
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(Spacing.s4)
            }
            .scrollBounceBehavior(.basedOnSize)
            .background(Theme.Color.appBg)
            .safeAreaInset(edge: .bottom) { if model.image != nil { saveBar } }
            .profileColumn()
            .navigationTitle("Picture at the top")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: close)
                        .disabled(busy)
                        .accessibilityIdentifier("profileCoverCancel")
                }
            }
            .closesOnEscape("Cancel", enabled: !busy, perform: close)
            .alert("Leave without saving your picture?", isPresented: $confirmingDiscard) {
                Button("Leave without saving", role: .destructive) { onFinished(false) }
                Button("Keep changing", role: .cancel) {}
            }
        }
        .addsDroppedPhotos(limit: 1, enabled: !busy && !model.reading) { photos, _ in
            guard let data = photos.first?.data else { return }
            Task { await model.use { data } }
        }
        .photosPicker(isPresented: $picking, selection: $picked, matching: .images)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task { await model.use { try? await item.loadTransferable(type: Data.self) } }
        }
        .fullScreenCover(isPresented: $showsCamera, onDismiss: useTaken) {
            SystemCameraPicker(isPresented: $showsCamera) { taken = $0 }
                .ignoresSafeArea()
        }
        .keepsTypedWords(model.holdsWork, isBusy: busy)
        .task {
            if !started {
                started = true
                if start != .none {
                    // Once the menu it was picked from has gone: a picker opened under a closing menu doesn't show.
                    try? await Task.sleep(for: .milliseconds(400))
                    if start == .camera, hasCamera { showsCamera = true } else { picking = true }
                }
            }
            await model.openCurrent()
        }
        .accessibilityIdentifier("profileCoverEditor")
    }

    // MARK: - The top as it will look

    private var mark: CGFloat {
        (room * model.mark).rounded()
    }

    private var top: some View {
        VStack(spacing: Spacing.s0) {
            GeometryReader { room in
                ZStack {
                    if let image = model.image {
                        placed(image, in: room.size)
                    } else {
                        empty
                    }
                    if model.reading {
                        ProgressView()
                            .controlSize(.large)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(Theme.Color.appSurfaceSunken.opacity(0.6))
                            .accessibilityLabel("Opening the picture")
                    }
                }
            }
            .aspectRatio(model.shape, contentMode: .fit)
            // Your portrait where it stands on the page, so nothing you want seen ends up behind it.
            ProfileAvatarDisc(name: name, showsInitials: !name.isEmpty, imageURL: portraitURL, color: avatarColor, size: mark * 0.62)
                .frame(width: mark, height: mark)
                .background(Theme.Color.appSurface, in: Circle())
                .padding(.top, -mark / 2)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            Text(name)
                .scaledFont(20, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .multilineTextAlignment(.center)
                .padding(.horizontal, Spacing.s4)
                .padding(.bottom, Spacing.s4)
                .padding(.top, -Spacing.s1)
                .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room = $0 }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
    }

    private var empty: some View {
        Button { picking = true } label: {
            VStack(spacing: Spacing.s2) {
                Icon(.image, size: 28, strokeWidth: 1.8, color: Theme.Color.appTextSecondary)
                if !typeSize.isAccessibilitySize {
                    Text("No picture yet")
                        .scaledFont(14, weight: .medium)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            // Above the portrait, which stands over the lower half.
            .padding(.bottom, mark / 2)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Theme.Color.appSurfaceSunken)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.reading)
        .accessibilityLabel("No picture yet. Choose a photo")
        .accessibilityIdentifier("profileCoverEmpty")
    }

    private func placed(_ image: UIImage, in window: CGSize) -> some View {
        let now = model.crop.changed(by: pinch, moved: drag, of: model.pictureSize, in: window)
        return ProfileCoverPart(
            image: Image(uiImage: image),
            part: now.part(of: model.pictureSize, shape: window.width / max(1, window.height))
        )
        .contentShape(Rectangle())
        // Before the page's own scroll and the sheet's pull: a finger on the picture moves the picture.
        .highPriorityGesture(
            SimultaneousGesture(
                MagnifyGesture()
                    .updating($pinch) { value, state, _ in state = value.magnification }
                    .onEnded { change(by: $0.magnification, moved: .zero, in: window) },
                DragGesture(minimumDistance: 1)
                    .updating($drag) { value, state, _ in state = value.translation }
                    .onEnded { change(by: 1, moved: $0.translation, in: window) }
            )
        )
        .allowsHitTesting(!busy)
        .accessibilityElement()
        .accessibilityLabel("Your picture")
        .accessibilityHint("Drag it to choose what shows. The slider below makes it larger.")
        .accessibilityIdentifier("profileCoverCrop")
        .accessibilityAction(named: "Show more of the left") { nudge(1, 0, in: window) }
        .accessibilityAction(named: "Show more of the right") { nudge(-1, 0, in: window) }
        .accessibilityAction(named: "Show more of the top") { nudge(0, 1, in: window) }
        .accessibilityAction(named: "Show more of the bottom") { nudge(0, -1, in: window) }
    }

    /// A fifth of the window at a time, for VoiceOver.
    private func nudge(_ across: CGFloat, _ down: CGFloat, in window: CGSize) {
        change(by: 1, moved: CGSize(width: across * window.width / 5, height: down * window.height / 5), in: window)
    }

    private func change(by scale: CGFloat, moved: CGSize, in window: CGSize) {
        model.crop = model.crop.changed(by: scale, moved: moved, of: model.pictureSize, in: window)
    }

    // MARK: - Controls

    private var zoom: some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            Text("Drag to move it. Pinch or use the slider to make it larger.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityHidden(true)
            HStack(spacing: Spacing.s3) {
                Icon(.image, size: 14, color: Theme.Color.appTextSecondary)
                Slider(value: $model.crop.zoom, in: ProfileCoverCrop.zooms) { Text("How large the picture is") }
                    .tint(Theme.Color.primary600)
                    .disabled(busy)
                    .accessibilityIdentifier("profileCoverZoom")
                Icon(.image, size: 22, color: Theme.Color.appTextSecondary)
            }
        }
    }

    @ViewBuilder private var choices: some View {
        let library = model.image == nil ? "Choose a photo" : "Choose another photo"
        let across = hasCamera && !typeSize.isAccessibilitySize
            ? AnyLayout(HStackLayout(spacing: Spacing.s3))
            : AnyLayout(VStackLayout(spacing: Spacing.s3))
        across {
            Group {
                if model.image == nil {
                    PrimaryButton(title: library, isEnabled: !busy && !model.reading) { picking = true }
                } else {
                    GhostButton(title: library, isEnabled: !busy && !model.reading) { picking = true }
                }
            }
            .accessibilityIdentifier("profileCoverChoose")
            if hasCamera {
                GhostButton(title: "Take a photo", isEnabled: !busy && !model.reading) { showsCamera = true }
                    .accessibilityIdentifier("profileCoverTake")
            }
        }
    }

    private var saveBar: some View {
        PrimaryButton(title: "Save", isLoading: busy, isEnabled: model.holdsWork && !busy && !model.reading) { await save() }
            .accessibilityIdentifier("profileCoverSave")
            .padBottomActionWidth()
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .frame(maxWidth: .infinity)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }

    private func save() async {
        guard await model.save() else { return }
        finishing = true
        await onSaved()
        onFinished(true)
    }

    private func close() {
        if model.holdsWork { confirmingDiscard = true } else { onFinished(false) }
    }

    private func useTaken() {
        guard let photo = taken else { return }
        taken = nil
        model.use(photo)
    }
}
