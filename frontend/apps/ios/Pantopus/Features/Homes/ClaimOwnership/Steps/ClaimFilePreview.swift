//
//  ClaimFilePreview.swift
//  Pantopus
//
//  The document just picked for a claim, beside the step on a big screen (an iPad window, the open iPhone Duo), so the
//  person sees that it is the right one and can be read before it is sent. The photo, or a PDF's first page. Phones
//  show the file's name and size alone, as before.
//

import PDFKit
import SwiftUI
import UIKit

struct ClaimFilePreview: View {
    let file: ClaimPickedFile

    private struct Drawn {
        var image: UIImage?
        var pages = 0
    }

    @State private var drawn: Drawn?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Check that it's easy to read", style: .overline)
                .foregroundStyle(Theme.Color.appTextSecondary)
            page
            if let drawn, drawn.pages > 1 {
                Text("Page 1 of \(drawn.pages)")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: file) {
            drawn = nil
            let file = file
            let made = await Task.detached(priority: .userInitiated) { Self.draw(file) }.value
            guard !Task.isCancelled else { return }
            drawn = made
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("claimOwnership_filePreview")
    }

    @ViewBuilder private var page: some View {
        if let image = drawn?.image {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                // A tall page keeps to about a screenful, whole; a wide photo takes the column.
                .frame(maxWidth: .infinity, maxHeight: 460)
                .padding(Spacing.s3)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
                .accessibilityLabel("Preview of \(file.filename)")
        } else if drawn == nil {
            Shimmer(height: 340, cornerRadius: Radii.lg)
        } else {
            Text("There's no preview of this file. It can still be sent.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private nonisolated static func draw(_ file: ClaimPickedFile) -> Drawn {
        if file.mimeType == "application/pdf" {
            guard let document = PDFDocument(data: file.data), let page = document.page(at: 0) else { return Drawn() }
            return Drawn(image: page.thumbnail(of: CGSize(width: 1200, height: 1600), for: .mediaBox), pages: document.pageCount)
        }
        return Drawn(image: PrivateClaimImagePreview.decode(file.data))
    }
}
