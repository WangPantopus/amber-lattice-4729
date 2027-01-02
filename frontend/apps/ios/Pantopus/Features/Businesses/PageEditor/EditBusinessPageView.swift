//
//  EditBusinessPageView.swift
//  Pantopus
//
//  P4.2 — A13.10 Edit Business Page. Top-level editor view. Mirrors the
//  design's two frames (published / setup) — the strip under the top
//  bar swaps between `IdentityStrip` and `CompletionStrip`, and the
//  sticky save footer swaps between the dirty Discard/Save pair and the
//  Save draft / Publish · N to go pair. Body is a single scrolling
//  stack of overline-headed sections; field rendering uses the
//  identity-violet `BizLabel` primitive for label + required asterisk
//  + dirty dot + optional hint.
//
//  Routing: pushed from `BusinessProfileView`'s owner-only "Edit" trailing
//  action and from the `pantopus://businesses/:id/page-editor` deep
//  link. The host supplies the back closure.
//

// swiftlint:disable file_length

import SwiftUI

/// Top-level edit screen for a business profile.
@MainActor
public struct EditBusinessPageView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var viewModel: EditBusinessPageViewModel
    @State private var pendingExit: EditorExit?
    @State private var isVisible = false
    @State private var needsForegroundRead = false
    /// The page as it will be stands beside the fields.
    @State private var isPageBeside = false
    @State private var ownerLetter: OwnerLetterModel
    @State private var assistantPause: AssistantPauseModel
    private let businessId: String

    private enum EditorExit {
        case back
        case preview
    }

    private let onBack: @MainActor () -> Void
    private let onPreview: @MainActor () -> Void
    private let onClosed: @MainActor () -> Void

    /// - Parameter onClosed: after the owner closed the business; defaults to `onBack`.
    public init(
        businessId: String,
        preview: EditBusinessPageContent? = nil,
        onBack: @escaping @MainActor () -> Void,
        onPreview: @escaping @MainActor () -> Void = {},
        onClosed: (@MainActor () -> Void)? = nil
    ) {
        self.businessId = businessId
        _viewModel = State(initialValue: EditBusinessPageViewModel(
            businessId: businessId,
            preview: preview
        ))
        _ownerLetter = State(initialValue: OwnerLetterModel(businessId: businessId))
        _assistantPause = State(initialValue: AssistantPauseModel(businessId: businessId))
        self.onBack = onBack
        self.onPreview = onPreview
        self.onClosed = onClosed ?? onBack
    }

    public var body: some View {
        ZStack(alignment: .bottom) {
            content
                .environment(\.ownerLetter, ownerLetter)
                .task { await ownerLetter.load() }
                .environment(\.assistantPause, assistantPause)
                .task { await assistantPause.load() }
            if let toast = viewModel.toastMessage, viewModel.accessError == nil {
                ToastView(message: ToastMessage(text: toast, kind: .neutral))
                    .allowsHitTesting(false)
                    .padding(.bottom, Spacing.s16)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .dismissToast(after: toast, minimum: 2) {
                        viewModel.toastMessage = nil
                    }
            }
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("editBusinessPage")
        // Back asks before unsaved edits are dropped; the edge swipe would leave without asking.
        .swipeBackDisabled(viewModel.hasUnsavedChanges || viewModel.hasInFlightOperation)
        .onAppear {
            isVisible = true
            Task { await viewModel.load() }
        }
        .onDisappear {
            isVisible = false
            viewModel.suspend()
        }
        .onChange(of: scenePhase) { _, phase in
            guard isVisible else { return }
            if phase == .background {
                needsForegroundRead = true
                viewModel.suspend()
            } else if phase == .active, needsForegroundRead {
                needsForegroundRead = false
                Task { await viewModel.load() }
            }
        }
        .sheet(
            isPresented: $viewModel.showsCatalog,
            onDismiss: { Task { await viewModel.refreshServices() } },
            content: {
                // The address, hours, phone and website are on this page, under the sheet.
                BusinessCatalogView(
                    businessId: businessId,
                    onBack: { viewModel.showsCatalog = false },
                    onOpenLocations: { viewModel.showsCatalog = false },
                    onEditPage: { viewModel.showsCatalog = false }
                )
                // A whole section in a sheet: page-sized on an iPad; phones keep their sheet.
                .presentationSizingPageOnIPad()
            }
        )
        .alert(
            "Discard unsaved edits?",
            isPresented: Binding(
                get: { viewModel.showsDiscardConfirm },
                set: { viewModel.showsDiscardConfirm = $0 }
            )
        ) {
            Button("Discard edits", role: .destructive) {
                let destination = pendingExit
                pendingExit = nil
                Task {
                    await viewModel.discardConfirmed()
                    if let destination { finishExit(destination) }
                }
            }
            Button("Keep editing", role: .cancel) { pendingExit = nil }
        }
        .alert(
            "Image wasn't updated",
            isPresented: Binding(
                get: { viewModel.mediaUploadError != nil },
                set: { if !$0 { viewModel.mediaUploadError = nil } }
            )
        ) {
            Button("OK", role: .cancel) { viewModel.mediaUploadError = nil }
        } message: {
            Text(viewModel.mediaUploadError ?? "")
        }
        .sheet(
            isPresented: Binding(
                get: { viewModel.showsCloseConfirm },
                set: { if !$0 { viewModel.closeCancelled() } }
            )
        ) {
            CloseBusinessSheet(
                businessName: closingBusinessName,
                isClosing: viewModel.isClosing,
                failure: viewModel.closeFailure,
                onCancel: { viewModel.closeCancelled() },
                onConfirm: { await viewModel.closeBusiness() }
            )
            .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
            .interactiveDismissDisabled(viewModel.isClosing)
        }
        .onChange(of: viewModel.didClose) { _, closed in
            if closed { onClosed() }
        }
        .onReceive(NotificationCenter.default.publisher(for: .businessOrderingChanged).receive(on: DispatchQueue.main)) { notice in
            guard WideLayout.mayBeBigScreen, notice.object as? String == businessId else { return }
            Task { await viewModel.refreshTakingOrders() }
        }
        // The web's own Unpublish dialog, word for word (`SettingsTab.tsx`); Android says the same.
        .alert("Unpublish this page?", isPresented: $viewModel.showsUnpublishConfirm) {
            Button("Unpublish", role: .destructive) { Task { await viewModel.unpublish() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(EditBusinessPageLoadedView.unpublishBody)
        }
    }

    private func requestExit(_ destination: EditorExit) {
        guard !viewModel.hasInFlightOperation else {
            viewModel.toastMessage = "Wait for the current update to finish, then try again."
            return
        }
        if viewModel.hasUnsavedChanges {
            pendingExit = destination
            viewModel.discardRequested()
        } else {
            finishExit(destination)
        }
    }

    private func finishExit(_ destination: EditorExit) {
        switch destination {
        case .back: onBack()
        case .preview: onPreview()
        }
    }

    /// Owner only; nil hides the Close business section.
    private var closeBusinessAction: (@MainActor () -> Void)? {
        guard viewModel.canClose else { return nil }
        return { viewModel.closeRequested() }
    }

    /// A published page only; nil hides the section.
    private var unpublishAction: (@MainActor () -> Void)? {
        guard viewModel.canUnpublish else { return nil }
        return { viewModel.unpublishRequested() }
    }

    private var manageServicesAction: (@MainActor () -> Void)? {
        guard viewModel.canEditProfile, viewModel.canManageCatalog else { return nil }
        return { Task { await viewModel.openCatalog() } }
    }

    private var pickMediaAction: (@MainActor (BusinessMediaKind, Data, String) -> Void)? {
        guard viewModel.canEditProfile else { return nil }
        return { kind, data, mimeType in
            Task { await viewModel.uploadMedia(kind, data: data, mimeType: mimeType) }
        }
    }

    private var closingBusinessName: String {
        guard case let .loaded(payload) = viewModel.state else { return "this business" }
        let name = payload.name.original.trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? "this business" : name
    }

    @ViewBuilder private var content: some View {
        switch viewModel.state {
        case .loading:
            VStack(spacing: Spacing.s0) {
                EditBusinessTopBar(
                    title: "Edit business page",
                    isPageBeside: isPageBeside,
                    rightEnabled: false,
                    onBack: onBack
                ) {}
                // Nothing is typed or scrolled yet for a fold to lose, so the shape follows the screen.
                if WideLayout.isBigScreen {
                    EditBusinessPageLoading(isBeside: $isPageBeside)
                } else {
                    loadingShape
                }
            }
            .accessibilityIdentifier("editBusinessPage.loading")
        case let .loaded(payload):
            EditBusinessPageLoadedView(
                content: payload,
                onBack: { requestExit(.back) },
                onPreview: { requestExit(.preview) },
                onDiscard: {
                    pendingExit = nil
                    viewModel.discardRequested()
                },
                onSave: { Task { await viewModel.save() } },
                onSaveDraft: { Task { await viewModel.saveDraft() } },
                onPublish: { Task { await viewModel.publish() } },
                onFieldChange: { key, value in viewModel.update(key, to: value) },
                onBeginDescription: { viewModel.beginDescriptionEditing() },
                onPickMedia: pickMediaAction,
                uploadingMedia: viewModel.uploadingMedia,
                onManageServices: manageServicesAction,
                onChangeHours: editableHours ? { viewModel.updateHours(dayId: $0, to: $1) } : nil,
                onApplyWeekdays: editableHours ? { viewModel.applyWeekdayHours() } : nil,
                isLoadingHours: viewModel.isLoadingHours,
                hoursLoaded: viewModel.hasLoadedHours,
                hoursError: viewModel.hoursError,
                onRetryHours: viewModel.canRetryHours ? { Task { await viewModel.refreshHours() } } : nil,
                isLoadingServices: viewModel.isLoadingServices,
                servicesLoaded: viewModel.hasLoadedServices,
                servicesError: viewModel.servicesError,
                onRetryServices: { Task { await viewModel.refreshServices() } },
                canEditProfile: viewModel.canEditProfile,
                canEditLocation: viewModel.canEditLocation,
                accessMessage: viewModel.isCheckingAccess ? "Checking edit access…" : viewModel.accessError,
                canRetryAccess: !viewModel.isCheckingAccess,
                onRetryAccess: { Task { await viewModel.refreshAccess() } },
                onUnpublish: unpublishAction,
                onCloseBusiness: closeBusinessAction
            )
            .livePreview(over: viewModel.rest, isBeside: $isPageBeside)
            .disabled(viewModel.hasInFlightOperation)
        case .empty:
            VStack(spacing: Spacing.s0) {
                EditBusinessTopBar(
                    title: "Edit business page",
                    rightEnabled: false,
                    onBack: onBack
                ) {}
                EmptyState(
                    icon: .building2,
                    headline: "Business not found",
                    subcopy: "This business page isn't available to edit.",
                    cta: EmptyState.CTA(title: "Try again") {
                        await viewModel.refresh()
                    }
                )
                .frame(maxHeight: .infinity)
            }
            .accessibilityIdentifier("editBusinessPage.empty")
        case let .error(message):
            VStack(spacing: Spacing.s0) {
                EditBusinessTopBar(
                    title: "Edit business page",
                    rightEnabled: false,
                    onBack: onBack
                ) {}
                EmptyState(
                    icon: .alertCircle,
                    headline: "Couldn't load editor",
                    subcopy: message,
                    cta: EmptyState.CTA(title: "Try again") {
                        await viewModel.refresh()
                    }
                )
                .frame(maxHeight: .infinity)
            }
            .accessibilityIdentifier("editBusinessPage.error")
        }
    }

    /// Hand-rolled shimmer mirroring the loaded geometry — strip, banner, two
    /// section placeholders. Never a screen-level `ProgressView` per the iOS
    /// state-rule.
    private var loadingShape: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Shimmer(height: 32, cornerRadius: 0)
                Shimmer(height: 140, cornerRadius: Radii.lg)
                    .padding(.horizontal, Spacing.s4)
                Shimmer(height: 24, cornerRadius: Radii.sm)
                    .frame(width: 180)
                    .padding(.horizontal, Spacing.s4)
                Shimmer(height: 88, cornerRadius: Radii.md)
                    .padding(.horizontal, Spacing.s4)
                Shimmer(height: 24, cornerRadius: Radii.sm)
                    .frame(width: 120)
                    .padding(.horizontal, Spacing.s4)
                Shimmer(height: 240, cornerRadius: Radii.lg)
                    .padding(.horizontal, Spacing.s4)
            }
            .padding(.top, Spacing.s4)
        }
    }
}

extension EditBusinessPageView {
    private var editableHours: Bool {
        viewModel.canEditProfile && viewModel.canEditHours && viewModel.hasLoadedHours && !viewModel.isLoadingHours
            && viewModel.hoursError == nil
    }
}

// MARK: - Loaded layout

/// Pulled out so snapshot tests can render a fixed payload without
/// going through the view-model's load path.
@MainActor
public struct EditBusinessPageLoadedView: View {
    public let content: EditBusinessPageContent
    public let onBack: @MainActor () -> Void
    public let onPreview: @MainActor () -> Void
    public let onDiscard: @MainActor () -> Void
    public let onSave: @MainActor () -> Void
    public let onSaveDraft: @MainActor () -> Void
    public let onPublish: @MainActor () -> Void
    public let onFieldChange: @MainActor (EditBusinessPageFieldKey, String) -> Void
    public let onBeginDescription: @MainActor () -> Void
    public let onPickMedia: (@MainActor (BusinessMediaKind, Data, String) -> Void)?
    public let uploadingMedia: BusinessMediaKind?
    public let onManageServices: (@MainActor () -> Void)?
    public let onChangeHours: ((String, EditBusinessPageHoursRow.State) -> Void)?
    public let onApplyWeekdays: (() -> Void)?
    public let isLoadingHours: Bool
    public let hoursLoaded: Bool
    public let hoursError: String?
    public let onRetryHours: (() -> Void)?
    public let isLoadingServices: Bool
    public let servicesLoaded: Bool
    public let servicesError: String?
    public let onRetryServices: () -> Void
    public let canEditProfile: Bool
    public let canEditLocation: Bool
    public let accessMessage: String?
    public let canRetryAccess: Bool
    public let onRetryAccess: @MainActor () -> Void
    /// A published page only; nil hides the Unpublish section.
    public let onUnpublish: (@MainActor () -> Void)?
    /// Owner only; nil hides the Close business section.
    public let onCloseBusiness: (@MainActor () -> Void)?
    /// What the page beside the fields shows that isn't edited here; nil shows the fields alone (`livePreview`).
    private var rest: EditBusinessPageRest?
    /// The page stands beside the fields.
    @Binding private var isPageBeside: Bool
    @Environment(\.ownerLetter) private var ownerLetter
    @Environment(\.assistantPause) private var assistantPause

    public init(
        content: EditBusinessPageContent,
        onBack: @escaping @MainActor () -> Void,
        onPreview: @escaping @MainActor () -> Void = {},
        onDiscard: @escaping @MainActor () -> Void = {},
        onSave: @escaping @MainActor () -> Void = {},
        onSaveDraft: @escaping @MainActor () -> Void = {},
        onPublish: @escaping @MainActor () -> Void = {},
        onFieldChange: @escaping @MainActor (EditBusinessPageFieldKey, String) -> Void = { _, _ in },
        onBeginDescription: @escaping @MainActor () -> Void = {},
        onPickMedia: (@MainActor (BusinessMediaKind, Data, String) -> Void)? = nil,
        uploadingMedia: BusinessMediaKind? = nil,
        onManageServices: (@MainActor () -> Void)? = nil,
        onChangeHours: ((String, EditBusinessPageHoursRow.State) -> Void)? = nil,
        onApplyWeekdays: (() -> Void)? = nil,
        isLoadingHours: Bool = false,
        hoursLoaded: Bool = true,
        hoursError: String? = nil,
        onRetryHours: (() -> Void)? = nil,
        isLoadingServices: Bool = false,
        servicesLoaded: Bool = true,
        servicesError: String? = nil,
        onRetryServices: @escaping () -> Void = {},
        canEditProfile: Bool = true,
        canEditLocation: Bool = true,
        accessMessage: String? = nil,
        canRetryAccess: Bool = true,
        onRetryAccess: @escaping @MainActor () -> Void = {},
        onUnpublish: (@MainActor () -> Void)? = nil,
        onCloseBusiness: (@MainActor () -> Void)? = nil
    ) {
        self.content = content
        _isPageBeside = .constant(false)
        self.onBack = onBack
        self.onPreview = onPreview
        self.onDiscard = onDiscard
        self.onSave = onSave
        self.onSaveDraft = onSaveDraft
        self.onPublish = onPublish
        self.onFieldChange = onFieldChange
        self.onBeginDescription = onBeginDescription
        self.onPickMedia = onPickMedia
        self.uploadingMedia = uploadingMedia
        self.onManageServices = onManageServices
        self.onChangeHours = onChangeHours
        self.onApplyWeekdays = onApplyWeekdays
        self.isLoadingHours = isLoadingHours
        self.hoursLoaded = hoursLoaded
        self.hoursError = hoursError
        self.onRetryHours = onRetryHours
        self.isLoadingServices = isLoadingServices
        self.servicesLoaded = servicesLoaded
        self.servicesError = servicesError
        self.onRetryServices = onRetryServices
        self.canEditProfile = canEditProfile
        self.canEditLocation = canEditLocation
        self.accessMessage = accessMessage
        self.canRetryAccess = canRetryAccess
        self.onRetryAccess = onRetryAccess
        self.onUnpublish = onUnpublish
        self.onCloseBusiness = onCloseBusiness
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            EditBusinessTopBar(
                title: "Edit business page",
                isPageBeside: isPageBeside,
                rightEnabled: !isSetupMode,
                onBack: onBack,
                onRight: onPreview
            )
            stripUnderTopBar
            // Picked by device, which a fold doesn't change: what is typed stays, and the form its place.
            if let rest, WideLayout.mayBeBigScreen {
                EditBusinessPageBeside(isBeside: $isPageBeside) {
                    AnyView(pageBeside(over: rest))
                } fields: {
                    VStack(spacing: Spacing.s0) {
                        form
                        footer
                    }
                }
            } else {
                form
                footer
            }
        }
    }

    private var isSetupMode: Bool {
        if case .setup = content.mode { return true }
        return false
    }

    private var stickyMode: EditBusinessStickySaveMode {
        switch content.mode {
        case let .published(count, _): .dirty(count: count)
        case .setup: .setup(remaining: content.publishRequirementsRemaining)
        }
    }

    @ViewBuilder private var stripUnderTopBar: some View {
        switch content.mode {
        case let .published(_, label):
            EditBusinessIdentityStrip(
                name: identityName,
                lastPublishedLabel: label
            )
        case let .setup(done, total, _, items):
            EditBusinessCompletionStrip(done: done, total: total, items: items)
        }
    }

    private var identityName: String {
        // The strip uses the business name + locality from the address
        // for the secondary detail. Fall back to just the name.
        content.name.current
    }

    // MARK: Sections

    private var nameAndTaglineSection: some View {
        EditBusinessSection(overline: "Business name & tagline") {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                BizField(
                    label: "Name",
                    required: true,
                    field: content.name,
                    state: .valid
                ) { onFieldChange(.name, $0) }
                BizField(
                    label: "Tagline",
                    hint: "Shows in search and on map pins",
                    field: content.tagline
                ) { onFieldChange(.tagline, $0) }
                HStack(spacing: Spacing.s3) {
                    BizField(
                        label: "Category",
                        required: content.categoryRequired,
                        field: content.category,
                        trailing: .chevron
                    ) { onFieldChange(.category, $0) }
                    BizField(
                        label: "Price",
                        field: content.price
                    ) { onFieldChange(.price, $0) }
                        .frame(width: 110)
                }
                BusinessTypeField(
                    selection: BusinessEntityType(key: content.businessType.current),
                    isDirty: content.businessType.isDirty,
                    identifier: "editBusinessPage.field.businessType"
                ) { onFieldChange(.businessType, $0.rawValue) }
            }
        }
    }

    private var descriptionSection: some View {
        EditBusinessSection(overline: "Description") {
            switch content.description {
            case let .field(field, limit):
                VStack(alignment: .leading, spacing: 6) {
                    BizLabel(
                        label: "About",
                        dirty: field.isDirty,
                        hint: "Markdown supported"
                    )
                    BizTextarea(
                        field: field,
                        charLimit: limit
                    ) { onFieldChange(.description, $0) }
                }
            case let .prompt(prompt):
                PromptBlock(prompt: prompt, onTap: onBeginDescription)
            }
        }
    }
}

extension EditBusinessPageLoadedView {
    /// Puts the business's page beside the fields on a big screen; `rest` is what it shows that isn't edited here.
    /// `isBeside` is told when there is room for it.
    func livePreview(over rest: EditBusinessPageRest?, isBeside: Binding<Bool>) -> Self {
        var copy = self
        copy.rest = rest
        copy._isPageBeside = isBeside
        return copy
    }

    /// The page as it will be with what is typed.
    private func pageBeside(over rest: EditBusinessPageRest) -> some View {
        BusinessPagePreview(
            // A published page can hold more than is drawn here: its reviews, its other places.
            title: isSetupMode ? "Your page so far" : "What goes on your page",
            page: content.page(over: rest, hoursRead: hoursLoaded)
        )
    }

    private var form: some View {
        ScrollView {
            // On a wide window: who the business is (pictures, name, description) and how to reach it (contact,
            // location) in one column, its hours, services and the page's state beside them. Elsewhere one column,
            // in this order, as on a phone.
            WideColumns {
                EditBusinessBannerLogoEditor(
                    banner: content.banner,
                    logo: content.logo,
                    uploading: uploadingMedia,
                    onPick: onPickMedia
                )
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 0)

                nameAndTaglineSection
                    .disabled(!canEditProfile)
                    .sectionGap(.leading, order: 1)
                descriptionSection
                    .disabled(!canEditProfile)
                    .sectionGap(.leading, order: 2)
                // Beside the pictures it starts level with them.
                hoursSection
                    .padding(.top, Spacing.s5)
                    .placeColumn(.trailing, order: 3, trimsTop: Spacing.s5 - Spacing.s4)
                servicesSection
                    .sectionGap(.trailing, order: 4)
                // No gallery backend yet: the Gallery section only held add
                // tiles that did nothing, so it stays hidden until one exists.
                contactSection
                    .disabled(!canEditProfile)
                    .sectionGap(.leading, order: 5)
                locationSection
                    .disabled(!canEditProfile || !canEditLocation)
                    .sectionGap(.leading, order: 6)
                if let onUnpublish {
                    unpublishSection(onUnpublish)
                        .sectionGap(.trailing, order: 7)
                }
                if let ownerLetter, ownerLetter.choice != nil {
                    OwnerLetterSection(model: ownerLetter)
                        .sectionGap(.trailing, order: 8)
                }
                if let assistantPause, assistantPause.setting != nil || assistantPause.isUnread {
                    AssistantPauseSection(model: assistantPause)
                        .sectionGap(.trailing, order: 9)
                }
                if let onCloseBusiness {
                    closeBusinessSection(onCloseBusiness)
                        .sectionGap(.trailing, order: 10)
                }
            }
        }
        // On a window that holds two columns the editor takes the window's whole width (`WideColumns`).
        .wideColumnsScreen()
        .contentMargins(.bottom, Spacing.s4, for: .scrollContent)
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.Color.appBg)
    }

    @ViewBuilder private var footer: some View {
        if let accessMessage {
            HStack(spacing: Spacing.s3) {
                Text(accessMessage)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button("Retry access", action: onRetryAccess)
                    .font(Theme.Font.small)
                    .foregroundStyle(Theme.Color.business)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .disabled(!canRetryAccess)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .accessibilityIdentifier("editBusinessPage.accessNotice")
        }
        EditBusinessStickySave(
            mode: stickyMode,
            canSave: canEditProfile,
            canPublish: canEditProfile,
            onDiscard: onDiscard,
            onSave: onSave,
            onSaveDraft: onSaveDraft,
            onPublish: onPublish
        )
    }
}

private extension EditBusinessPageLoadedView {
    var hoursSection: some View {
        EditBusinessSection(overline: "Hours") {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if isLoadingHours {
                    ProgressView("Loading hours…")
                }
                if let hoursError {
                    Text(hoursError).pantopusTextStyle(.small)
                    if let onRetryHours {
                        Button("Retry hours", action: onRetryHours)
                            .font(Theme.Font.small)
                            .foregroundStyle(Theme.Color.business)
                            .frame(minHeight: 44)
                            .disabled(!canEditProfile)
                    }
                }
                // A week that hasn't been read isn't an empty week.
                if hoursLoaded {
                    EditBusinessHoursEditor(
                        state: content.hours,
                        onChange: onChangeHours,
                        onApplyWeekdays: onApplyWeekdays
                    )
                }
            }
        }
    }

    private var servicesSection: some View {
        EditBusinessSection(overline: "Services") {
            if isLoadingServices {
                ProgressView("Loading services…")
            }
            if let servicesError {
                Text(servicesError).pantopusTextStyle(.small)
                Button("Retry services", action: onRetryServices)
                    .font(Theme.Font.small)
                    .foregroundStyle(Theme.Color.business)
                    .frame(minHeight: 44)
                    .disabled(!canEditProfile)
            }
            switch content.services {
            case let .chips(chips):
                VStack(alignment: .leading, spacing: 6) {
                    BizLabel(label: "What you offer")
                    EditBusinessServiceChipsEditor(chips: chips, onManage: onManageServices)
                }
            case let .prompt(prompt):
                if servicesLoaded, !isLoadingServices, servicesError == nil {
                    PromptBlock(prompt: prompt, onTap: onManageServices)
                        .disabled(onManageServices == nil)
                }
            }
        }
    }

    private var contactSection: some View {
        EditBusinessSection(overline: "Contact") {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                BizField(
                    label: "Phone",
                    field: content.phone,
                    state: .valid,
                    leading: "+1"
                ) { onFieldChange(.phone, $0) }
                BizField(
                    label: "Email",
                    field: content.email,
                    state: .valid
                ) { onFieldChange(.email, $0) }
                BizField(
                    label: "Website",
                    field: content.website,
                    leading: "https://"
                ) { onFieldChange(.website, $0) }
                if let booking = content.bookingLink {
                    BizField(
                        label: "Booking link",
                        hint: "Public on profile",
                        field: booking,
                        leading: "https://"
                    ) { onFieldChange(.bookingLink, $0) }
                }
            }
        }
    }

    private var locationSection: some View {
        EditBusinessSection(overline: "Location") {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                BusinessAddressField(
                    field: content.location.address,
                    suite: content.location.suite,
                    state: content.location.error.map { .error($0) } ?? .valid,
                    onFieldChange: onFieldChange
                )
                BizField(
                    label: "Suite / unit",
                    hint: "Optional",
                    field: content.location.suite,
                    identifier: "editBusinessPage.field.suite"
                ) { onFieldChange(.suite, $0) }
                BizField(
                    label: "City",
                    required: true,
                    field: content.location.city,
                    state: .valid,
                    identifier: "editBusinessPage.field.city"
                ) { onFieldChange(.city, $0) }
                HStack(spacing: Spacing.s3) {
                    BizField(
                        label: "State",
                        field: content.location.state,
                        identifier: "editBusinessPage.field.state"
                    ) { onFieldChange(.state, $0) }
                    BizField(
                        label: "ZIP code",
                        field: content.location.zip,
                        keyboardType: .numberPad,
                        identifier: "editBusinessPage.field.zip"
                    ) { onFieldChange(.zip, $0) }
                        .frame(width: 110)
                }
                VStack(alignment: .leading, spacing: 6) {
                    BizLabel(label: "Map", hint: "Drag the pin to refine")
                    EditBusinessMapPreview(
                        verified: content.location.mapVerified,
                        pinDirty: content.location.pinDirty
                    )
                }
                if case .published = content.mode {
                    HideAddressToggle(on: content.location.hideExactAddress)
                }
            }
        }
    }
}

extension EditBusinessPageLoadedView {
    static let unpublishBody = "Your page goes offline right away. People can't find or view it until you publish it again."

    /// A published page can be hidden again. The button asks before anything changes.
    private func unpublishSection(_ onUnpublish: @escaping @MainActor () -> Void) -> some View {
        EditBusinessSection(overline: "Your page is public") {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text(Self.unpublishBody)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button(action: onUnpublish) {
                    HStack(spacing: Spacing.s1) {
                        Icon(.eyeOff, size: 16, color: Theme.Color.appText)
                        Text("Unpublish page").font(.system(size: 14, weight: .bold))
                    }
                    .foregroundStyle(Theme.Color.appText)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                    )
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("editBusinessPage.unpublish")
            }
        }
    }
}

private extension EditBusinessPageLoadedView {
    /// Owner only. The danger ghost button opens the typed confirmation.
    private func closeBusinessSection(_ onClose: @escaping @MainActor () -> Void) -> some View {
        EditBusinessSection(overline: "Close business") {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("Closing removes the public page and ends access for the whole team.")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button(action: onClose) {
                    HStack(spacing: Spacing.s1) {
                        Icon(.xCircle, size: 16, color: Theme.Color.error)
                        Text("Close business").font(.system(size: 14, weight: .bold))
                    }
                    .foregroundStyle(Theme.Color.error)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                            .strokeBorder(Theme.Color.errorLight, lineWidth: 1)
                    )
                    .pointerHighlight(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("editBusinessPage.closeBusiness")
            }
        }
    }
}

// MARK: - Top bar

private struct EditBusinessTopBar: View {
    let title: String
    /// The page as it will be stands beside the fields: what opens the public one says so.
    var isPageBeside = false
    let rightEnabled: Bool
    let onBack: @MainActor () -> Void
    let onRight: @MainActor () -> Void

    var body: some View {
        ZStack {
            Text(title)
                .font(.system(size: PantopusTextStyle.body.size, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            HStack {
                Button {
                    onBack()
                } label: {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .accessibilityLabel("Back")
                .accessibilityIdentifier("editBusinessPage.back")
                Spacer()
                Button {
                    if rightEnabled { onRight() }
                } label: {
                    Text(isPageBeside ? "Open page" : "Preview")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(rightEnabled ? Theme.Color.business : Theme.Color.appTextMuted)
                        .padding(.horizontal, Spacing.s3)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .disabled(!rightEnabled)
                .accessibilityIdentifier("editBusinessPage.preview")
                .accessibilityLabel(spokenLabel)
            }
            .padding(.horizontal, Spacing.s2)
        }
        .frame(height: 44)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
        }
        // On an iPad the bar runs the window's width: Back in its top-left corner, the action in its top-right.
        .topBarSpansWindow()
    }

    private var spokenLabel: String {
        let action = isPageBeside ? "Open" : "Preview"
        return rightEnabled ? "\(action) public page" : "\(action) (unavailable)"
    }
}

// MARK: - Section wrapper

private extension View {
    /// A section after the first, with the gap the one-column stack had above it, in its column on a wide window.
    func sectionGap(_ column: PlaceColumn, order: Int) -> some View {
        padding(.top, Spacing.s5).placeColumn(column, order: order)
    }
}

private struct EditBusinessSection<Content: View>: View {
    let overline: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(overline.uppercased())
                .font(.system(size: 11, weight: .semibold))
                .tracking(0.6)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .accessibilityAddTraits(.isHeader)
            content()
        }
        .padding(.horizontal, Spacing.s4)
    }
}

// MARK: - BizLabel primitive

/// Field label + optional required asterisk + optional dirty dot +
/// optional italic hint right-aligned.
struct BizLabel: View {
    let label: String
    var required: Bool = false
    var dirty: Bool = false
    var hint: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            HStack(spacing: 2) {
                Text(label)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                if required {
                    Text("*")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Theme.Color.error)
                }
                if dirty {
                    Circle()
                        .fill(Theme.Color.warningSolid)
                        .frame(width: 6, height: 6)
                        .overlay(
                            Circle().stroke(Theme.Color.warningBg, lineWidth: 2)
                        )
                        .padding(.leading, 4)
                        .accessibilityHidden(true)
                }
            }
            Spacer()
            if let hint {
                Text(hint)
                    .font(.system(size: 10.5).italic())
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
        .accessibilityLabel(a11yLabel)
    }

    private var a11yLabel: String {
        var parts = [label]
        if required { parts.append("required") }
        if dirty { parts.append("unsaved") }
        if let hint { parts.append(hint) }
        return parts.joined(separator: ", ")
    }
}

// MARK: - BizField

enum BizFieldState {
    case `default`
    case valid
    case error(String)
}

enum BizFieldTrailing {
    case none
    case chevron
    case mapPin
}

/// 44pt field row with the `BizLabel` above and a token-styled input
/// below. Supports `leading` (prefix string like "+1" / "https://") and
/// a `trailing` enum (chevron / mapPin).
struct BizField: View {
    let label: String
    var required: Bool = false
    var hint: String?
    let field: EditBusinessPageField
    var state: BizFieldState = .default
    var leading: String?
    var trailing: BizFieldTrailing = .none
    var keyboardType: UIKeyboardType = .default
    var identifier: String?
    var onChange: ((String) -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            BizLabel(label: label, required: required, dirty: field.isDirty, hint: hint)
            HStack(spacing: 6) {
                if let leading {
                    Text(leading)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .padding(.leading, 10)
                        .allowsHitTesting(false)
                }
                TextField(
                    field.placeholder,
                    text: Binding(
                        get: { field.current },
                        set: { onChange?($0) }
                    )
                )
                .font(Theme.Font.small)
                .foregroundStyle(Theme.Color.appText)
                .keyboardType(keyboardType)
                .padding(.leading, leading == nil ? Spacing.s3 : 0)
                .padding(.vertical, 11)
                .frame(maxWidth: .infinity, alignment: .leading)
                .disabled(onChange == nil)
                .accessibilityLabel(a11yLabel)
                .accessibilityIdentifier(identifier ?? "")
                trailingIcon
                    .allowsHitTesting(false)
            }
            .frame(minHeight: 44)
            .typesInFieldOnTap()
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(borderColor, lineWidth: 1)
            )
            if case let .error(message) = state {
                Text(message)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.Color.error)
            }
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private var trailingIcon: some View {
        switch (state, trailing) {
        case (.valid, _):
            Icon(.check, size: 16, color: Theme.Color.success)
                .padding(.trailing, Spacing.s3)
        case (.error, _):
            Icon(.alertCircle, size: 16, color: Theme.Color.error)
                .padding(.trailing, Spacing.s3)
        case (.default, .chevron):
            Icon(.chevronDown, size: 14, color: Theme.Color.appTextSecondary)
                .padding(.trailing, Spacing.s3)
        case (.default, .mapPin):
            Icon(.mapPin, size: 14, color: Theme.Color.appTextSecondary)
                .padding(.trailing, Spacing.s3)
        case (.default, .none):
            EmptyView()
        }
    }

    private var borderColor: Color {
        switch state {
        case .valid: Theme.Color.success
        case .error: Theme.Color.error
        case .default: Theme.Color.appBorder
        }
    }

    private var a11yLabel: String {
        var parts = [label]
        if required { parts.append("required") }
        if field.isDirty { parts.append("unsaved") }
        if case let .error(message) = state { parts.append("error: \(message)") }
        return parts.joined(separator: ", ")
    }
}

// MARK: - BizTextarea

private struct BizTextarea: View {
    let field: EditBusinessPageField
    let charLimit: Int
    var onChange: ((String) -> Void)?

    var body: some View {
        ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .fill(Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )

            VStack(alignment: .leading, spacing: 8) {
                TextEditor(
                    text: Binding(
                        get: { field.current },
                        set: { onChange?($0) }
                    )
                )
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appText)
                .scrollContentBackground(.hidden)
                .frame(minHeight: 72, alignment: .topLeading)
                .accessibilityLabel("Description")
                .accessibilityHint("\(field.current.count) of \(charLimit) characters")
                .accessibilityIdentifier("editBusinessPage.description")
                HStack {
                    Spacer()
                    Text("\(field.current.count) / \(charLimit)")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .allowsHitTesting(false)
                }
            }
            .padding(12)
            .typesInFieldOnTap()
        }
        .frame(minHeight: 124)
        .accessibilityElement(children: .contain)
    }
}

// MARK: - PromptBlock

private struct PromptBlock: View {
    let prompt: EditBusinessPagePrompt
    var onTap: (() -> Void)?

    var body: some View {
        Button {
            onTap?()
        } label: {
            HStack(spacing: Spacing.s3) {
                ZStack {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.businessBg)
                        .frame(width: 36, height: 36)
                    Icon(iconFor(prompt.iconKey), size: 18, color: Theme.Color.business)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(prompt.title)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(prompt.subtitle)
                        .font(.system(size: 11.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer()
                Text(prompt.ctaLabel)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .background(Theme.Color.businessSolid)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
            }
            .padding(14)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(
                        Theme.Color.appBorderStrong,
                        style: StrokeStyle(lineWidth: 1.5, dash: [5, 4])
                    )
            )
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(prompt.title). \(prompt.subtitle)")
    }

    private func iconFor(_ key: String) -> PantopusIcon {
        switch key {
        case "fileText": .fileText
        case "sparkles": .sparkles
        default: .info
        }
    }
}

// MARK: - Hide address toggle

private struct HideAddressToggle: View {
    let on: Bool

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Hide exact address until contact")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text("Show street name only on the public page.")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer()
            Capsule()
                .fill(on ? Theme.Color.business : Theme.Color.appSurfaceSunken)
                .overlay(
                    Capsule()
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                .frame(width: 44, height: 26)
                .overlay(alignment: on ? .trailing : .leading) {
                    Circle()
                        .fill(Theme.Color.appSurface)
                        .frame(width: 22, height: 22)
                        .padding(2)
                        .pantopusShadow(.sm)
                }
        }
        .padding(14)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Hide exact address until contact, \(on ? "on" : "off")")
    }
}

#Preview("Published") {
    EditBusinessPageView(
        businessId: "biz-roost",
        preview: EditBusinessPageSampleData.publishedRoostCafe
    ) {}
}

#Preview("Setup") {
    EditBusinessPageView(
        businessId: "biz-patch-paw",
        preview: EditBusinessPageSampleData.setupPatchAndPaw
    ) {}
}
