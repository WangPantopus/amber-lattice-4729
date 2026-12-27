//
//  ClaimUploadStep.swift
//  Pantopus
//
//  Private manual document selection with an immutable upload retry identity.
//

import SwiftUI
import UniformTypeIdentifiers

/// Copy shared with the Android screen — keep both platforms word-for-word.
enum ClaimUploadCopy {
    static let statementPlaceholder =
        "Add a short statement to help the reviewer (e.g. how long you've owned, anyone else on title)…"
    static let encryptionFooter =
        "Private documents are visible to you and currently authorized claim reviewers."
}

/// One slot's display descriptor, assembled from the view model (or from
/// sample fixtures in snapshot tests).
struct ClaimUploadSlotModel: Identifiable, Equatable {
    let id: String
    let label: String
    let required: Bool
    let hint: String
    let state: UploadSlotState
}

// MARK: - Pure content (snapshot-testable)

/// The Evidence step body as a pure function of its state. `ClaimUploadStep`
/// builds this from the view model; snapshot tests render it from fixtures.
struct ClaimUploadStepContent: View {
    @ScaledMetric(relativeTo: .caption2) private var overlineSize = PantopusTextStyle.overline.size

    let homeLabel: String
    let slots: [ClaimUploadSlotModel]
    @Binding var statement: String
    var verificationType: ClaimVerificationType = .owner
    /// Document kinds the user must choose between. Empty for the owner
    /// variant, whose slots carry fixed `evidence_type`s.
    var documentOptions: [ClaimDocumentOption] = []
    var selectedDocumentType: String?
    var submitError: String?
    /// The files picked so far, shown under the step on a big screen too narrow for the wizard's own preview beside it.
    var pickedFiles: [ClaimSlotFile] = []
    /// Opens a slot's file over the whole screen.
    var onOpen: (ClaimEvidenceSlot) -> Void = { _ in }
    var onPick: (String) -> Void = { _ in }
    var onRemove: (String) -> Void = { _ in }
    var onSelectDocumentType: (String) -> Void = { _ in }

    /// The wizard shows the files beside the step already.
    @Environment(\.livePreviewIsShown) private var showsPreviewBeside

    private var attachedCount: Int {
        slots.filter(\.state.isAttached).count
    }

    private var isResidency: Bool {
        verificationType == .residency
    }

    var body: some View {
        // Where the step holds two columns: what to send on the left, the file picked and who sees it on the right. One
        // column (phones, narrow windows) keeps this order and spacing.
        WideColumns { columns }
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var columns: some View {
        ClaimHomeChip(label: homeLabel)
            .placeColumn(.leading, order: 0)
        HeadlineBlock(headline, subtitle: subtitle)
            .padding(.top, Spacing.s4)
            .placeColumn(.leading, order: 1)
        InfoBanner(text: infoText)
            .padding(.top, Spacing.s4)
            .placeColumn(.leading, order: 2)
        if !documentOptions.isEmpty {
            documentTypes
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 3)
        }
        if documentOptions.isEmpty || selectedDocumentType != nil {
            uploadSlots
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 4)
        }
        Text("Documents stay pending until a reviewer inspects them. Claim approval is a separate decision.")
            .font(.footnote)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Spacing.s4)
            .placeColumn(.trailing, order: 5, trimsTop: Spacing.s4)
        // Above the picked file's page, which is tall: what went wrong stays near the file and the button.
        if let submitError {
            ClaimUploadErrorBanner(message: submitError)
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 6, trimsTop: Spacing.s4)
        }
        if WideLayout.isBigScreen, !showsPreviewBeside {
            ForEach(Array(pickedFiles.enumerated()), id: \.element.id) { index, picked in
                ClaimFilePreview(file: picked.file) { onOpen(picked.slot) }
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 7 + index, trimsTop: Spacing.s4)
            }
        }
        EncryptionFooter()
            .padding(.top, Spacing.s4)
            .placeColumn(.trailing, order: 20, trimsTop: Spacing.s4)
    }

    private var documentTypes: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("1. Select document type", style: .overline, font: .system(size: overlineSize, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            ClaimDocumentTypePicker(
                options: documentOptions,
                selected: selectedDocumentType,
                onSelect: onSelectDocumentType
            )
        }
    }

    private var uploadSlots: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(uploadSectionLabel, style: .overline, font: .system(size: overlineSize, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            ForEach(slots) { slot in
                UploadSlot(
                    id: slot.id,
                    label: slot.label,
                    required: slot.required,
                    hint: slot.hint,
                    state: slot.state,
                    onPick: { onPick(slot.id) },
                    onRemove: { onRemove(slot.id) }
                )
            }
        }
    }

    private var headline: String {
        isResidency ? "Verify you live here" : "Upload your evidence"
    }

    private var subtitle: String {
        if isResidency {
            return "Upload a document that proves you live at \(homeLabel). " +
                "Your access will be limited until verified."
        }
        return "Upload a property document for \(homeLabel). A reviewer must inspect it before deciding your claim."
    }

    /// Copy lifted from RN's info banner (`evidence.tsx:283-289`).
    private var infoText: String {
        if isResidency {
            return "For residency verification, please upload a lease agreement, utility bill " +
                "(electric, gas, water, internet), or similar document showing your name at this address."
        }
        return "For ownership verification, please upload a deed, closing disclosure, or property " +
            "tax statement. Utility bills and leases can only be used for residency verification."
    }

    private var uploadSectionLabel: String {
        let heading = documentOptions.isEmpty ? "Documents" : "2. Upload your document"
        // Multi-slot variants (owner: ID + ownership proof) keep the
        // attached-count readout; the single-slot residency variant
        // matches RN's plain "2. Upload your document".
        guard slots.count > 1 else { return heading }
        return "\(heading) · \(attachedCount) of \(slots.count) attached"
    }
}

// MARK: - Info banner

private struct InfoBanner: View {
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.info, size: 18, color: Theme.Color.primaryInk)
            Text(text)
                .scaledFont(12.5)
                .foregroundStyle(Theme.Color.primaryInkStrong)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.primary50)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("claimOwnership_infoBanner")
    }
}

// MARK: - View-model-bound step

struct ClaimUploadStep: View {
    @Bindable var viewModel: ClaimOwnershipWizardViewModel
    /// Opens a slot's file over the whole screen.
    let onOpenFile: (ClaimEvidenceSlot) -> Void
    @State private var pickerSlot: ClaimEvidenceSlot?
    @State private var showPicker = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            // Residency opens on this step: a failed load shows on top, above the form it disables.
            if let loadError = viewModel.startLoadError {
                ClaimUploadErrorBanner(message: loadError)
                if viewModel.canRetryLoad {
                    ClaimRetryLoadButton { viewModel.retryLoad() }
                }
            }
            if let waitWords = viewModel.waitWords {
                InfoBanner(text: waitWords)
                    .accessibilityIdentifier("claimUpload.waits")
            }
            if viewModel.needsUploadRecovery {
                Text("This file may already be saved. Retry the same upload, or open My claims to inspect and remove its private record.")
                Button { viewModel.manageSavedDocuments() } label: {
                    Text("Manage saved documents").pointerHighlight(outset: Spacing.s2)
                }
            }
            if viewModel.isBillCheck {
                BillCheckStep(viewModel: viewModel)
            } else {
                uploadContent
            }
        }
        .fileImporter(isPresented: $showPicker, allowedContentTypes: [.pdf, .plainText, .image]) { result in
            guard let slot = pickerSlot, viewModel.canPick else { return }
            defer { pickerSlot = nil }
            do { try viewModel.picked(slot, file: ClaimPickedFile.read(result.get())) } catch { viewModel.filePickFailed(error) }
        }
    }

    /// Today's upload: the document kind, its file and the statement.
    private var uploadContent: some View {
        ClaimUploadStepContent(
            homeLabel: viewModel.startContent.homeLabel,
            slots: viewModel.activeSlots.map(slotModel(for:)),
            statement: $viewModel.note,
            verificationType: viewModel.verificationType,
            documentOptions: viewModel.documentOptions,
            selectedDocumentType: viewModel.selectedDocumentType,
            submitError: viewModel.startLoadError == nil ? viewModel.submitError : nil,
            pickedFiles: viewModel.pickedFiles,
            onOpen: onOpenFile,
            onPick: { id in
                if viewModel.canPick, let slot = ClaimEvidenceSlot(rawValue: id) { pickerSlot = slot
                    showPicker = true
                }
            },
            onRemove: { id in
                if let slot = ClaimEvidenceSlot(rawValue: id) { viewModel.remove(slot) }
            },
            onSelectDocumentType: { viewModel.selectDocumentType($0) }
        )
        .disabled(!viewModel.canPick)
    }

    private func slotModel(for slot: ClaimEvidenceSlot) -> ClaimUploadSlotModel {
        // A chooser slot takes the label of the document kind the user
        // picked, so the tile reads "Utility Bill" rather than a generic
        // "Proof of residency".
        let pickedLabel = slot.documentOptions
            .first { $0.id == viewModel.selectedDocumentType }?
            .label
        return ClaimUploadSlotModel(
            id: slot.rawValue,
            label: pickedLabel ?? slot.title,
            required: true,
            hint: slot.acceptHint,
            state: viewState(for: slot)
        )
    }

    private func viewState(for slot: ClaimEvidenceSlot) -> UploadSlotState {
        switch viewModel.slots[slot] ?? .empty {
        case .empty:
            .empty
        case let .uploading(file, fraction):
            .uploading(file: displayFile(file), progress: fraction)
        // Nothing checks the document here, so no address verdict (same copy as Android).
        case let .picked(file):
            .pending(file: displayFile(file), detail: "Selected. Submit to save for review.")
        case let .uploaded(file, _):
            .pending(file: displayFile(file), detail: "Saved pending review. No access has been granted.")
        case let .failed(file, message):
            .pending(file: displayFile(file), detail: message)
        }
    }

    private func displayFile(_ file: ClaimPickedFile) -> UploadSlotFile {
        let isPDF = file.mimeType == "application/pdf"
            || file.filename.lowercased().hasSuffix(".pdf")
        return UploadSlotFile(
            name: file.filename,
            sizeLabel: formatClaimFileSize(file.sizeBytes),
            pageCount: nil,
            kind: isPDF ? .pdf : .image
        )
    }
}

// MARK: - Footer + error banner

private struct EncryptionFooter: View {
    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.lock, size: 12, color: Theme.Color.appTextSecondary)
            Text(ClaimUploadCopy.encryptionFooter)
                .scaledFont(11.5)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("claimOwnership_encryptionFooter")
    }
}

struct ClaimUploadErrorBanner: View {
    /// Where the wizard scrolls to when something went wrong.
    static let place = "claimUploadError"

    let message: String

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.alertCircle, size: 18, color: Theme.Color.error)
            Text(message)
                .scaledFont(12, weight: .regular)
                .foregroundStyle(Theme.Color.error)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.errorBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityIdentifier("claimOwnership_errorBanner")
        .id(Self.place)
    }
}

/// "Try again" after the wizard couldn't load its claim session or Home.
struct ClaimRetryLoadButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text("Try again").frame(minHeight: 44).contentShape(Rectangle()).pointerHighlightsWords()
        }
        .accessibilityIdentifier("claimOwnership_retryLoad")
    }
}

/// Human-readable file size, e.g. "1.4 MB" / "820 KB".
func formatClaimFileSize(_ bytes: Int) -> String {
    let mb = Double(bytes) / 1_048_576.0
    if mb >= 1 { return String(format: "%.1f MB", mb) }
    let kb = Double(bytes) / 1024.0
    return String(format: "%.0f KB", kb)
}
