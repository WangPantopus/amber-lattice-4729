//
//  AddHomeWizardView.swift
//  Pantopus
//
//  Concrete Add-Home wizard. Composes `WizardShell` with five step bodies
//  and persists in-progress state via `@SceneStorage` so the wizard
//  survives process death (acceptance criterion #5).
//

// swiftlint:disable file_length

import SwiftUI

/// Pushed onto the Hub stack from the MyHomes FAB / empty-CTA. On
/// success, signals the parent stack to pop the wizard and route to the
/// refreshed My Homes list via `onOpenHomes`.
public struct AddHomeWizardView: View {
    @State private var viewModel: AddHomeWizardViewModel
    @SceneStorage("addHomeWizardForm") private var storedForm: String = ""
    @SceneStorage("addHomeWizardFormScope") private var storedFormScope: String = ""
    @State private var hasRestored = false
    @State private var keyboardVisible = false
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @Environment(\.appSceneID) private var sceneID

    private let onOpenHomes: () -> Void
    /// A Home was created: open it (the Place tab lands on Your Place for it).
    /// Without it, or without the new id, `onOpenHomes` runs.
    private let onOpenHome: ((String) -> Void)?
    /// `check-address` matched an already-claimed home and the user
    /// picked "owner" — route to the ownership-claim wizard for that
    /// existing home instead of creating a duplicate.
    private let onOpenClaimOwnership: (String) -> Void
    /// Residency claim filed against an existing home — route to the
    /// waiting room.
    private let onOpenWaitingRoom: (String) -> Void
    /// Two steps (FASTVERIFY): the new Home opens with its verify sheet (the Home's id and street).
    private let onOpenHomeToVerify: ((String, String) -> Void)?

    public init(
        onOpenHomes: @escaping () -> Void,
        onOpenHome: ((String) -> Void)? = nil,
        onOpenClaimOwnership: @escaping (String) -> Void = { _ in },
        onOpenWaitingRoom: @escaping (String) -> Void = { _ in }
    ) {
        _viewModel = State(initialValue: AddHomeWizardViewModel())
        self.onOpenHomes = onOpenHomes
        self.onOpenHome = onOpenHome
        self.onOpenClaimOwnership = onOpenClaimOwnership
        self.onOpenWaitingRoom = onOpenWaitingRoom
        onOpenHomeToVerify = nil
    }

    init(
        viewModel: AddHomeWizardViewModel,
        onOpenHomes: @escaping () -> Void,
        onOpenHome: ((String) -> Void)? = nil,
        onOpenClaimOwnership: @escaping (String) -> Void = { _ in },
        onOpenWaitingRoom: @escaping (String) -> Void = { _ in },
        onOpenHomeToVerify: ((String, String) -> Void)? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onOpenHomes = onOpenHomes
        self.onOpenHome = onOpenHome
        self.onOpenClaimOwnership = onOpenClaimOwnership
        self.onOpenWaitingRoom = onOpenWaitingRoom
        self.onOpenHomeToVerify = onOpenHomeToVerify
    }

    /// What went wrong and the ways on from it, on one side of the half-folded Duo's crease.
    @ViewBuilder private var errorAndWaysOn: some View {
        if let error = viewModel.errorMessage {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                AddHomeErrorBanner(message: error)
                if viewModel.currentStep == .confirm {
                    Button("Try again", action: viewModel.retryCheckAddress)
                        .disabled(viewModel.isCheckingAddress || !viewModel.isCurrent)
                    Button("Edit address", action: viewModel.leadingTapped)
                    if !viewModel.unitChoices.isEmpty {
                        AddHomeUnitChoices(choices: viewModel.unitChoices, onChoose: viewModel.chooseUnit)
                            .disabled(viewModel.isCheckingAddress || !viewModel.isCurrent)
                    }
                    if viewModel.offersNoUnitAttestation {
                        Button("My home doesn't have a unit number", action: viewModel.attestNoUnit)
                            .disabled(viewModel.isCheckingAddress || !viewModel.isCurrent)
                            .accessibilityIdentifier("addHome_noUnitAttestation")
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // At its own height: the fold helper sets a fixed one, which the stack would share out again and cut the error short.
            .fixedSize(horizontal: false, vertical: true)
            .besideFold()
        }
    }

    public var body: some View {
        WizardShell(model: viewModel, scrollResetID: "\(viewModel.currentStep.rawValue):\(viewModel.errorMessage != nil)") {
            errorAndWaysOn
            if viewModel.showsCreationRecovery {
                AddHomeCreationRecoveryView(viewModel: viewModel)
            } else {
                stepContent
            }
        }
        // Its steps have two sides (the address and its map, the role and the codes), so a 13-inch iPad's room goes to both.
        .stepMaxWidth(viewModel.showsCreationRecovery ? WizardWideLayout.stepReadingWidth : 1120)
        .toolbar(.hidden, for: .navigationBar)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            // Another window's keyboard is not this page's.
            if keyboardVisible, AppScenes.windowScenes.count < 2 || TextEditingState.shared.isEditing(in: sceneID) {
                HStack {
                    Spacer()
                    Button("Done") {
                        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                    }
                    .frame(minWidth: 60, minHeight: 44)
                    .accessibilityIdentifier("addHomeKeyboardDone")
                }
                .padding(.horizontal, Spacing.s4)
                .background(Theme.Color.appSurface)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            keyboardVisible = true
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            keyboardVisible = false
        }
        .onAppear {
            restoreIfNeeded()
            viewModel.applyInitialSearchQuery()
            Task { await viewModel.resumeCreation() }
            Task { await viewModel.loadShortAdd() }
            Task { await viewModel.loadSearchArea() }
            // Fire the initial step view event since transitions only
            // fire on user-driven step changes after this point.
            if let stepNumber = viewModel.currentStep.stepNumber {
                Analytics.track(
                    .screenAddHomeWizardStepViewed(
                        stepNumber: stepNumber,
                        stepName: String(describing: viewModel.currentStep)
                    )
                )
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                viewModel.suspendCreation()
                viewModel.suspendAddressEntry()
            } else if phase == .active {
                Task { await viewModel.resumeCreation() }
            }
        }
        .onDisappear {
            keyboardVisible = false
            viewModel.suspendCreation()
            if viewModel.scannerTargetItemID == nil { viewModel.suspendAddressEntry() }
        }
        .onChange(of: viewModel.isCurrent) { _, current in
            if !current { storedForm = ""
                viewModel.retireSession()
            }
        }
        .onChange(of: viewModel.form) { _, _ in persist() }
        .onChange(of: viewModel.pendingEvent) { _, event in
            handle(event)
        }
        .overlay {
            if viewModel.showsClaimedModal {
                AddressClaimedModal(viewModel: viewModel)
            }
        }
        // A12.2 Setup — the Wi-Fi QR scanner takes the whole screen so
        // the viewfinder matches RN's full-screen `QrScannerModal`.
        .fullScreenCover(isPresented: Binding(
            get: { viewModel.scannerTargetItemID != nil },
            set: { if !$0 { viewModel.closeWifiQRScanner() } }
        )) {
            WifiQRScannerSheet(
                onScanned: { viewModel.applyScannedWifi($0) },
                onClose: { viewModel.closeWifiQRScanner() }
            )
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("addHomeWizard")
    }

    @ViewBuilder
    private var stepContent: some View {
        switch viewModel.currentStep {
        case .address: AddressStep(viewModel: viewModel)
        case .confirm:
            if viewModel.isShortAdd {
                AddHomeShortFindStep(viewModel: viewModel)
            } else {
                AddHomeConfirmStep(viewModel: viewModel)
            }
        case .role:
            if viewModel.isShortAdd {
                AddHomeShortRoleStep(viewModel: viewModel)
            } else {
                RoleStep(viewModel: viewModel)
            }
        case .review: ReviewStep(viewModel: viewModel)
        case .success: SuccessStep(opensYourPlace: viewModel.completionOpensYourPlace)
        }
    }

    private func restoreIfNeeded() {
        guard !hasRestored else { return }
        hasRestored = true
        guard let scope = viewModel.draftIdentityHash, storedFormScope == scope else {
            storedForm = ""
            storedFormScope = ""
            return
        }
        guard let data = storedForm.data(using: .utf8),
              let snapshot = try? JSONDecoder().decode(AddHomeFormState.self, from: data)
        else { return }
        viewModel.restore(from: snapshot)
    }

    private func persist() {
        guard let scope = viewModel.draftIdentityHash else {
            storedForm = ""
            storedFormScope = ""
            return
        }
        guard let data = try? JSONEncoder().encode(viewModel.form),
              let json = String(data: data, encoding: .utf8)
        else { return }
        storedForm = json
        storedFormScope = scope
    }

    private func handle(_ event: AddHomeOutboundEvent?) {
        guard let event else { return }
        viewModel.finishDraft()
        storedFormScope = ""
        switch event {
        case .dismiss:
            storedForm = ""
            dismiss()
        case .openHomes:
            storedForm = ""
            if viewModel.isShortAdd, let onOpenHomeToVerify, let homeId = viewModel.createdHomeId,
               viewModel.completionOpensYourPlace {
                // Two steps: Your Place for the new Home, with "Verify you live here" open.
                onOpenHomeToVerify(homeId, viewModel.createdStreet)
            } else if let onOpenHome, let homeId = viewModel.createdHomeId, viewModel.completionOpensYourPlace {
                onOpenHome(homeId)
            } else {
                onOpenHomes()
            }
        case let .openClaimOwnership(homeId):
            storedForm = ""
            onOpenClaimOwnership(homeId)
        case let .openWaitingRoom(homeId):
            storedForm = ""
            onOpenWaitingRoom(homeId)
        }
        viewModel.pendingEvent = nil
    }
}

// MARK: - Address-already-claimed modal (RN AddressClaimedModal)

/// Two-page confirm modal shown when `POST /api/homes/check-address`
/// returns `HOME_FOUND_CLAIMED`. An active occupancy is not proof of verification.
private struct AddressClaimedModal: View {
    @Bindable var viewModel: AddHomeWizardViewModel

    var body: some View {
        ZStack {
            Rectangle()
                .fill(Theme.Color.appText.opacity(0.45))
                .ignoresSafeArea()
                .onTapGesture { viewModel.dismissClaimedModal() }
                .accessibilityHidden(true)
            card
                .padding(.horizontal, Spacing.s5)
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityIdentifier("addHomeAddressClaimedModal")
    }

    @ViewBuilder
    private var card: some View {
        if viewModel.showsConfirmAddressSheet {
            modalCard {
                Text("Confirm this is your address")
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                Text("Checked address:")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                Text(viewModel.claimedAddressLabel)
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurfaceSunken)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                    .accessibilityIdentifier("addHomeClaimedAddressLabel")
                primaryButton("Confirm address", identifier: "addHomeClaimedConfirmAddress") {
                    viewModel.confirmClaimedAddress()
                }
                secondaryButton("Edit", identifier: "addHomeClaimedEditAddress") {
                    viewModel.dismissClaimedModal()
                }
            }
        } else {
            modalCard {
                Circle()
                    .fill(Theme.Color.personalBg)
                    .frame(width: 56, height: 56)
                    .overlay {
                        Icon(.shieldCheck, size: 28, color: Theme.Color.primaryInk)
                    }
                Text("This address has an existing Home")
                    .pantopusTextStyle(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.center)
                Text("Confirm your address and relationship to request household access.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                primaryButton("This address is correct", identifier: "addHomeClaimedCorrect") {
                    viewModel.showConfirmAddressStep()
                }
                secondaryButton("Change address", identifier: "addHomeClaimedChangeAddress") {
                    viewModel.dismissClaimedModal()
                }
            }
        }
    }

    private func modalCard(@ViewBuilder content: () -> some View) -> some View {
        VStack(spacing: Spacing.s3) {
            content()
        }
        .padding(Spacing.s5)
        // A card in the middle of a big screen, not a banner across it.
        .frame(maxWidth: 440)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func primaryButton(
        _ title: String,
        identifier: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextInverse)
                .frame(maxWidth: .infinity)
                .frame(height: 48)
                .background(Theme.Color.primarySolid)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    private func secondaryButton(
        _ title: String,
        identifier: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity)
                .frame(height: 44)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - Step 2: Confirm

private struct AddHomeConfirmStep: View {
    @Bindable var viewModel: AddHomeWizardViewModel

    var body: some View {
        // A big screen: the address on its map, and the Home's details beside it. The heading leads the left side, off
        // the half-folded Duo's crease.
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                HeadlineBlock("Confirm the property")
                SubcopyBlock(
                    "Review the address and Home details. Property information may be unavailable."
                )
            }
            .placeColumn(.leading, order: 0)
            AddHomeCheckedAddress(viewModel: viewModel)
                .padding(.top, Spacing.s5)
                .placeColumn(.leading, order: 1)
            AddHomeDetailsColumn(viewModel: viewModel)
                .placeColumn(.trailing, order: 2)
        }
        .accessibilityElement(children: .contain)
    }
}

/// The address as it was checked: on a phone under a drawn strip, beside the details on a real map.
private struct AddHomeCheckedAddress: View {
    let viewModel: AddHomeWizardViewModel
    @Environment(\.wideColumnsSplit) private var isBeside

    private var hasPlace: Bool {
        viewModel.geocodedAddress?.latitude != nil && viewModel.geocodedAddress?.longitude != nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // Not an empty box where the address has no place: the drawn strip stands there then.
            if viewModel.isCheckingAddress || hasPlace {
                AddHomeCheckedMap(
                    address: viewModel.geocodedAddress,
                    isChecking: viewModel.isCheckingAddress,
                    found: viewModel.foundPlace,
                    height: 260
                )
            }
            if let mismatch = viewModel.zipMismatch {
                ZipMismatchBanner(mismatch: mismatch) {
                    viewModel.applyGeocodedZip()
                }
            } else if let geocodedAddress = viewModel.geocodedAddress, viewModel.isGeocodeResolved {
                GeocodeConfirmationBlock(
                    address: geocodedAddress,
                    postalNotice: viewModel.postalNotice,
                    drawsMap: !isBeside || !hasPlace
                )
            }
            AddressConfirmationFields(
                address: viewModel.form.address,
                isGeocodeResolved: viewModel.isGeocodeResolved,
                mismatch: viewModel.zipMismatch
            )
            if let check = viewModel.addressCheck, viewModel.isGeocodeResolved {
                AddressVerdictRow(check: check)
            }
        }
    }
}

/// A12.2 Details — nickname / type / beds / baths / sizes / year / description, pre-filled from public records. Hidden
/// on the join-an-existing-home path, which RN skips too (`useHomeForm.ts:619-623, :700-705`).
private struct AddHomeDetailsColumn: View {
    let viewModel: AddHomeWizardViewModel
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if !viewModel.isClaimingExistingHome, viewModel.isGeocodeResolved {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                if !isBeside { Divider().background(Theme.Color.appBorderSubtle) }
                AddHomeDetailsSection(viewModel: viewModel)
            }
            .padding(.top, isBeside ? Spacing.s0 : Spacing.s3)
        } else if isBeside, viewModel.isCheckingAddress {
            // The details' place while the address is checked, so the address doesn't move aside when they come.
            VStack(spacing: Spacing.s3) {
                ForEach(0..<5, id: \.self) { _ in Shimmer(height: 56, cornerRadius: Radii.md) }
            }
            .accessibilityHidden(true)
        }
    }
}

// MARK: - Step 3: Role

private struct RoleStep: View {
    @Bindable var viewModel: AddHomeWizardViewModel

    var body: some View {
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                HeadlineBlock("What's your role?")
                SubcopyBlock("This determines what verification we'll ask for next.")
                if viewModel.lateDetailsAdded {
                    AddedDetailsLine { viewModel.reviewAddedDetails() }
                }
            }
            .placeColumn(.leading, order: 0)
            VStack(spacing: Spacing.s2) {
                ForEach(AddHomeRole.allCases, id: \.self) { role in
                    RoleRow(
                        role: role,
                        isSelected: viewModel.form.role == role,
                        joinsExisting: viewModel.isClaimingExistingHome
                    ) {
                        viewModel.selectRole(role)
                    }
                }
            }
            .padding(.top, Spacing.s5)
            .placeColumn(.leading, order: 1)
            AddHomeAccessSetupColumn(viewModel: viewModel)
                .placeColumn(.trailing, order: 2)
        }
        .accessibilityElement(children: .contain)
    }
}

/// A12.2 Setup — RN's Setup step is role picker + "Networks & codes" in one screen (`SetupStep.tsx:33-174`), and the
/// block is hidden when joining an existing home (`SetupStep.tsx:66`). Under the roles on a phone, beside them on a big
/// screen.
private struct AddHomeAccessSetupColumn: View {
    let viewModel: AddHomeWizardViewModel
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if viewModel.showsAccessSetup {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                if !isBeside {
                    Divider()
                        .background(Theme.Color.appBorderSubtle)
                        .padding(.vertical, Spacing.s2)
                }
                AddHomeAccessSetupSection(viewModel: viewModel)
            }
            .padding(.top, isBeside ? Spacing.s0 : Spacing.s5)
        }
    }
}

/// County details that landed after the person left the details step, with a
/// way back to check them. Parity twin of Android's `AddedDetailsLine`.
private struct AddedDetailsLine: View {
    let onReview: () -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Text("We added your home's details from public records.")
                .font(.system(size: 12.5))
                .foregroundStyle(Theme.Color.success)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Review", action: onReview)
                .font(.system(size: 13, weight: .semibold))
                .frame(minHeight: 44)
                .accessibilityIdentifier("addHome_reviewAddedDetails")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("addHome_addedDetails")
    }
}

// MARK: - Step 4: Review

private struct ReviewStep: View {
    @Bindable var viewModel: AddHomeWizardViewModel

    var body: some View {
        // A big screen: what will be saved, and the Home on its map beside it.
        WideColumns {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                HeadlineBlock("Review and submit")
                SubcopyBlock("Make sure everything below looks right before submitting.")
                if viewModel.lateDetailsAdded, !viewModel.isClaimingExistingHome {
                    AddedDetailsLine { viewModel.reviewAddedDetails() }
                }
            }
            .placeColumn(.leading, order: 0)
            ReviewSummaryBlock(summaryRows)
                .padding(.top, Spacing.s5)
                .placeColumn(.leading, order: 1)
            SubcopyBlock(viewModel.isClaimingExistingHome
                ? "Submitting saves a residency request. It does not request mail or grant household access."
                : "Saving starts your private Home setup. Residency and ownership require verification.")
                .padding(.top, Spacing.s5)
                .placeColumn(.leading, order: 2)
            if let address = viewModel.geocodedAddress, address.latitude != nil, address.longitude != nil {
                AddHomeCheckedMap(address: address, isChecking: false)
                    .placeColumn(.trailing, order: 3)
            }
        }
        .accessibilityElement(children: .contain)
    }

    /// Review the requested address, role and optional setup before saving.
    /// Creation cannot establish primary-Home eligibility or verified membership.
    private var summaryRows: [ReviewSummaryRow] {
        var rows: [ReviewSummaryRow] = [
            ReviewSummaryRow(
                label: "Address",
                value: composedAddress(viewModel.form.address)
            ),
            ReviewSummaryRow(
                label: "Role",
                value: viewModel.form.role?.label ?? "—"
            )
        ]
        guard !viewModel.isClaimingExistingHome else { return rows }
        let details = viewModel.form.details
        let nickname = details.nickname.trimmingCharacters(in: .whitespacesAndNewlines)
        if !nickname.isEmpty {
            rows.append(ReviewSummaryRow(label: "Nickname", value: nickname))
        }
        rows.append(ReviewSummaryRow(label: "Home type", value: details.homeType.label))
        if let size = bedBathSummary(details) {
            rows.append(ReviewSummaryRow(label: "Size", value: size))
        }
        if !details.sqFt.isEmpty {
            rows.append(ReviewSummaryRow(label: "Home size", value: "\(Self.grouped(details.sqFt)) sq ft"))
        }
        if !details.lotSqFt.isEmpty {
            rows.append(ReviewSummaryRow(label: "Lot size", value: "\(Self.grouped(details.lotSqFt)) sq ft"))
        }
        if !details.yearBuilt.isEmpty {
            rows.append(ReviewSummaryRow(label: "Year built", value: details.yearBuilt))
        }
        let secretCount = viewModel.accessItems.filter(\.isComplete).count
        if secretCount > 0 {
            rows.append(ReviewSummaryRow(
                label: "Networks & codes",
                value: secretCount == 1 ? "1 entry" : "\(secretCount) entries"
            ))
        }
        return rows
    }

    private func bedBathSummary(_ details: AddHomeDetailsFields) -> String? {
        var parts: [String] = []
        if !details.bedrooms.isEmpty { parts.append("\(details.bedrooms) bd") }
        if !details.bathrooms.isEmpty { parts.append("\(details.bathrooms) ba") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// "45000" → "45,000"; text that isn't a whole number shows as typed.
    private static func grouped(_ typed: String) -> String {
        Int(typed.trimmingCharacters(in: .whitespaces)).map { $0.formatted() } ?? typed
    }

    private func composedAddress(_ fields: AddHomeAddressFields) -> String {
        var parts: [String] = [fields.street]
        if !fields.unit.isEmpty { parts.append(fields.unit) }
        parts.append(fields.city)
        parts.append("\(fields.state) \(fields.zipCode)")
        return parts.joined(separator: ", ")
    }
}

// MARK: - Step 5: Success

private struct SuccessStep: View {
    /// Finishing opens Your Place for the new Home rather than My homes.
    let opensYourPlace: Bool

    var body: some View {
        // Re-use the T3.6 Status / Waiting screen so the home-added
        // terminal shares its chrome with the claim-submitted and
        // check-your-email frames.
        // Dock-less body — `WizardShell` owns the sticky CTA dock here, so the
        // full `StatusWaitingView` would render a second stacked pair. Mirrors
        // Android's `AddHomeWizardScreen` using `StatusWaitingBody`.
        StatusWaitingBodyView(
            content: .claimSubmitted(homeName: nil)
                .withHeadline("Home added")
                .withSubcopy(opensYourPlace
                    ? "Open Your Place to see your Home and its verification options."
                    : "Open My Homes to see current setup and verification options.")
        )
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private extension StatusWaitingContent {
    func withHeadline(_ headline: String) -> StatusWaitingContent {
        StatusWaitingContent(
            halo: halo,
            headline: headline,
            subcopy: subcopy,
            bodyEmphasis: bodyEmphasis,
            addressChip: addressChip,
            statusPill: statusPill,
            timeline: timeline,
            currentStageId: currentStageId,
            actionCards: actionCards,
            explainerBullets: explainerBullets,
            actionStack: actionStack,
            footnote: footnote,
            primaryCta: primaryCta,
            secondaryCta: secondaryCta
        )
    }

    func withSubcopy(_ subcopy: String) -> StatusWaitingContent {
        StatusWaitingContent(
            halo: halo,
            headline: headline,
            subcopy: subcopy,
            bodyEmphasis: bodyEmphasis,
            addressChip: addressChip,
            statusPill: statusPill,
            timeline: timeline,
            currentStageId: currentStageId,
            actionCards: actionCards,
            explainerBullets: explainerBullets,
            actionStack: actionStack,
            footnote: footnote,
            primaryCta: primaryCta,
            secondaryCta: secondaryCta
        )
    }
}

private struct AddressVerdictRow: View {
    let check: CheckAddressResponse

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(verdictIcon, size: 20, color: verdictColor)
            VStack(alignment: .leading, spacing: 2) {
                Text(verdictHeadline)
                    .pantopusTextStyle(.body)
                    .foregroundStyle(Theme.Color.appText)
                Text(verdictSubcopy)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer()
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurfaceMuted)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(verdictHeadline). \(verdictSubcopy)")
    }

    private var verdictIcon: PantopusIcon {
        check.exists ? .alertCircle : .checkCircle
    }

    private var verdictColor: Color {
        check.exists ? Theme.Color.warning : Theme.Color.success
    }

    private var verdictHeadline: String {
        check.exists
            ? "Already on Pantopus"
            : "Ready for Home setup"
    }

    private var verdictSubcopy: String {
        if check.exists {
            return "This address has a Home. Your role determines how to request access."
        }
        return "Continue to choose your role. This address check does not verify residency or ownership."
    }
}

private struct RoleRow: View {
    let role: AddHomeRole
    let isSelected: Bool
    /// The address has a Home already, so an owner proves it next, not later.
    let joinsExisting: Bool
    let onTap: () -> Void
    @Environment(\.wideColumnsSplit) private var isBeside

    /// What the role means, where the roles have a side of their own.
    private var detail: String {
        if role == .owner, joinsExisting { return "You confirm ownership with a document next." }
        return AddHomeShortRoleStep.detail(role)
    }

    var body: some View {
        Button(action: onTap) {
            HStack {
                ZStack {
                    Circle()
                        .stroke(
                            isSelected ? Theme.Color.primary600 : Theme.Color.appBorder,
                            lineWidth: 2
                        )
                        .frame(width: 22, height: 22)
                    if isSelected {
                        Circle().fill(Theme.Color.primary600).frame(width: 12, height: 12)
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(role.label)
                        .pantopusTextStyle(.body)
                        .foregroundStyle(Theme.Color.appText)
                    if isBeside {
                        Text(detail)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer()
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .stroke(
                        isSelected ? Theme.Color.primary600 : Theme.Color.appBorder,
                        lineWidth: isSelected ? 2 : 1
                    )
            )
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("addHome_role_\(role.rawValue)")
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }
}

private struct AddHomeErrorBanner: View {
    let message: String

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertCircle, size: 18, color: Theme.Color.error)
            Text(message)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.error)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.errorBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        // A line of text to read, not the window's whole width.
        .frame(maxWidth: 672, alignment: .leading)
        .accessibilityIdentifier("addHomeErrorBanner")
    }
}

#Preview {
    AddHomeWizardView {}
}
