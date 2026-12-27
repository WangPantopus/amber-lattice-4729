//
//  ClaimFilePreview.swift
//  Pantopus
//
//  The document just picked for a claim, beside the step on a big screen (an iPad window, the open iPhone Duo), so the
//  person sees that it is the right one and can be read before it is sent. Phones show the file's name and size alone,
//  as before.
//

import SwiftUI

/// A file picked for a claim, and the slot it is in.
struct ClaimSlotFile: Identifiable {
    let slot: ClaimEvidenceSlot
    let file: ClaimPickedFile

    var id: ClaimEvidenceSlot {
        slot
    }
}

extension ClaimOwnershipWizardViewModel {
    /// The files picked so far, in the slots' order.
    var pickedFiles: [ClaimSlotFile] {
        activeSlots.compactMap { slot in
            slots[slot]?.pickedFile.map { ClaimSlotFile(slot: slot, file: $0) }
        }
    }
}

struct ClaimFilePreview: View {
    let file: ClaimPickedFile
    /// It went with the claim: nothing to check any more.
    var isSent = false
    var tallest: CGFloat = 460
    /// Opens it over the whole screen.
    let onOpen: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text(isSent ? "The document you sent" : "Check that it's easy to read", style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
            PickedFilePage(
                data: file.data,
                mimeType: file.mimeType,
                filename: file.filename,
                unavailable: isSent ? "There's no preview of this file." : "There's no preview of this file. It can still be sent.",
                tallest: tallest,
                onOpen: onOpen
            )
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("claimOwnership_filePreview")
    }
}

/// What the wizard shows beside its step (`WizardShell.livePreview`): the home the claim is for, but while its document
/// is picked, when the document has the column; and the files picked, then sent.
struct ClaimBeside: View {
    let step: ClaimOwnershipStep
    let homeLabel: String
    /// False while the person asks a verified owner instead.
    let sendsDocument: Bool
    let files: [ClaimSlotFile]
    let onOpen: (ClaimEvidenceSlot) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            if step != .upload { home }
            // Sent, and left since: the file is no longer held, and there is nothing to pick.
            if sendsDocument, step != .success || !files.isEmpty {
                ClaimFilesBeside(files: files, isSent: step == .success, onOpen: onOpen)
            }
        }
    }

    private var home: some View {
        HStack(spacing: Spacing.s4) {
            Icon(.home, size: 26, color: Theme.Color.home)
                .frame(width: 56, height: 56)
                .background(Theme.Color.homeBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("Your claim is for", style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(homeLabel)
                    .scaledFont(18, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(Spacing.s4)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("claimOwnership_homeBeside")
    }
}

/// The files picked so far, each as large as the column holds; an empty page until one is.
struct ClaimFilesBeside: View {
    let files: [ClaimSlotFile]
    var isSent = false
    let onOpen: (ClaimEvidenceSlot) -> Void

    var body: some View {
        if files.isEmpty {
            VStack(spacing: Spacing.s3) {
                Icon(.fileText, size: 32, color: Theme.Color.appTextMuted)
                Text("Your document shows here once you pick it, so you can check that it's easy to read.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 260)
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Text("What it should show", style: .overline)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    ForEach(["Your name", "This Home's address", "All four corners of the page"], id: \.self) { line in
                        HStack(spacing: Spacing.s2) {
                            Icon(.check, size: 16, color: Theme.Color.success)
                            Text(line).scaledFont(14).foregroundStyle(Theme.Color.appText)
                        }
                    }
                }
                .padding(.top, Spacing.s3)
            }
            .padding(Spacing.s5)
            .frame(maxWidth: .infinity, minHeight: 420)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(Theme.Color.appBorderStrong, style: StrokeStyle(lineWidth: 1.5, dash: [6, 5]))
            )
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("claimOwnership_filePreviewEmpty")
        } else {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                ForEach(files) { picked in
                    ClaimFilePreview(
                        file: picked.file,
                        isSent: isSent,
                        tallest: 700
                    ) { onOpen(picked.slot) }
                }
            }
        }
    }
}
