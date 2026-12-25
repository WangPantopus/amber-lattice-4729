//
//  CreateBusinessWizardView.swift
//  Pantopus
//
//  A12.10 — wraps `WizardShell` with the four create-business steps and
//  threads `WizardIdentity.business` through so the progress rail and
//  the primary CTA render in violet.
//
//  While `business_claim` is on, the wizard opens on find-your-business and
//  prove-it (K1–K6, `BusinessClaimWizardView`); "Mine isn't here. Enter it
//  myself" opens the four steps below. Off, it is exactly the four steps.
//  `claimBusinessId` opens the claim steps for a business that exists.
//

import SwiftUI

@MainActor
public struct CreateBusinessWizardView: View {
    @State private var viewModel: CreateBusinessWizardViewModel
    @State private var claimModel: BusinessClaimModel
    @State private var claimFlags = BusinessClaimFlags.shared
    /// The claim steps are on screen (the switch is on, or a business is being claimed).
    @State private var showsClaim: Bool
    @State private var createdBusinessId: String?
    @State private var showsCreationWarning = false
    @Environment(\.openURL) private var openURL
    private let onClose: @MainActor () -> Void
    private let onOpenBusiness: @MainActor (String) -> Void
    private let onOpenDocumentUpload: (@MainActor (String) -> Void)?
    /// A listing chosen on the business map: the claim steps open at "Is this you?" with it.
    private let claimCandidateId: String?

    init(
        api: APIClient = .shared,
        claimBusinessId: String? = nil,
        claimCandidateId: String? = nil,
        onClose: @escaping @MainActor () -> Void,
        onOpenBusiness: @escaping @MainActor (String) -> Void,
        onOpenDocumentUpload: (@MainActor (String) -> Void)? = nil
    ) {
        _viewModel = State(initialValue: CreateBusinessWizardViewModel(api: api))
        _claimModel = State(initialValue: BusinessClaimModel(
            mode: claimBusinessId.map { .claimExisting(businessId: $0) } ?? .create,
            api: api
        ))
        // The last answer this account got, so the first frame is the right one.
        _showsClaim = State(initialValue: claimBusinessId != nil || claimCandidateId != nil || BusinessClaimFlags.shared.claim)
        self.claimCandidateId = claimCandidateId
        self.onClose = onClose
        self.onOpenBusiness = onOpenBusiness
        self.onOpenDocumentUpload = onOpenDocumentUpload
    }

    /// The scroll target each step puts on its error sentence.
    static let submitErrorID = "createBusinessSubmitError"

    public var body: some View {
        Group {
            if showsClaim {
                BusinessClaimWizardView(model: claimModel) { handleClaim($0) }
            } else {
                manualWizard
            }
        }
        .task { await claimFlags.refreshCurrent() }
        .task {
            if let claimCandidateId { await claimModel.open(candidateId: claimCandidateId) }
        }
        .onChange(of: claimFlags.claim) { _, isOn in
            // A late answer only switches a wizard nobody has touched yet, either way; claiming an existing page
            // always stays on the claim steps.
            if isOn {
                guard !showsClaim, viewModel.currentStep == .pickCategory, !viewModel.chrome.dirty else { return }
                showsClaim = true
            } else {
                guard showsClaim, claimCandidateId == nil, claimModel.mode == .create, claimModel.step == .find,
                      claimModel.query.isEmpty else { return }
                showsClaim = false
            }
        }
    }

    private func handleClaim(_ event: ClaimOutboundEvent) {
        switch event {
        case .dismiss:
            onClose()
        case .enterManually:
            // Today's four steps, with the name the owner searched for carried over.
            let typed = claimModel.query.trimmingCharacters(in: .whitespacesAndNewlines)
            if typed.contains(where: \.isLetter), viewModel.businessName.isEmpty { viewModel.setBusinessName(typed) }
            showsClaim = false
        case let .openBusiness(businessId):
            onOpenBusiness(businessId)
        case let .openDocumentUpload(businessId):
            if let onOpenDocumentUpload { onOpenDocumentUpload(businessId) } else { onOpenBusiness(businessId) }
        case let .openURL(url):
            openURL(url)
        }
    }

    private var manualWizard: some View {
        ScrollViewReader { proxy in
            WizardShell(model: viewModel, identity: .business, scrollResetID: viewModel.currentStep) {
                stepContent
            }
            .livePreview { CreateBusinessPreview(viewModel: viewModel) }
            // The step with the logo takes one dragged onto it.
            .acceptsDroppedPhotos(
                limit: 1,
                enabled: viewModel.currentStep == .profile && !viewModel.isCreating,
                isLoading: $viewModel.isLoadingLogo
            ) { photos in
                if let logo = photos.first { viewModel.takeLogo(logo.data, mimeType: logo.mimeType) }
            }
            // The error sits under the step's last section, often behind the bottom buttons. Bring it
            // into view and read it out, so a refused Publish doesn't look like nothing happened.
            .onChange(of: viewModel.submitError) { _, error in
                guard let error else { return }
                Task { @MainActor in
                    withAnimation { proxy.scrollTo(Self.submitErrorID, anchor: .bottom) }
                    AccessibilityNotification.Announcement(error).post()
                }
            }
            .onChange(of: viewModel.pendingEvent) { _, event in
                handle(event)
            }
            .onChange(of: viewModel.currentStep) { _, step in
                Analytics.track(.screenCreateBusinessStepViewed(
                    stepNumber: step.stepNumber,
                    stepName: step.rawValue
                ))
            }
            // Address suggestions favor the owner's own home's area (founder 2026-11-17).
            .task { await viewModel.loadAddressSearchArea() }
            .onAppear {
                Analytics.track(.screenCreateBusinessStepViewed(
                    stepNumber: viewModel.currentStep.stepNumber,
                    stepName: viewModel.currentStep.rawValue
                ))
            }
            .alert("Business created", isPresented: $showsCreationWarning) {
                Button("Open business") {
                    guard let businessId = createdBusinessId else { return }
                    createdBusinessId = nil
                    onOpenBusiness(businessId)
                }
            } message: {
                Text(viewModel.creationWarning ?? "")
            }
            .accessibilityIdentifier("createBusinessWizard")
        }
    }

    @ViewBuilder
    private var stepContent: some View {
        switch viewModel.currentStep {
        case .pickCategory:
            PickCategoryStep(viewModel: viewModel)
        case .legalInfo:
            LegalInfoStep(viewModel: viewModel)
        case .profile:
            ProfileStep(viewModel: viewModel)
        case .confirm:
            ConfirmStep(viewModel: viewModel)
        }
    }

    private func handle(_ event: CreateBusinessOutboundEvent?) {
        guard let event else { return }
        switch event {
        case .dismiss:
            onClose()
        case let .openBusinessDashboard(businessId):
            if viewModel.creationWarning != nil {
                createdBusinessId = businessId
                showsCreationWarning = true
            } else {
                onOpenBusiness(businessId)
            }
        }
        viewModel.acknowledgePendingEvent()
    }
}

/// The sentence a step shows when a check or the server refuses it. It carries `submitErrorID`, so the wizard can
/// scroll to it on any step.
struct CreateBusinessSubmitError: View {
    let message: String

    var body: some View {
        Text(message)
            .font(.system(size: 13))
            .foregroundStyle(Theme.Color.error)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("createBusinessSubmitError")
            .id(CreateBusinessWizardView.submitErrorID)
    }
}

#Preview {
    CreateBusinessWizardView(
        onClose: {},
        onOpenBusiness: { _ in }
    )
}
