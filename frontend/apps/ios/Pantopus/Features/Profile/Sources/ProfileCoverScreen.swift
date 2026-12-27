//
//  ProfileCoverScreen.swift
//  Pantopus
//
//  The picture at the top of a profile, on the whole screen: all of it, enlarged by a pinch or a double tap, closed by
//  ✕ or a pull down. On your own profile it can be changed, adjusted or removed from here, without leaving the screen.
//

import SwiftUI
import UIKit

struct ProfileCoverScreen: View {
    let page: ProfilePageModel
    let cover: ProfileCoverDTO
    let header: ProfilePageHeaderDTO
    let avatarColor: ProfileAvatarColor
    /// Your own page, not a preview of it: Change, Adjust and Remove.
    let canChange: Bool

    @State private var image: UIImage?
    @State private var failed = false
    @State private var pull: CGFloat = 0
    @State private var start = ProfileCoverEditor.Start.none
    @State private var confirmingRemove = false
    @State private var removing = false
    @State private var problem: String?
    /// The window that has just saved, kept while the screen goes, so the picture before it doesn't show again.
    @State private var saved: ProfileCoverEditorModel?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(page: ProfilePageModel, cover: ProfileCoverDTO, header: ProfilePageHeaderDTO, avatarColor: ProfileAvatarColor, canChange: Bool) {
        self.page = page
        self.cover = cover
        self.header = header
        self.avatarColor = avatarColor
        self.canChange = canChange
        // The page has just drawn it, so there is nothing to wait for.
        _image = State(initialValue: PantopusImagePipeline.shared.cachedImage(for: cover.url))
    }

    var body: some View {
        ZStack {
            if let editor = page.cover.editor ?? saved {
                ProfileCoverEditor(
                    model: editor,
                    name: header.name,
                    portraitURL: header.portraitURL,
                    avatarColor: avatarColor,
                    start: start,
                    onSaved: { await page.coverChanged() },
                    onFinished: editorFinished
                )
                .transition(.opacity)
            } else {
                whole.transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: page.cover.editor == nil && saved == nil)
    }

    /// Saved: back to the profile, where the new picture is. Not saved: back to the picture.
    private func editorFinished(saved: Bool) {
        if saved {
            self.saved = page.cover.editor
            close()
        }
        page.cover.closeEditor()
    }

    private var whole: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            picture.ignoresSafeArea()
        }
        .overlay(alignment: .topLeading) {
            Button(action: close) { PictureBarButtonFace(icon: .x) }
                .buttonStyle(.plain)
                .pointerLift(cornerRadius: Radii.pill)
                .accessibilityLabel("Close the picture")
                .accessibilityIdentifier("profileCoverClose")
                .padding(Spacing.s2)
        }
        .overlay(alignment: .bottom) { if canChange { changes } }
        .environment(\.colorScheme, .dark)
        .statusBarHidden()
        .closesOnEscape("Close the picture", perform: close)
        .accessibilityElement(children: .contain)
        .accessibilityAction(.escape, close)
        .accessibilityIdentifier("profileCoverWhole")
        .alert("Remove this picture?", isPresented: $confirmingRemove) {
            Button("Remove picture", role: .destructive) { Task { await remove() } }
                .accessibilityIdentifier("profileCoverRemoveConfirm")
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The top of your profile goes back to how it was before you added one.")
        }
        .task { await load() }
    }

    @ViewBuilder private var picture: some View {
        if let image {
            CardPhotoZoom(image: image, onPull: { pull = $0 }, onPulledAway: close)
                .opacity(faded(over: 280, atLeast: 0.5))
                .accessibilityElement()
                .accessibilityLabel(canChange ? "Your picture at the top" : "\(header.firstName)'s picture at the top")
                .accessibilityAddTraits(.isImage)
                .accessibilityIdentifier("profileCoverPicture")
        } else if failed {
            VStack(spacing: Spacing.s3) {
                Text("This picture couldn't be opened. Check your connection.")
                    .scaledFont(15)
                    .foregroundStyle(SkyPalette.white.color)
                    .multilineTextAlignment(.center)
                GhostButton(title: "Try again") { await load() }
                    .frame(maxWidth: 220)
            }
            .padding(Spacing.s5)
            .centeredClearOfFold()
        } else {
            ProgressView().tint(SkyPalette.white.color).accessibilityLabel("Opening the picture").centeredClearOfFold()
        }
    }

    /// Fades with the pull, down to `least` once it has gone this far.
    private func faded(over distance: CGFloat, atLeast least: Double) -> Double {
        max(least, 1 - Double(pull / distance))
    }

    // MARK: - Your own picture

    private var changes: some View {
        VStack(spacing: Spacing.s2) {
            if let problem {
                Text(problem)
                    .scaledFont(14)
                    .foregroundStyle(SkyPalette.white.color)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, Spacing.s3)
                    .padding(.vertical, Spacing.s2)
                    .background(SkyPalette.black.color(opacity: 0.6), in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .accessibilityIdentifier("profileCoverRemoveProblem")
            }
            HStack(spacing: Spacing.s1) {
                Menu {
                    Button("Choose a photo") { edit(.library) }
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        Button("Take a photo") { edit(.camera) }
                    }
                } label: { face(.camera, "Change") }
                    .menuStyle(.button)
                    .buttonStyle(.plain)
                    .accessibilityLabel("Change the picture")
                    .accessibilityIdentifier("profileCoverChange")
                Button { edit(.none) } label: { face(.slidersHorizontal, "Adjust") }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Adjust what shows at the top")
                    .accessibilityIdentifier("profileCoverAdjust")
                Button { confirmingRemove = true } label: { face(.trash2, "Remove") }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove the picture")
                    .accessibilityIdentifier("profileCoverRemove")
            }
            .disabled(removing)
            .opacity(removing ? 0.5 : 1)
            .padding(Spacing.s1)
            .background(SkyPalette.black.color(opacity: 0.5), in: Capsule())
            .overlay(Capsule().strokeBorder(SkyPalette.white.color(opacity: 0.22), lineWidth: 1))
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s3)
        .besideFold()
        .opacity(faded(over: 60, atLeast: 0))
    }

    private func face(_ icon: PantopusIcon, _ title: String) -> some View {
        HStack(spacing: 6) {
            Icon(icon, size: 17, strokeWidth: 2.1, color: SkyPalette.white.color)
            Text(title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(SkyPalette.white.color)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 44)
        .contentShape(Capsule())
        .pointerHighlight(cornerRadius: Radii.pill)
    }

    private func edit(_ start: ProfileCoverEditor.Start) {
        self.start = start
        problem = nil
        page.cover.edit()
    }

    private func remove() async {
        removing = true
        problem = nil
        defer { removing = false }
        do {
            _ = try await APIClient.shared.request(ProfilePageEndpoints.removeCover(), as: ProfileCoverAnswerDTO.self)
            await page.coverChanged()
            close()
        } catch {
            problem = "Couldn't remove it. Check your connection and try again."
        }
    }

    private func load() async {
        guard image == nil else { return }
        failed = false
        let loaded = await PantopusImagePipeline.shared.image(for: cover.url)
        guard !Task.isCancelled else { return }
        image = loaded
        failed = loaded == nil
    }

    private func close() {
        page.cover.opened = nil
    }
}
