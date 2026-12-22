//
//  PickedFileViewer.swift
//  Pantopus
//
//  A picked file over the whole screen, opened from its page beside the step on a big screen: every page of a PDF, or
//  the photo, pinched or double-tapped larger to check that the words can be read. Drawn from memory; the file is
//  private and isn't written anywhere.
//

import PDFKit
import SwiftUI
import UIKit

struct PickedFileViewer: View {
    let data: Data
    let mimeType: String?
    let filename: String
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            HStack(spacing: Spacing.s3) {
                Text(filename)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                Button("Done", action: onClose)
                    .fontWeight(.semibold)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
                    .accessibilityIdentifier("pickedFileDone")
            }
            .padding(.horizontal, Spacing.s4)
            .frame(minHeight: 52)
            .background(Theme.Color.appSurface)
            Divider().background(Theme.Color.appBorderSubtle)
            PickedFilePDF(data: data, mimeType: mimeType)
                .accessibilityIdentifier("pickedFilePages")
        }
        .background(Theme.Color.appSurfaceSunken)
        .closesOnEscape("Done", perform: onClose)
    }
}

/// The file in the system's own zooming page view; a photo is one page of it.
private struct PickedFilePDF: UIViewRepresentable {
    let data: Data
    let mimeType: String?

    func makeUIView(context _: Context) -> PDFView {
        let view = PDFView()
        view.backgroundColor = .clear
        view.document = document
        view.autoScales = true
        return view
    }

    func updateUIView(_: PDFView, context _: Context) {}

    private var document: PDFDocument? {
        if mimeType == "application/pdf" { return PDFDocument(data: data) }
        guard let image = PrivateClaimImagePreview.decode(data), let page = PDFPage(image: image) else { return nil }
        let document = PDFDocument()
        document.insert(page, at: 0)
        return document
    }
}
