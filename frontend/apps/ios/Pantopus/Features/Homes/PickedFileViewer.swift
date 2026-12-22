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

    @State private var document: PDFDocument?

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
            ZStack {
                if let document {
                    PickedFilePDF(document: document)
                        // Half folded like a book, an upright page is read on one side of the Duo's fold; a wide photo
                        // keeps the whole screen.
                        .besideFold(isUpright(document))
                        .accessibilityIdentifier("pickedFilePages")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(Theme.Color.appSurfaceSunken)
        .closesOnEscape("Done", perform: onClose)
        .task { document = await read() }
    }

    private func isUpright(_ document: PDFDocument) -> Bool {
        guard let page = document.page(at: 0) else { return true }
        let size = page.bounds(for: .cropBox).size
        return page.rotation % 180 == 0 ? size.height > size.width : size.width > size.height
    }

    /// A photo is read large enough for its small print, away from the main thread, and put on a page of one size, so how
    /// far it zooms doesn't depend on the camera.
    private func read() async -> PDFDocument? {
        if mimeType == "application/pdf" { return PDFDocument(data: data) }
        let photo = await Task.detached(priority: .userInitiated) { [data] in
            PrivateClaimImagePreview.decode(data, maximumPixelSize: 4000)
        }.value
        guard let photo else { return nil }
        let shrink = min(1, 1600 / max(photo.size.width, photo.size.height))
        let sheet = CGRect(x: 0, y: 0, width: photo.size.width * shrink, height: photo.size.height * shrink)
        guard let page = PDFPage(image: photo, options: [.mediaBox: NSValue(cgRect: sheet)]) else { return nil }
        let document = PDFDocument()
        document.insert(page, at: 0)
        return document
    }
}

/// The file in the system's own zooming page view; a photo is one page of it.
private struct PickedFilePDF: UIViewRepresentable {
    let document: PDFDocument

    /// A link on a page doesn't open: the file is here to be read, not to lead out of the claim.
    final class Links: NSObject, PDFViewDelegate {
        func pdfViewWillClick(onLink _: PDFView, with _: URL) {}
    }

    func makeCoordinator() -> Links {
        Links()
    }

    func makeUIView(context: Context) -> PDFView {
        let view = SteadyPDFView()
        view.backgroundColor = .clear
        view.delegate = context.coordinator
        view.document = document
        view.autoScales = true
        return view
    }

    func updateUIView(_: PDFView, context _: Context) {}
}
