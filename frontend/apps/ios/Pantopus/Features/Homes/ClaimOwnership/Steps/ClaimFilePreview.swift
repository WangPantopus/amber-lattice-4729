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
    var tallest: CGFloat = 460
    /// Opens it over the whole screen.
    let onOpen: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Check that it's easy to read", style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
            PickedFilePage(
                data: file.data,
                mimeType: file.mimeType,
                filename: file.filename,
                unavailable: "There's no preview of this file. It can still be sent.",
                tallest: tallest,
                onOpen: onOpen
            )
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("claimOwnership_filePreview")
    }
}

/// What the wizard shows beside the upload step (`WizardShell.livePreview`): the files picked so far, each as large as
/// the column holds; an empty page until one is.
struct ClaimFilesBeside: View {
    let files: [ClaimSlotFile]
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
                    ClaimFilePreview(file: picked.file, tallest: 700) { onOpen(picked.slot) }
                }
            }
        }
    }
}
