//
//  PulseComposeView.swift
//  Pantopus
//
//  Pulse compose form: a `FormShell` whose body is `PulseComposeContent`
//  and which routes submit through `PulseComposeViewModel`.
//

import SwiftUI

/// Entry point for the Pulse compose flow. The `intent` argument
/// pre-selects which sub-form renders below the intent picker. Pass a
/// non-nil `postId` to open the form in edit mode — the VM fetches the
/// saved post, prefills every field, locks the intent picker, and the
/// submit pipeline switches to `PATCH /api/posts/:id`.
public struct PulseComposeView: View {
    @State private var viewModel: PulseComposeViewModel
    @State private var isLoadingMedia = false
    /// The post stands beside the fields, as Pulse will show it.
    @State private var showsPost = false
    /// The Photos and Files pickers, presented with UIKit (`PulseSystemPickers` says why).
    @State private var systemPickers = PulseSystemPickers()
    @State private var showsPlacePicker = false
    @State private var showsCamera = false
    /// Photos added from the AI assist card: a suggestion follows them.
    @State private var suggestsAfterPicking = false
    /// The "Before you ask" post open over the composer.
    @State private var openedEarlierPost: OpenedEarlierPost?
    @Environment(\.dismiss) private var dismiss

    private let onPosted: @MainActor (String?) -> Void
    private let onCancel: @MainActor () -> Void
    private let managesDismiss: Bool
    /// "Change" beside "Posting to …": back to the flow's first step ("Repost with your words" only).
    private let onChangeTarget: (@MainActor () -> Void)?

    /// - Parameter businessAuthorId: C2 — when non-nil the submit posts to
    ///   `POST /api/businesses/:businessId/posts` so the row is authored by
    ///   the business. Used by the Business owner dashboard's compose FAB.
    public init(
        intent: PulseComposeIntent = .ask,
        identity: PulseComposeIdentity = .personal,
        postingTarget: PulsePostingTarget? = nil,
        composePurpose: PulseComposePurpose? = nil,
        postId: String? = nil,
        businessAuthorId: String? = nil,
        managesDismiss: Bool = true,
        taskShare: PulseTaskShare? = nil,
        prefillTitle: String? = nil,
        prefillBody: String? = nil,
        prefillDraft: PulseComposeDraft? = nil,
        onCancel: @escaping @MainActor () -> Void = {},
        onPosted: @escaping @MainActor (String?) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: PulseComposeViewModel(
            intent: intent,
            identity: identity,
            postingTarget: postingTarget,
            composePurpose: composePurpose,
            postId: postId,
            businessAuthorId: businessAuthorId,
            taskShare: taskShare,
            prefillTitle: prefillTitle,
            prefillBody: prefillBody,
            prefillDraft: prefillDraft
        ))
        self.managesDismiss = managesDismiss
        self.onCancel = onCancel
        self.onPosted = onPosted
        onChangeTarget = nil
    }

    /// Test seam — accept a pre-built view-model so tests can drive
    /// state without touching the network.
    init(
        viewModel: PulseComposeViewModel,
        managesDismiss: Bool = true,
        onCancel: @escaping @MainActor () -> Void = {},
        onPosted: @escaping @MainActor (String?) -> Void = { _ in },
        onChangeTarget: (@MainActor () -> Void)? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
        self.managesDismiss = managesDismiss
        self.onCancel = onCancel
        self.onPosted = onPosted
        self.onChangeTarget = onChangeTarget
    }

    public var body: some View {
        FormShell(
            title: viewModel.displayTitle,
            rightActionLabel: viewModel.ctaLabel,
            isValid: isReadyToPost,
            isDirty: viewModel.isDirty,
            isSaving: viewModel.isSubmitting,
            onClose: closeCompose,
            onCommit: {
                Task { await viewModel.submit() }
            },
            // "Where is this?" stands at the top, whatever was scrolled to in a long post.
            scrollsToTopOnChange: viewModel.timesAskedWhere == 0 ? nil : viewModel.timesAskedWhere,
            content: {
                shellContent
            },
            // With "Post as" the button names the one the post will carry ("Post as Night Gardener"), with the
            // place's warning above it.
            // The short Post goes out under the person's own name: the made-up one is in the whole form.
            stickyBottom: viewModel.offersPostAs && !viewModel.isShort ? { AnyView(postAsBottomBar) } : nil
        )
        // The post as Pulse will show it, beside the fields where the window holds both.
        .showingPost(of: viewModel, isShown: $showsPost)
        .modifier(PulseComposePhotoDrop(viewModel: viewModel, isPicking: isLoadingMedia))
        .modifier(PulseComposePenNameSurfaces(viewModel: viewModel))
        .modifier(ReinventedPostLayersSurfaces(viewModel: viewModel))
        .formShakeOnChange(of: viewModel.shakeTrigger)
        .onChange(of: viewModel.unsentPost) { _, unsent in PulseUnsentPostStore.save(unsent) }
        .accessibilityIdentifier("composePulseShell")
        .background(PulseSystemPickersAnchor(pickers: systemPickers))
        // The kindness and safety check before posting (AI phase 2 contract §6.6): advice only.
        .alert(
            "Before you post",
            isPresented: Binding(
                get: { viewModel.postCheckFindings != nil },
                set: { if !$0 { viewModel.editAfterPostCheck() } }
            ),
            actions: {
                Button("Edit", role: .cancel) { viewModel.editAfterPostCheck() }
                    .accessibilityIdentifier("composePulsePostCheckEdit")
                Button("Post anyway") { Task { await viewModel.postAnyway() } }
                    .accessibilityIdentifier("composePulsePostCheckPostAnyway")
            },
            message: {
                Text((viewModel.postCheckFindings ?? []).map(\.message).joined(separator: "\n\n"))
            }
        )
        // "Before you ask": an earlier post opens over the composer, so the draft stays.
        .sheet(item: $openedEarlierPost) { opened in
            NavigationStack {
                PulsePostDetailView(postId: opened.id, currentUserId: signedInUserId) { openedEarlierPost = nil }
            }
            .environment(\.insightsStack, nil)
            // A long page in a sheet: Apple's page-sized sheet on an iPad, so more of it shows; phones as before.
            .presentationSizingPageOnIPad()
        }
        .fullScreenCover(isPresented: $showsCamera, onDismiss: { suggestsAfterPicking = false }, content: {
            SystemCameraPicker(isPresented: $showsCamera) { image in
                // Re-encoding drops the capture's metadata; a JPEG over the post upload's 10 MB is scaled down.
                let jpeg = image.jpegData(compressionQuality: 0.85).flatMap { $0.count <= 10 * 1024 * 1024 ? $0 : nil }
                    ?? ListingPhotoProcessor.uploadData(from: image)
                guard let jpeg else {
                    viewModel.toast = ToastMessage(text: "Couldn't use that photo. Try again.", kind: .error)
                    return
                }
                let photoId = viewModel.appendCameraPhoto(data: jpeg, filename: "camera-\(UUID().uuidString).jpg")
                Task { await viewModel.stampCameraPhoto(photoId) }
                suggestAfterPicking(1)
            }
            .ignoresSafeArea()
        })
        .sheet(isPresented: $showsPlacePicker) {
            PlacePickerSheet(
                currentTag: viewModel.selectedPlaceTag,
                mediaLocation: viewModel.mediaCaptureLocation,
                onSelect: { tag in
                    viewModel.selectPlaceTag(tag)
                    showsPlacePicker = false
                },
                onRemove: {
                    viewModel.clearPlaceTag()
                    showsPlacePicker = false
                },
                onDismiss: { showsPlacePicker = false }
            )
            // Page-wide on an iPad, for the map beside the list; a steady height, not one that follows the results.
            .cardIdealHeight(620)
            .presentationSizingPageFittedOnIPad([.medium, .large], dragIndicator: .visible)
        }
        .overlay(alignment: .bottom) {
            if let toast = viewModel.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s10)
                    .dismissToast(after: toast, minimum: 2) {
                        viewModel.toast = nil
                    }
                    .transition(.opacity)
                    .accessibilityIdentifier("composePulseToast")
            }
        }
        .pantopusAnimation(.componentState, value: viewModel.toast)
        .task {
            if viewModel.isEditing, case .loading = viewModel.prefillState {
                await viewModel.loadForEdit()
            }
        }
        .onChange(of: viewModel.timesAskedWhere) { _, _ in
            AccessibilityNotification.Announcement(PulseShortPostWhere.question).post()
        }
        // The new Pulse's Post opens on the words: its place is found meanwhile.
        .task { await viewModel.findPlace() }
        // The Place check runs on open and again when the tagged place, the attachments' capture points or the
        // audience change; a newer key cancels the older check.
        .task(id: viewModel.placeEligibilityKey) {
            if !viewModel.isEditing {
                await viewModel.checkPlaceEligibility()
            }
        }
        .onAppear {
            viewModel.screens.screenDidAppear()
            Analytics.track(.screenPulseComposeViewed(intent: viewModel.activeIntent.rawValue))
        }
        .onDisappear { viewModel.screens.screenDidDisappear() }
        .onChange(of: viewModel.shouldDismiss) { _, newValue in
            guard newValue else { return }
            let postId: String? = {
                if case let .success(id) = viewModel.state { return id }
                return nil
            }()
            viewModel.acknowledgeDismiss()
            // The guidance pointer "Post to Pulse" is for someone who hasn't posted; "Your post is up" follows on Pulse.
            if postId != nil, !viewModel.isEditing {
                GuidanceCenter.shared.note(.posted)
                GuidanceCenter.shared.pend(.doneFirstPost)
            }
            Task {
                // Hold the success toast briefly so the user sees it.
                if viewModel.toast != nil { try? await Task.sleep(nanoseconds: 700_000_000) }
                onPosted(postId)
                // A host that owns dismissal closes the composer in onPosted; calling
                // onCancel as well would pop the screen beneath it too.
                if managesDismiss { dismiss() }
            }
        }
        .environment(\.postPresentationHost, nil) // An earlier post opens its photos and links itself: a host under here can't.
    }

    private var signedInUserId: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }

    /// "Photos and videos" (and the assist card's photos): what loads joins the attachments.
    private func openPhotos() {
        isLoadingMedia = true
        systemPickers.openPhotos(limit: pulseComposeMaxPhotos - viewModel.photos.count) { media, error in
            media.forEach { viewModel.append(photo: $0) }
            if let error { viewModel.toast = ToastMessage(text: error, kind: .error) }
            isLoadingMedia = false
            suggestAfterPicking(media.count)
        }
    }

    /// "PDF document": each chosen PDF joins the attachments.
    private func openDocuments() {
        isLoadingMedia = true
        systemPickers.openDocuments(onPicked: appendDocuments) { isLoadingMedia = false }
    }

    private func appendDocuments(_ urls: [URL]) {
        defer { isLoadingMedia = false }
        do {
            for url in urls.prefix(pulseComposeMaxPhotos - viewModel.photos.count) {
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                guard size > 0, size <= 25 * 1024 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
                try viewModel.append(photo: PulseComposePhoto(
                    data: Data(contentsOf: url),
                    mimeType: "application/pdf",
                    filename: "document.pdf"
                ))
            }
        } catch {
            viewModel.toast = ToastMessage(text: "Couldn't load that PDF. Choose a PDF under 25 MB.", kind: .error)
        }
    }

    /// After photos from the assist card arrive, the suggestion follows on its own.
    private func suggestAfterPicking(_ added: Int) {
        guard suggestsAfterPicking else { return }
        suggestsAfterPicking = false
        guard added > 0 else { return }
        Task { await viewModel.suggestPost() }
    }

    @ViewBuilder
    private var shellContent: some View {
        switch viewModel.prefillState {
        case .loading:
            PulseComposePrefillSkeleton()
        case let .error(message):
            PulseComposePrefillError(message: message) {
                Task { await viewModel.loadForEdit() }
            }
        case .ready:
            PulseComposeContent(
                state: fields,
                actions: actions.withPostLayers(of: viewModel).withShortPost(of: viewModel),
                returnsToField: viewModel.returnsToField
            )
            // Words the AI suggested are checked before they go out under the person's name.
            .alert(
                "Post this?",
                isPresented: Binding(
                    get: { viewModel.aiPostConfirmation != nil },
                    set: { if !$0 { viewModel.keepEditingAIPost() } }
                ),
                actions: {
                    Button("Keep editing", role: .cancel) { viewModel.keepEditingAIPost() }
                        .accessibilityIdentifier("composePulseAIConfirmKeepEditing")
                    Button("Post") { Task { await viewModel.confirmAIPost() } }
                        .accessibilityIdentifier("composePulseAIConfirmPost")
                },
                message: {
                    Text(viewModel.aiPostConfirmation ?? "")
                }
            )
        }
    }

    private var actions: PulseComposeContentActions {
        PulseComposeContentActions(
            onSelectIntent: { viewModel.selectIntent($0) },
            onSelectIdentity: { viewModel.identity = $0 },
            onSelectVisibility: { viewModel.visibility = $0 },
            onSelectLostFoundKind: { viewModel.lostFoundKind = $0 },
            onSelectContactPref: { viewModel.lostFoundContactPref = $0 },
            onSelectAnnounceAudience: { viewModel.announceAudience = $0 },
            onSelectSafetyAlertKind: { viewModel.safetyAlertKind = $0 },
            onSelectAskCategory: { viewModel.askCategory = $0 },
            onSelectRecommendRating: { viewModel.recommendRating = $0 },
            onSelectDealExpires: { viewModel.dealExpiresAt = $0 },
            onUpdateField: { viewModel.update($0, to: $1) },
            fieldValue: { viewModel.fields[$0]?.value ?? "" },
            onPickPhotos: openPhotos,
            onPickDocuments: openDocuments,
            onRemovePhoto: { viewModel.remove(photo: $0) },
            onBodyEditingEnded: { Task { await viewModel.bodyEditingEnded() } },
            onKeyboardFieldChange: { viewModel.keyboardField = $0 },
            onDismissPrecheckNudge: { viewModel.precheckNudge = nil },
            onAddLocation: { showsPlacePicker = true },
            onClearLocation: { viewModel.clearPlaceTag() },
            onShareWithConnections: { viewModel.shareWithConnectionsInstead() },
            onOpenEarlierPost: { openedEarlierPost = OpenedEarlierPost(id: $0) },
            onSuggest: { Task { await viewModel.suggestPost() } },
            onUndoSuggestion: { viewModel.undoSuggestion() },
            onAssistTakePhoto: {
                suggestsAfterPicking = true
                showsCamera = true
            },
            onAssistChoosePhotos: {
                suggestsAfterPicking = true
                openPhotos()
            },
            onTakePhoto: { showsCamera = true },
            onSelectVoice: { viewModel.selectVoice($0) },
            onChangeTarget: changeTargetAction
        )
    }
}

extension PulseComposeView {
    /// The form's fields. A quoted post is in the card beside them while that shows, and stands there once.
    private var fields: PulseComposeContentState {
        var fields = viewModel.contentState
        fields.isQuoteInPreview = showsPost
        return fields
    }

    /// Every field is in order and nothing that belongs to the post is still on its way.
    private var isReadyToPost: Bool {
        viewModel.isValid && !isLoadingMedia && !viewModel.isAddingDropped && !viewModel.isSuggesting
    }

    /// "Change" beside "Posting to …", when the flow offers it.
    private var changeTargetAction: (() -> Void)? {
        guard let onChangeTarget else { return nil }
        return { onChangeTarget() }
    }

    /// X: what the Stamp, Play and Illuminate bar placed ("Pulse, reinvented") goes with the draft.
    private func closeCompose() {
        viewModel.postLayers?.drop()
        if managesDismiss {
            dismiss()
        } else {
            onCancel()
        }
    }

    /// The place's note (a refusal, or the few-homes warning) over "Post as …".
    private var postAsBottomBar: some View {
        VStack(spacing: Spacing.s0) {
            if let note = viewModel.penNamePlaceNote {
                HStack(alignment: .top, spacing: Spacing.s2) {
                    Icon(.alertCircle, size: 16, strokeWidth: 2, color: note.refused ? Theme.Color.error : Theme.Color.warning)
                    Text(note.text)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: Spacing.s0)
                }
                .padding(Spacing.s3)
                .background(note.refused ? Theme.Color.errorBg : Theme.Color.warningBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                // As wide as the button under it on an iPad, and on its side of a half-folded Duo.
                .padBottomActionWidth()
                .besideFold()
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("composePulsePenNameWarning")
            }
            FormBottomCTA(
                label: viewModel.postAsButtonLabel,
                icon: nil,
                isEnabled: canPostAs,
                isSaving: viewModel.isSubmitting
            ) { post() }
        }
        .background(Theme.Color.appSurface)
        // The form brings this key to its own button; a bar made here brings it itself.
        .sendsOnCommandReturn("Post", enabled: isReadyToPost, isSending: viewModel.isSubmitting) { post() }
    }

    private var canPostAs: Bool {
        isReadyToPost && !viewModel.isSubmitting
    }

    private func post() {
        Keyboard.close()
        Task { await viewModel.submit() }
    }
}

/// An earlier post opened from "Before you ask".
private struct OpenedEarlierPost: Identifiable {
    let id: String
}

/// Shimmer skeleton shown while the edit-mode prefill is in flight.
/// Mirrors the loaded geometry so layout doesn't jump on resolve.
private struct PulseComposePrefillSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            Shimmer(width: 220, height: 16, cornerRadius: Radii.sm)
            HStack(spacing: Spacing.s2) {
                Shimmer(width: 64, height: 32, cornerRadius: Radii.pill)
                Shimmer(width: 80, height: 32, cornerRadius: Radii.pill)
                Shimmer(width: 72, height: 32, cornerRadius: Radii.pill)
            }
            Shimmer(width: 160, height: 16, cornerRadius: Radii.sm)
            Shimmer(height: 44, cornerRadius: Radii.md)
            Shimmer(width: 100, height: 16, cornerRadius: Radii.sm)
            Shimmer(height: 96, cornerRadius: Radii.md)
        }
        .padding(.horizontal, Spacing.s4)
        .accessibilityIdentifier("composePulsePrefillSkeleton")
    }
}

/// Error state shown when the edit-mode prefill fetch fails. Pairs a
/// short message with a retry CTA wired back to `loadForEdit`.
private struct PulseComposePrefillError: View {
    let message: String
    let onRetry: @MainActor () -> Void

    var body: some View {
        EmptyState(
            icon: .alertCircle,
            headline: "Couldn't load this post",
            subcopy: message,
            cta: EmptyState.CTA(title: "Try again") {
                await MainActor.run { onRetry() }
            }
        )
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Spacing.s4)
        .accessibilityIdentifier("composePulsePrefillError")
    }
}

#Preview {
    PulseComposeView(intent: .ask)
}
