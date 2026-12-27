//
//  ClaimOwnershipWizardView.swift
//  Pantopus
//
//  Wraps `WizardShell` with the three claim-ownership steps.
//

import SwiftUI

/// Concrete claim-ownership wizard view. Mirrors `AddHomeWizardView` —
/// owns a `ClaimOwnershipWizardViewModel` instance, renders the active
/// step inside the shared `WizardShell`, and dispatches outbound events
/// (`dismiss` / `openClaimsList`) to the host nav stack.
@MainActor
public struct ClaimOwnershipWizardView: View {
    @State private var viewModel: ClaimOwnershipWizardViewModel
    /// The slot whose file is open over the whole screen. The slot, not the file: the viewer goes with it when the claim's
    /// session ends. Kept here, so turning or folding the device, which moves the file's page, leaves it open.
    @State private var openedSlot: ClaimEvidenceSlot?
    private let onClose: @MainActor () -> Void
    private let onOpenClaimsList: @MainActor () -> Void
    /// Someone else's verification already blocks this home — RN sends
    /// the user to `/homes/find` (`claim-owner/evidence.tsx:210`).
    private let onOpenFindHome: @MainActor () -> Void
    /// Back from Stripe's ID page (VERIFY2): the claim's waiting room.
    private let onOpenWaitingRoom: @MainActor () -> Void
    /// A bill read at once verified the person (FASTVERIFY): B3's "Mail me a code" and "Go to your Place".
    private let billVerified: BillVerifiedActions?

    init(
        homeId: String,
        api: APIClient = .shared,
        uploader: MultipartUploader = .shared,
        verificationType: ClaimVerificationType = .owner,
        readByPerson: Bool = false,
        onClose: @escaping @MainActor () -> Void,
        onOpenClaimsList: @escaping @MainActor () -> Void,
        onOpenFindHome: @escaping @MainActor () -> Void = {},
        onOpenWaitingRoom: @escaping @MainActor () -> Void = {},
        billVerified: BillVerifiedActions? = nil
    ) {
        _viewModel = State(initialValue: ClaimOwnershipWizardViewModel(
            homeId: homeId,
            api: api,
            uploader: uploader,
            verificationType: verificationType,
            readByPerson: readByPerson
        ))
        self.onClose = onClose
        self.onOpenClaimsList = onOpenClaimsList
        self.onOpenFindHome = onOpenFindHome
        self.onOpenWaitingRoom = onOpenWaitingRoom
        self.billVerified = billVerified
    }

    public var body: some View {
        if viewModel.billResult == "verified", viewModel.currentStep == .success {
            FastCheckVerifiedView(
                kind: .bill,
                address: billVerified?.address ?? viewModel.startContent.homeLabel,
                isRenter: billVerified?.isRenter ?? false,
                onMailCode: billMailAction
            ) {
                (billVerified?.onGoToPlace ?? onClose)()
            }
            .navigationBarBackButtonHidden(true)
            .toolbar(.hidden, for: .navigationBar)
        } else {
            errorInView
                .fullScreenCover(item: opened) { opened in
                    PickedFileViewer(data: opened.file.data, mimeType: opened.file.mimeType, filename: opened.file.filename) {
                        openedSlot = nil
                    }
                }
                // Its file is gone (the session ended): one picked later doesn't open by itself.
                .onChange(of: openedFile == nil) { _, isGone in if isGone { openedSlot = nil } }
        }
    }

    private var openedFile: ClaimSlotFile? {
        viewModel.pickedFiles.first { $0.slot == openedSlot }
    }

    private var opened: Binding<ClaimSlotFile?> {
        Binding(get: { openedFile }, set: { if $0 == nil { openedSlot = nil } })
    }

    private var billMailAction: (() -> Void)? {
        guard let billVerified, HomeVerifyOptionsStore.shared.cached(homeId: viewModel.homeId)?.offers(.mail) == true else { return nil }
        return { billVerified.onMailCode() }
    }

    /// The wizard, with what went wrong brought into view and read out: it stands under the documents, and Submit can be
    /// pressed from further up.
    private var errorInView: some View {
        ScrollViewReader { proxy in
            wizard.onChange(of: viewModel.submitError) { _, error in
                guard let error else { return }
                Task { @MainActor in
                    withAnimation { proxy.scrollTo(ClaimUploadErrorBanner.place, anchor: .bottom) }
                    AccessibilityNotification.Announcement(error).post()
                }
            }
        }
    }

    private var wizard: some View {
        shell
            .onChange(of: viewModel.pendingEvent) { _, event in
                handle(event)
            }
            .onChange(of: viewModel.currentStep) { _, step in
                Analytics.track(.screenClaimOwnershipStepViewed(stepName: step.rawValue))
            }
            // Not `.task`: the view model counts appearances and loads on its own task (see `appeared()`).
            .onAppear {
                viewModel.appeared()
                Analytics.track(.screenClaimOwnershipStepViewed(stepName: viewModel.currentStep.rawValue))
            }
            .onDisappear { viewModel.disappeared() }
            .onChange(of: viewModel.hasCurrentSession) { _, current in if !current { viewModel.retire() } }
            .alert(
                "Request sent",
                isPresented: Binding(
                    get: { viewModel.askRequestConfirmation != nil },
                    set: { if !$0 { viewModel.acknowledgeAskConfirmation() } }
                )
            ) {
                Button("OK") { viewModel.acknowledgeAskConfirmation() }
            } message: {
                Text(viewModel.askRequestConfirmation ?? "")
            }
            .alert(
                "Could not send request",
                isPresented: Binding(
                    get: { viewModel.askRequestError != nil },
                    set: { if !$0 { viewModel.acknowledgeAskError() } }
                )
            ) {
                Button("OK", role: .cancel) { viewModel.acknowledgeAskError() }
            } message: {
                Text(viewModel.askRequestError ?? "")
            }
            .alert(
                "Unable to submit",
                isPresented: Binding(
                    get: { viewModel.blockedByOtherClaimPrompt != nil },
                    set: { if !$0 { viewModel.dismissBlockedByOtherClaim() } }
                )
            ) {
                Button("OK", role: .cancel) { viewModel.dismissBlockedByOtherClaim() }
                Button("Search homes") { viewModel.openFindHomeFromBlockedClaim() }
            } message: {
                Text(viewModel.blockedByOtherClaimPrompt ?? "")
            }
            .alert(
                viewModel.routingWarning?.title ?? "",
                isPresented: Binding(
                    get: { viewModel.routingWarning != nil },
                    set: { if !$0 { viewModel.acknowledgeRoutingWarning() } }
                )
            ) {
                Button("Continue") { viewModel.acknowledgeRoutingWarning() }
                    .accessibilityIdentifier("claimOwnership_routingWarningContinue")
            } message: {
                Text(viewModel.routingWarning?.message ?? "")
            }
            .accessibilityIdentifier("claimOwnershipWizard")
    }

    /// The home and the document stand beside every step on a big screen, so the page keeps its two sides from the first
    /// step to the last. The bill check keeps the room: its step draws the photo itself.
    private var shell: WizardShell<some View> {
        let shell = WizardShell(model: viewModel, scrollResetID: viewModel.currentStep) { stepContent }
        guard !viewModel.isBillCheck else { return shell }
        // A page that is read: it takes the whole column.
        return shell.livePreview(contentWidth: .infinity) {
            ClaimBeside(
                step: viewModel.currentStep,
                homeLabel: viewModel.startContent.homeLabel,
                // Asking a verified owner sends no document.
                sendsDocument: viewModel.selectedStartMethod == .verifyOwnership || viewModel.currentStep != .start,
                files: viewModel.pickedFiles
            ) { slot in
                // While the claim is sent it can ask a question, which can't show under an open document.
                if !viewModel.isSubmitting { openedSlot = slot }
            }
        }
    }

    @ViewBuilder
    private var stepContent: some View {
        switch viewModel.currentStep {
        case .start:
            if let error = viewModel.startLoadError {
                ClaimUploadErrorBanner(message: error)
                if viewModel.canRetryLoad {
                    ClaimRetryLoadButton { viewModel.retryLoad() }
                }
            }
            if let error = viewModel.idStartError {
                ClaimUploadErrorBanner(message: error)
            }
            ClaimStartStep(
                content: viewModel.startContent,
                offersID: viewModel.offersID,
                showsAskVerifiedOwner: viewModel.showsAskVerifiedOwner,
                selectedMethod: viewModel.selectedStartMethod
            ) { viewModel.selectStartMethod($0) }
        case .upload:
            ClaimUploadStep(viewModel: viewModel) { openedSlot = $0 }
        case .success:
            ClaimSuccessStep(
                outcomeNote: viewModel.submissionOutcomeNote,
                isBeingRead: !(viewModel.isBillCheck && viewModel.billResult == "unreadable")
            )
        }
    }

    private func handle(_ event: ClaimOwnershipOutboundEvent?) {
        guard let event else { return }
        switch event {
        case .dismiss:
            onClose()
        case .openClaimsList:
            onOpenClaimsList()
        case .openFindHome:
            onOpenFindHome()
        case .openWaitingRoom:
            onOpenWaitingRoom()
        }
        viewModel.acknowledgePendingEvent()
    }
}

#Preview {
    ClaimOwnershipWizardView(
        homeId: "home-preview",
        onClose: {},
        onOpenClaimsList: {}
    )
}

/// What B3 opens after a bill read at once verified the person (FASTVERIFY phase 4).
struct BillVerifiedActions {
    let address: String
    let isRenter: Bool
    let onMailCode: @MainActor () -> Void
    let onGoToPlace: @MainActor () -> Void
}
