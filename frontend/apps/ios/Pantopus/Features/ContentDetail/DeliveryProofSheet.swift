//
//  DeliveryProofSheet.swift
//  Pantopus
//
//  §1B-4 — The sheet a helper marks their work done with. A photo is asked for, and
//  needed only where the poster wanted one. Presented over the A09.1 Task-V2 detail
//  (`GigDetailView`). Design: docs/design/new/Delivery Proof Sheet.html
//  + delivery-proof-frames.jsx. One sheet · two states: ENTRY (compose
//  the proof — optional photos and note) and SUBMITTED
//  ("Marked as done" recap with a "Back to task" CTA).
//
//  Submit roundtrip is owned by the host (`GigDetailViewModel`): each
//  photo is uploaded via `POST /api/files/upload`, then the resulting
//  URLs ride `POST /api/gigs/:gigId/mark-completed` with the note.
//

// swiftlint:disable file_length

import PhotosUI
import SwiftUI

// MARK: - Presentation contract

/// Presentation target for the Delivery Proof sheet. Carries the gig
/// identity the submit roundtrip needs plus the context line shown in
/// the SUBMITTED recap card.
public struct DeliveryProofTarget: Identifiable, Sendable, Hashable {
    public let id: String
    public let gigId: String
    public let gigTitle: String
    /// False on a $0 task: there is no payment to release.
    public let paid: Bool
    /// The poster asked for a photo of the finished work (`delivery_proof_required`).
    public let photoRequired: Bool

    public init(id: String, gigId: String, gigTitle: String, paid: Bool = true, photoRequired: Bool = false) {
        self.id = id
        self.gigId = gigId
        self.gigTitle = gigTitle
        self.paid = paid
        self.photoRequired = photoRequired
    }
}

/// One picked proof photo. The raw bytes are uploaded by the host; the
/// `id` keeps the grid stable across removals.
public struct DeliveryProofPhoto: Identifiable, Sendable, Hashable {
    public let id: String
    public let data: Data
    public let filename: String
    public let mimeType: String

    public init(id: String = UUID().uuidString, data: Data, filename: String, mimeType: String) {
        self.id = id
        self.data = data
        self.filename = filename
        self.mimeType = mimeType
    }
}

// MARK: - Sheet

/// Sheet-presented delivery-proof form. The host owns the upload +
/// mark-completed roundtrip via `onSubmit`; on success the sheet flips
/// to its SUBMITTED confirmation. `onDismiss` tears the sheet down (the
/// host has already refreshed the task by then).
@MainActor
public struct DeliveryProofSheetView: View {
    public typealias Submit = @MainActor ([DeliveryProofPhoto], String?) async -> Bool

    /// Backend caps `completion_photos` at 10; we surface a tidier grid.
    private static let maxPhotos = 6

    private let target: DeliveryProofTarget
    private let onSubmit: Submit
    private let onDismiss: @MainActor () -> Void
    /// The failed send's own reason, read after `onSubmit` reports failure.
    private let failureMessage: @MainActor () -> String?

    @State private var photos: [DeliveryProofPhoto] = []
    @State private var note: String = ""
    @State private var submitting = false
    @State private var submitted = false
    @State private var errorText: String?
    @State private var pickerItem: PhotosPickerItem?
    @State private var photoPickerPresented = false
    /// Dropped photos are still coming in; the proof waits for them.
    @State private var isLoadingDrop = false
    /// Library photos still coming in: a second one can be chosen while the first is on its way.
    @State private var picksLoading = 0
    @State private var submittedAt = Date()

    public init(
        target: DeliveryProofTarget,
        onSubmit: @escaping Submit,
        onDismiss: @escaping @MainActor () -> Void,
        failureMessage: @escaping @MainActor () -> String? = { nil }
    ) {
        self.target = target
        self.onSubmit = onSubmit
        self.onDismiss = onDismiss
        self.failureMessage = failureMessage
    }

    public var body: some View {
        Group {
            if submitted {
                submittedState
            } else {
                entryState
            }
        }
        .background(Theme.Color.appSurface)
        .presentationDetentsFittingContentOnIPad(submitted ? [.medium] : [.large], dragIndicator: .visible)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("deliveryProofSheet")
        .photosPicker(
            isPresented: $photoPickerPresented,
            selection: $pickerItem,
            matching: .images
        )
        .onChange(of: pickerItem) { _, newItem in
            handlePicked(newItem)
        }
        .acceptsDroppedPhotos(limit: photoRoom, enabled: photoRoom > 0, isLoading: $isLoadingDrop, perform: takeDropped)
        .sendsOnCommandReturn("Mark as Done", enabled: canSubmit && !submitted, isSending: submitting) {
            Task { await submit() }
        }
        // While it is being sent it stays, on a phone too: closed, the task would stay undelivered without a word.
        .keepsTypedWords(!closesFreely, isBusy: submitting)
        .closesOnEscape(enabled: closesFreely, perform: onDismiss)
    }

    /// Delivered, or no photo, no word and nothing on its way: Esc closes the sheet, and so does a tap beside it on a big
    /// screen.
    private var closesFreely: Bool {
        !submitting && (submitted || (photos.isEmpty && !isLoading && note.isEmpty))
    }

    // MARK: - State 1: ENTRY

    private var entryState: some View {
        VStack(spacing: 0) {
            entryHeader
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    photoProofSection
                    noteSection
                    trustLine
                    if let errorText, !errorText.isEmpty {
                        Text(errorText)
                            .pantopusTextStyle(.small)
                            .foregroundStyle(Theme.Color.error)
                            .accessibilityIdentifier("deliveryProof.error")
                    }
                }
                .padding(.horizontal, Spacing.s5)
                .padding(.top, Spacing.s4)
                .padding(.bottom, Spacing.s5)
            }
            submitButton
        }
    }

    private var entryHeader: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Mark as done")
                    .font(.system(size: 18, weight: .bold))
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(target.photoRequired
                    ? "The poster asked for a photo of the finished work."
                    : "Photos and a note help the poster confirm faster.")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: Spacing.s2)
            Button(action: onDismiss) {
                Icon(.x, size: 17, strokeWidth: 2.4, color: Theme.Color.appTextSecondary)
                    .frame(width: 30, height: 30)
                    .background(Circle().fill(Theme.Color.appSurfaceSunken))
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .disabled(submitting)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("deliveryProof.close")
        }
        .padding(.horizontal, Spacing.s5)
        .padding(.top, Spacing.s3)
    }

    private var photoProofSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            overline(target.photoRequired ? "Photo *" : "Photos (optional)")
            LazyVGrid(
                columns: WideLayout.gridColumns(phone: 3, minimum: 96, spacing: Spacing.s2),
                spacing: Spacing.s2
            ) {
                ForEach(photos) { photo in
                    photoThumb(photo)
                }
                if photos.count < Self.maxPhotos {
                    addTile
                }
            }
            Text("Show the finished work or the drop-off spot.\(target.photoRequired ? " At least one photo." : "")")
                .font(.system(size: 11))
                .italic()
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func photoThumb(_ photo: DeliveryProofPhoto) -> some View {
        ZStack(alignment: .topTrailing) {
            proofImage(photo)
                .frame(height: 96)
                .frame(maxWidth: .infinity)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            // Added-confirmation check badge (top-right).
            Icon(.check, size: 10, strokeWidth: 4, color: Theme.Color.appTextInverse)
                .frame(width: 20, height: 20)
                .background(Circle().fill(Theme.Color.successSolid))
                .overlay(Circle().stroke(Theme.Color.appTextInverse, lineWidth: 2))
                .padding(Spacing.s1)
            // Remove (bottom-right).
            VStack {
                Spacer()
                HStack {
                    Spacer()
                    Button {
                        remove(photo)
                    } label: {
                        Icon(.x, size: 12, strokeWidth: 2.6, color: Theme.Color.appTextInverse)
                            .frame(width: 22, height: 22)
                            .background(Circle().fill(Color.black.opacity(0.6)))
                            .pointerLift(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove photo")
                    .accessibilityIdentifier("deliveryProof.removePhoto")
                }
            }
            .padding(Spacing.s1)
        }
    }

    /// Decoded thumbnail when the bytes are an image, else the gradient
    /// placeholder the design renders.
    private func proofImage(_ photo: DeliveryProofPhoto) -> some View {
        Group {
            if let uiImage = UIImage(data: photo.data) {
                Image(uiImage: uiImage)
                    .resizable()
                    .scaledToFill()
            } else {
                ZStack {
                    LinearGradient(
                        colors: [Theme.Color.appBorderStrong, Theme.Color.appTextSecondary],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    Icon(.image, size: 26, strokeWidth: 1.8, color: Theme.Color.appTextInverse)
                }
            }
        }
    }

    private var addTile: some View {
        Button {
            photoPickerPresented = true
        } label: {
            VStack(spacing: Spacing.s1) {
                Icon(.camera, size: 22, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                Text("Add")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .frame(maxWidth: .infinity)
            .frame(height: 96)
            .background(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.appSurfaceMuted)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(Theme.Color.appBorderStrong, style: StrokeStyle(lineWidth: 1.5, dash: [5]))
            )
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Add photo")
        .accessibilityIdentifier("deliveryProof.photoUpload")
    }

    private var noteSection: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            overline("Note (optional)")
            TextField(
                "e.g. Left it by the side door as we agreed — thanks!",
                text: $note,
                axis: .vertical
            )
            .lineLimit(3...6)
            .font(Theme.Font.body)
            .foregroundStyle(Theme.Color.appText)
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s3)
            .frame(minHeight: 74, alignment: .topLeading)
            .typesInFieldOnTap()
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .accessibilityIdentifier("deliveryProof.note")
            Text("The poster reads this.")
                .font(.system(size: 11))
                .italic()
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private var trustLine: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.shieldCheck, size: 16, strokeWidth: 2.2, color: Theme.Color.primaryInkStrong)
            Text(target.paid
                ? "Once the poster confirms, your payment is held for 48 hours, then added to your wallet. If they don’t answer "
                + "or report a problem within three days, your work counts as confirmed."
                : "The poster confirms the task. If they don’t answer within three days, your work counts as confirmed.")
                .font(.system(size: 11.5))
                .foregroundStyle(Theme.Color.primaryInkStrong)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .fill(Theme.Color.primary50)
        )
    }

    private var submitButton: some View {
        Button {
            Task { await submit() }
        } label: {
            HStack(spacing: Spacing.s2) {
                if submitting {
                    ProgressView().tint(Theme.Color.appTextInverse)
                } else {
                    Text("Mark as done")
                        .font(.system(size: 15.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                    Icon(.checkCheck, size: 18, strokeWidth: 2.6, color: Theme.Color.appTextInverse)
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: 50)
            .background(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(canSubmit ? Theme.Color.primarySolid : Theme.Color.primary200)
            )
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .disabled(!canSubmit || submitting)
        .padding(.horizontal, Spacing.s5)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s5)
        .accessibilityIdentifier("deliveryProof.submit")
    }
}

// MARK: - State 2: SUBMITTED + helpers

extension DeliveryProofSheetView {
    private var submittedState: some View {
        VStack(spacing: 0) {
            VStack(spacing: Spacing.s4) {
                Icon(.check, size: 36, strokeWidth: 3, color: Theme.Color.success)
                    .frame(width: 78, height: 78)
                    .background(Circle().fill(Theme.Color.successBg))
                    .overlay(Circle().stroke(Theme.Color.success.opacity(0.06), lineWidth: 8))
                    .padding(.top, Spacing.s5)

                VStack(spacing: Spacing.s2) {
                    Text("Marked as done")
                        .font(.system(size: 22, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                        .accessibilityAddTraits(.isHeader)
                    // The poster's confirmation captures the payment; the helper's share then waits out the
                    // 48-hour hold before it reaches the wallet (stripeService COOLING_OFF_MS).
                    Text(target.paid
                        ? "We’ve let the poster know. Once they confirm, your payment is held for 48 hours, then added to your wallet."
                        : "We’ve let the poster know. They look at it and confirm the task.")
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, Spacing.s4)

                if !photos.isEmpty || !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    recapCard
                        .padding(.horizontal, Spacing.s5)
                }
            }

            Spacer(minLength: Spacing.s5)

            Button(action: onDismiss) {
                HStack(spacing: Spacing.s2) {
                    Text("Back to task")
                        .font(.system(size: 15.5, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                    Icon(.arrowRight, size: 18, strokeWidth: 2.6, color: Theme.Color.appTextInverse)
                }
                .frame(maxWidth: .infinity)
                .frame(height: 50)
                .background(
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .fill(Theme.Color.primarySolid)
                )
                .pointerLift(cornerRadius: Radii.md)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, Spacing.s5)
            .padding(.bottom, Spacing.s5)
            .accessibilityIdentifier("deliveryProof.backToTask")
        }
        .padding(.top, Spacing.s2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("deliveryProof.submittedView")
    }

    private var recapCard: some View {
        HStack(spacing: Spacing.s3) {
            ZStack {
                LinearGradient(
                    colors: [Theme.Color.appBorderStrong, Theme.Color.appTextSecondary],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                Icon(.image, size: 18, color: Theme.Color.appTextInverse)
            }
            .frame(width: 46, height: 46)
            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))

            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(recapTitle)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                Text(recapTimestamp)
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer(minLength: Spacing.s2)
            Icon(.checkCheck, size: 18, strokeWidth: 2.2, color: Theme.Color.success)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .fill(Theme.Color.appSurfaceMuted)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    // MARK: - Helpers

    private func overline(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 11, weight: .bold))
            .tracking(0.8)
            .textCase(.uppercase)
            .foregroundStyle(Theme.Color.appTextMuted)
    }

    private var canSubmit: Bool {
        (!photos.isEmpty || !target.photoRequired) && !isLoading
    }

    /// A photo chosen or dropped is still coming in.
    private var isLoading: Bool {
        picksLoading > 0 || isLoadingDrop
    }

    /// How many more photos it takes; none while it is sent, or once it was.
    private var photoRoom: Int {
        submitting || submitted ? 0 : max(0, Self.maxPhotos - photos.count)
    }

    private var recapTitle: String {
        let count = photos.count
        let photoLabel = "\(count) photo\(count == 1 ? "" : "s")"
        let trimmedNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let sent = [count > 0 ? photoLabel : nil, trimmedNote.isEmpty ? nil : "a note"].compactMap { $0 }
        return "Sent: \(sent.joined(separator: " and "))"
    }

    private var recapTimestamp: String {
        let formatter = DateFormatter()
        formatter.dateFormat = "h:mm a"
        return "Today at \(formatter.string(from: submittedAt))"
    }

    private func remove(_ photo: DeliveryProofPhoto) {
        photos.removeAll { $0.id == photo.id }
    }

    private func handlePicked(_ newItem: PhotosPickerItem?) {
        guard let newItem else { return }
        picksLoading += 1
        Task {
            if let data = try? await newItem.loadTransferable(type: Data.self), !data.isEmpty, photoRoom > 0 {
                let file = MultipartFile.photo(data, name: "proof-\(UUID().uuidString.prefix(6))")
                photos.append(DeliveryProofPhoto(data: data, filename: file.filename, mimeType: file.mimeType))
            }
            picksLoading -= 1
            pickerItem = nil
        }
    }

    /// Photos dragged in from another app beside it.
    private func takeDropped(_ dropped: [DroppedPhoto]) {
        guard !submitting, !submitted else { return }
        for photo in dropped.prefix(photoRoom) {
            let filename = "proof-\(UUID().uuidString.prefix(6)).\(photo.fileExtension)"
            photos.append(DeliveryProofPhoto(data: photo.data, filename: filename, mimeType: photo.mimeType))
        }
    }

    private func submit() async {
        guard canSubmit, !submitting else { return }
        submitting = true
        errorText = nil
        defer { submitting = false }
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let ok = await onSubmit(photos, trimmed.isEmpty ? nil : trimmed)
        if ok {
            submittedAt = Date()
            withAnimation { submitted = true }
        } else {
            errorText = failureMessage() ?? "That didn't go out. Check your connection and try again."
        }
    }
}

#Preview {
    Color.black.opacity(0.3)
        .sheet(isPresented: .constant(true)) {
            DeliveryProofSheetView(
                target: DeliveryProofTarget(id: "g1", gigId: "g1", gigTitle: "Move a mattress"),
                onSubmit: { _, _ in true },
                onDismiss: {}
            )
        }
}
