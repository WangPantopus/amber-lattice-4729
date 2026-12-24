//
//  UploadDocumentPreview.swift
//  Pantopus
//
//  The document being uploaded, beside the form on a big screen (`FormShell.livePreview`): its first page and how it
//  will be filed, so the person can read the title's facts off the page while typing them.
//

import SwiftUI

struct UploadDocumentPreview: View {
    let viewModel: UploadDocumentFormViewModel
    /// Opens the document over the whole screen; the form holds that cover (`PickedFilePage.onOpen`).
    let onOpen: () -> Void

    var body: some View {
        HomeFormPreview(title: "Your document", identifier: "uploadDocumentPreview") {
            if let file = viewModel.pickedFile {
                if let data = file.data {
                    PickedFilePage(
                        data: data,
                        mimeType: file.mimeType,
                        filename: file.filename,
                        unavailable: "There's no preview of this file. It can still be uploaded.",
                        // A letter page as wide as the column, not a narrow one between two margins.
                        tallest: 640,
                        onOpen: onOpen
                    )
                }
                filing(file)
            } else {
                VStack(spacing: Spacing.s3) {
                    Icon(.fileText, size: 28, color: Theme.Color.appTextMuted)
                    Text("Choose a file and its first page shows here.")
                        .pantopusTextStyle(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity, minHeight: 300)
                .homeFormPreviewCard()
            }
        }
    }

    private func filing(_ file: PickedFile) -> some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            FileTypeTile(fileType: file.fileType)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(title.isEmpty ? "Document title" : title)
                    .pantopusTextStyle(.body)
                    .fontWeight(.semibold)
                    .foregroundStyle(title.isEmpty ? Theme.Color.appTextMuted : Theme.Color.appText)
                Text("\(viewModel.category.label) · \(viewModel.visibility.label)")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                if !viewModel.tags.isEmpty {
                    Text(viewModel.tags.joined(separator: " · "))
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            Spacer(minLength: Spacing.s0)
        }
        .homeFormPreviewCard()
        .accessibilityElement(children: .combine)
    }

    private var title: String {
        viewModel.titleField.value.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
