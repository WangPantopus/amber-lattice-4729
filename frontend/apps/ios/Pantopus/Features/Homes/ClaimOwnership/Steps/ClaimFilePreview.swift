//
//  ClaimFilePreview.swift
//  Pantopus
//
//  The document just picked for a claim, beside the step on a big screen (an iPad window, the open iPhone Duo), so the
//  person sees that it is the right one and can be read before it is sent. Phones show the file's name and size alone,
//  as before.
//

import SwiftUI

struct ClaimFilePreview: View {
    let file: ClaimPickedFile
    var tallest: CGFloat = 460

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
                opens: true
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
    let files: [ClaimPickedFile]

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
                ForEach(Array(files.enumerated()), id: \.offset) { _, file in
                    ClaimFilePreview(file: file, tallest: 700)
                }
            }
        }
    }
}
