//
//  UnboxingView.swift
//  Pantopus
//
//  A17.14 — Unboxing scan-capture flow. A scan-first surface in the A17
//  archetype: a custom nav (back · "Unboxing" eyebrow · gallery/overflow),
//  a status-chip header row, and a phase-dependent body over a sticky
//  action shelf.
//
//    `.capture` — `CaptureFilmstrip` (CameraScanner viewfinder + filmstrip)
//      · AI elf · `DrawerSuggestionCard` · `OcrFactsList` (editable) ·
//      Confirm shelf.
//    `.filed`   — `FiledSummary` (banner + photo summary) · AI elf ·
//      `OcrFactsList` (locked) · `ScanNextCard` · View-in-drawer shelf.
//
//  The `CameraScanner` viewfinder falls back to a static placeholder under
//  the simulator / when camera access is off, and the scan-line honors
//  Reduce Motion — so snapshots are deterministic. Mirrors `UnboxingScreen`
//  on Android.
//
//  The shutter opens a real image source (system camera when the device
//  has one, otherwise the photo library); the picked JPEG is uploaded and
//  attached to the package by the view-model. Confirm files the warranty
//  paperwork to Home › Warranties and the assembly card posts the help
//  gig — all three are real writes.
//

// swiftlint:disable file_length type_body_length

import PhotosUI
import SwiftUI
import UIKit

public struct UnboxingView: View {
    @State private var viewModel: UnboxingViewModel
    @State private var showsPhotoSourcePicker = false
    @State private var showsCamera = false
    @State private var showsLibrary = false
    @State private var pickerItem: PhotosPickerItem?
    private let reduceMotionOverride: Bool?
    private let onBack: @MainActor () -> Void

    private let accent = Theme.Color.categoryUnboxing
    private let accentDark = Theme.Color.categoryUnboxingDark
    private let accentBg = Theme.Color.categoryUnboxingBg

    /// Split init (see GigsFeedView): a defaulted `= UnboxingViewModel()`
    /// tripped a Swift 6.1.2 / Xcode 16.4 SILGen crash in the default-argument
    /// generator. Constructing the view-model in the convenience init's body
    /// avoids that path; behaviour is unchanged.
    public init(
        viewModel: UnboxingViewModel,
        reduceMotionOverride: Bool? = nil,
        onBack: @escaping @MainActor () -> Void = {}
    ) {
        _viewModel = State(initialValue: viewModel)
        self.reduceMotionOverride = reduceMotionOverride
        self.onBack = onBack
    }

    public init(
        reduceMotionOverride: Bool? = nil,
        onBack: @escaping @MainActor () -> Void = {}
    ) {
        self.init(
            viewModel: UnboxingViewModel(),
            reduceMotionOverride: reduceMotionOverride,
            onBack: onBack
        )
    }

    public var body: some View {
        ZStack(alignment: .bottom) {
            VStack(spacing: Spacing.s0) {
                UnboxNav(accent: accent, onBack: onBack)
                ScrollView {
                    scrollBody
                        .marksReadingPiece()
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s3)
                        .padding(.bottom, 150)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .background(Theme.Color.appBg)
                .keepsReadingPlace()
            }
            .mailReadingPlace(viewModel.readingPlace)
            actionShelf
        }
        .background(Theme.Color.appBg)
        // The screen paints its own nav + status header; hide the system bar
        // so there's no double chrome (matches GigSearchView).
        .toolbar(.hidden, for: .navigationBar)
        // On an iPad window wide enough the photos sit beside what Pantopus read from them, across the window.
        .wideColumnsScreen()
        .accessibilityIdentifier("unboxing")
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .overlay(alignment: .bottom) { toastOverlay }
        .pantopusAnimation(.componentState, value: viewModel.toast)
        .confirmationDialog(
            "Add a condition photo",
            isPresented: $showsPhotoSourcePicker,
            titleVisibility: .visible
        ) {
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button("Take photo") { showsCamera = true }
                    .accessibilityIdentifier("unboxing_photo_camera")
            }
            Button("Choose from library") { showsLibrary = true }
                .accessibilityIdentifier("unboxing_photo_library")
            Button("Cancel", role: .cancel) {}
        }
        .fullScreenCover(isPresented: $showsCamera) {
            SystemCameraPicker(isPresented: $showsCamera) { image in
                guard let data = image.jpegData(compressionQuality: 0.85) else { return }
                Task { await viewModel.capture(photo: data) }
            }
            .ignoresSafeArea()
        }
        .photosPicker(isPresented: $showsLibrary, selection: $pickerItem, matching: .images)
        .onChange(of: pickerItem) { _, item in
            guard let item else { return }
            Task {
                if let data = try? await item.loadTransferable(type: Data.self), !data.isEmpty {
                    await viewModel.capture(photo: data)
                }
                pickerItem = nil
            }
        }
        .acceptsDroppedPhotos(limit: 1, enabled: takesDrops) { photos in
            guard let photo = photos.first else { return }
            Task { await viewModel.capture(dropped: photo.data) }
        }
    }

    /// A photo can be dropped here while the shutter would take one.
    private var takesDrops: Bool {
        guard case .capture = viewModel.state else { return false }
        return viewModel.mailId != nil && !viewModel.isBusy
    }

    /// The shutter and the filmstrip "+" tile both request a photo. In the
    /// preview / snapshot seam the view-model has no mail id and appends a
    /// fixture shot instead of opening the picker.
    private func requestPhoto() {
        if viewModel.mailId == nil {
            viewModel.capture()
        } else {
            showsPhotoSourcePicker = true
        }
    }

    // MARK: - Body per phase

    @ViewBuilder
    private var scrollBody: some View {
        switch viewModel.state {
        case .loading:
            loadingBody
        case let .capture(content):
            captureBody(content)
        case let .filed(content):
            filedBody(content)
        case let .error(message):
            ErrorState(headline: "Couldn't load this package", message: message) {
                await viewModel.retry()
            }
            .accessibilityIdentifier("unboxing_error")
        case .unavailable:
            EmptyState(
                icon: .package,
                headline: "Nothing to unbox yet",
                subcopy: "Open a delivered package from your mailbox and tap Virtual unboxing to start.",
                cta: EmptyState.CTA(title: "Back to Mailbox") { await MainActor.run { onBack() } }
            )
            .accessibilityIdentifier("unboxing_unavailable")
        }
    }

    private var loadingBody: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HStack(spacing: Spacing.s2) {
                Shimmer(width: 96, height: 20, cornerRadius: Radii.pill)
                Shimmer(width: 78, height: 20, cornerRadius: Radii.pill)
                Spacer()
                Shimmer(width: 64, height: 14)
            }
            MailLoadingColumns {
                Shimmer(height: 220, cornerRadius: Radii.xl)
            } trailing: {
                Shimmer(height: 132, cornerRadius: Radii.xl)
                Shimmer(height: 150, cornerRadius: Radii.xl)
            }
        }
        .accessibilityIdentifier("unboxing_loading")
    }

    @ViewBuilder
    private func captureBody(_ content: UnboxingContent) -> some View {
        if WideLayout.mayBeBigScreen {
            // The photos and what was read from them in one column, where it goes in the other, where the window holds two.
            VStack(alignment: .leading, spacing: Spacing.s4) {
                headerRow(content: content, filed: false)
                WideColumns {
                    captureFilmstrip
                        .placeColumn(.leading, order: 0)
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        captureSuggestion(content)
                    }
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                    if !content.facts.isEmpty {
                        packageFacts(content, saved: false)
                            .padding(.top, Spacing.s4)
                            .placeColumn(.leading, order: 2)
                    }
                    if PackageGigAvailability.isAvailable {
                        assemblyGigCard
                            .padding(.top, Spacing.s4)
                            .placeColumn(.trailing, order: 3)
                    }
                }
            }
        } else {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                headerRow(content: content, filed: false)
                captureFilmstrip
                captureSuggestion(content)
                if !content.facts.isEmpty { packageFacts(content, saved: false) }
                if PackageGigAvailability.isAvailable { assemblyGigCard }
            }
        }
    }

    private var captureFilmstrip: some View {
        CaptureFilmstrip(
            accent: accent,
            shots: viewModel.shots,
            reduceMotionOverride: reduceMotionOverride,
            onCapture: { requestPhoto() },
            onAddShot: { requestPhoto() }
        )
    }

    /// What it is and which drawer it goes into: under the photos on a phone, beside them on an iPad.
    private func captureSuggestion(_ content: UnboxingContent) -> some View {
        Group {
            AIElfStripView(content: content.classifyElf)
                .accessibilityIdentifier("unboxing_elf")
            DrawerSuggestionCard(
                accent: accent,
                accentDark: accentDark,
                accentBg: accentBg,
                suggestion: content.suggestion,
                alternates: content.alternates,
                onSelectAlternate: { _ in },
                onChooseAnother: {}
            )
        }
    }

    /// What the label and the receipt say, under the photos in two columns.
    private func packageFacts(_ content: UnboxingContent, saved: Bool) -> some View {
        OcrFactsList(
            title: "On this package",
            status: saved
                ? OcrFactsStatus(icon: .lock, text: "Saved", tone: .success)
                : OcrFactsStatus(icon: .package, text: "From the carrier", tone: .neutral),
            facts: content.facts
        )
        .accessibilityIdentifier("unboxing_facts")
    }

    /// "Need help assembling?" — RN's package gig card
    /// (`src/app/mailbox/unboxing.tsx:141-158`), posting
    /// `POST /api/mailbox/v2/p2/package/:mailId/gig` with
    /// `gigType: "assembly"`.
    private var assemblyGigCard: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Need help assembling?")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Theme.Color.appTextStrong)
            Text("Post a task and someone with a verified home will help. Package details are pre-filled.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Button(action: { Task { await viewModel.postAssemblyGig() } }, label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.usersRound, size: 16, strokeWidth: 2, color: Theme.Color.appTextInverse)
                    Text("Create Task Request")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 44)
                .background(Theme.Color.businessSolid)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .pointerLift()
            })
            .buttonStyle(.plain)
            .disabled(viewModel.isBusy)
            .accessibilityIdentifier("unboxing_assemblyGig")
        }
        .padding(Spacing.s3 + 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.businessBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityIdentifier("unboxing_assemblyCard")
    }

    @ViewBuilder
    private func filedBody(_ content: UnboxingContent) -> some View {
        if WideLayout.mayBeBigScreen {
            // Where it was filed and what it is in one column, what was set up and what's next in the other, where the
            // window holds two.
            VStack(alignment: .leading, spacing: Spacing.s4) {
                headerRow(content: content, filed: true)
                WideColumns {
                    filedSummary(content)
                        .placeColumn(.leading, order: 0)
                    filedElf(content)
                        .padding(.top, Spacing.s4)
                        .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                    if !content.facts.isEmpty {
                        packageFacts(content, saved: true)
                            .padding(.top, Spacing.s4)
                            .placeColumn(.leading, order: 2)
                    }
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        filedNext
                    }
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 3)
                }
            }
        } else {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                headerRow(content: content, filed: true)
                filedSummary(content)
                filedElf(content)
                if !content.facts.isEmpty { packageFacts(content, saved: true) }
                filedNext
            }
        }
    }

    private func filedSummary(_ content: UnboxingContent) -> some View {
        FiledSummary(
            filedTo: content.filedTo,
            filedSubtitle: content.filedSubtitle,
            shots: viewModel.shots,
            photosSavedLabel: content.photosSavedLabel,
            onUndo: { viewModel.undo() },
            onViewPhotos: {}
        )
    }

    private func filedElf(_ content: UnboxingContent) -> some View {
        AIElfStripView(content: content.filedElf)
            .accessibilityIdentifier("unboxing_elf")
    }

    private var filedNext: some View {
        Group {
            assemblyGigCard
            ScanNextCard(
                accent: accent,
                accentDark: accentDark,
                accentBg: accentBg
            ) { viewModel.scanNext() }
        }
    }

    // MARK: - Header row

    private func headerRow(content: UnboxingContent, filed: Bool) -> some View {
        HStack(spacing: Spacing.s1) {
            if filed {
                StateChip(icon: .checkCircle, label: "Filed", filed: true)
            } else {
                StateChip(icon: .scanLine, label: "New capture", filed: false)
            }
            categoryChip(label: content.category)
            Spacer(minLength: Spacing.s2)
            Text(content.timeLabel)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private func categoryChip(label: String) -> some View {
        HStack(spacing: Spacing.s1) {
            Circle().fill(accent).frame(width: 6, height: 6)
            Text(label)
                .font(.system(size: 11, weight: .bold))
                .tracking(0.4)
                .foregroundStyle(Theme.Color.appTextStrong)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(Capsule())
    }

    // MARK: - Action shelf

    @ViewBuilder
    private var actionShelf: some View {
        switch viewModel.state {
        case .capture:
            shelfChrome {
                UnboxActions(
                    accent: accent,
                    isBusy: viewModel.isBusy,
                    onConfirm: { Task { await viewModel.confirm() } },
                    onRetake: { requestPhoto() },
                    onSaveManual: { Task { await viewModel.saveManual() } }
                )
            }
        case .filed:
            shelfChrome {
                FiledActions { viewModel.openDrawer() }
            }
        case .loading, .error, .unavailable:
            EmptyView()
        }
    }

    private func shelfChrome(@ViewBuilder _ body: () -> some View) -> some View {
        body()
            // Not stretched across an iPad window.
            .mailPadBarWidth()
            // Half folded like a book, the iPhone Duo keeps it on the larger page beside the fold.
            .besideFold()
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s4)
            .frame(maxWidth: .infinity)
            .background(
                Theme.Color.appSurface
                    .overlay(alignment: .top) {
                        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
                    }
                    .ignoresSafeArea(edges: .bottom)
            )
    }

    // MARK: - Toast

    @ViewBuilder
    private var toastOverlay: some View {
        if let toast = viewModel.toast {
            Text(toast)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextInverse)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s2)
                .background(Theme.Color.appText.opacity(0.9))
                .clipShape(Capsule())
                // Dark under white words in dark mode too (appText is near white there).
                .environment(\.colorScheme, .light)
                .padding(.bottom, 160)
                // Half folded like a book, the Duo shows it beside the fold rather than across it.
                .besideFoldKeepingSize()
                .transition(.opacity)
                .task {
                    try? await Task.sleep(nanoseconds: 1_800_000_000)
                    viewModel.toast = nil
                }
                .accessibilityLabel(toast)
        }
    }
}

// MARK: - Top nav

private struct UnboxNav: View {
    let accent: Color
    let onBack: @MainActor () -> Void

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Button {
                onBack()
            } label: {
                HStack(spacing: Spacing.s0) {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.primaryInk)
                    Text("Mailbox")
                        .font(.system(size: 15, weight: .regular))
                        .foregroundStyle(Theme.Color.primaryInk)
                }
                .padding(.horizontal, Spacing.s1)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
                .mailWordHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to Mailbox")
            .accessibilityIdentifier("unboxing_back")

            Spacer()

            HStack(spacing: Spacing.s1) {
                Circle().fill(accent).frame(width: 8, height: 8)
                Text("UNBOXING")
                    .font(.system(size: 12, weight: .bold))
                    .tracking(0.5)
                    .foregroundStyle(Theme.Color.appTextStrong)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("unboxing_eyebrow")

            Spacer()

            // S2-16 — Photo library and More actions did nothing; this keeps
            // their width so the title stays where it was.
            Color.clear
                .frame(width: 70, height: 34)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, Spacing.s2)
        .frame(height: 44)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        .topBarSpansWindow()
    }
}

// MARK: - State chip

private struct StateChip: View {
    let icon: PantopusIcon
    let label: String
    let filed: Bool

    private var foreground: Color {
        filed ? Theme.Color.success : Theme.Color.categoryUnboxingDark
    }

    private var background: Color {
        filed ? Theme.Color.successBg : Theme.Color.categoryUnboxingBg
    }

    private var border: Color {
        filed ? Theme.Color.successLight : Theme.Color.categoryUnboxingBorder
    }

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(icon, size: 11, strokeWidth: 2, color: foreground)
            Text(label)
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(foreground)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(background)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(border, lineWidth: 1))
        .accessibilityIdentifier("unboxing_stateChip")
    }
}

// MARK: - Action bars

private struct UnboxActions: View {
    let accent: Color
    let isBusy: Bool
    let onConfirm: () -> Void
    let onRetake: () -> Void
    let onSaveManual: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s2) {
            PrimaryActionButton(
                icon: .checkCheck,
                label: "Confirm — file to Home",
                background: accent,
                action: onConfirm
            )
            .disabled(isBusy)
            .accessibilityIdentifier("unboxing_confirm")
            HStack(spacing: Spacing.s2) {
                UbChip(icon: .camera, label: "Add photo", action: onRetake)
                    .accessibilityIdentifier("unboxing_addPhoto")
                UbChip(icon: .fileText, label: "Save manual", action: onSaveManual)
                    .accessibilityIdentifier("unboxing_saveManual")
            }
            .disabled(isBusy)
        }
    }
}

private struct FiledActions: View {
    let onOpenDrawer: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s2) {
            PrimaryActionButton(
                icon: .folderLock,
                label: "View in Home drawer",
                background: Theme.Color.primary600,
                action: onOpenDrawer
            )
            .accessibilityIdentifier("unboxing_viewInDrawer")
        }
    }
}

private struct PrimaryActionButton: View {
    let icon: PantopusIcon
    let label: String
    let background: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s2) {
                Icon(icon, size: 17, strokeWidth: 2.4, color: .white)
                Text(label)
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(.white)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 48)
            .background(background)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .shadow(color: background.opacity(0.22), radius: 12, x: 0, y: 6)
            .pointerLift()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

private struct UbChip: View {
    let icon: PantopusIcon
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: Spacing.s1) {
                Icon(icon, size: 17, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                Text(label)
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Spacing.s1)
            .padding(.vertical, 10)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

#if DEBUG
#Preview("Capture") {
    NavigationStack {
        UnboxingView(viewModel: UnboxingViewModel(phase: .capture), reduceMotionOverride: true)
    }
}

#Preview("Filed") {
    NavigationStack {
        UnboxingView(viewModel: UnboxingViewModel(phase: .filed), reduceMotionOverride: true)
    }
}
#endif
