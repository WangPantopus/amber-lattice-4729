//
//  PickedFilePage.swift
//  Pantopus
//
//  A picked file as the person will see it: the photo, or a PDF's first page with "Page 1 of 12" under it. Beside the
//  claim's upload step and the document form on a big screen, so they see it is the right file before it is sent.
//

import PDFKit
import SwiftUI
import UIKit

struct PickedFilePage: View {
    let data: Data
    let mimeType: String?
    let filename: String
    /// Said in its place for a file that can't be drawn (a spreadsheet).
    let unavailable: String
    /// The tallest its page is drawn, whole.
    var tallest: CGFloat = 460
    /// A tap opens it over the whole screen (`PickedFileViewer`).
    var opens = false

    private struct Drawn {
        var image: UIImage?
        var pages = 0
    }

    /// The file is drawn once when it changes, away from the main thread, not each time a field is typed in.
    @State private var drawn: Drawn?
    @State private var showsWhole = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if opens, drawn?.image != nil {
                Button { showsWhole = true } label: {
                    page.pointerCardHover(cornerRadius: Radii.lg)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens it larger")
                .accessibilityIdentifier("pickedFileOpen")
            } else {
                page
            }
            if let drawn, drawn.pages > 1 {
                Text("Page 1 of \(drawn.pages)")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .fullScreenCover(isPresented: $showsWhole) {
            PickedFileViewer(data: data, mimeType: mimeType, filename: filename) { showsWhole = false }
        }
        .task(id: data) {
            drawn = nil
            let (data, mimeType) = (data, mimeType)
            let made = await Task.detached(priority: .userInitiated) { Self.draw(data, mimeType: mimeType) }.value
            guard !Task.isCancelled else { return }
            drawn = made
        }
    }

    @ViewBuilder private var page: some View {
        if let image = drawn?.image {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                // A tall page keeps to about a screenful, whole; a wide photo takes the column.
                .frame(maxWidth: .infinity, maxHeight: tallest)
                .padding(Spacing.s3)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
                .accessibilityLabel("Preview of \(filename)")
        } else if drawn == nil {
            Shimmer(height: 340, cornerRadius: Radii.lg)
        } else {
            Text(unavailable)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private nonisolated static func draw(_ data: Data, mimeType: String?) -> Drawn {
        if mimeType == "application/pdf" {
            guard let document = PDFDocument(data: data), let page = document.page(at: 0) else { return Drawn() }
            return Drawn(image: page.thumbnail(of: CGSize(width: 1200, height: 1600), for: .mediaBox), pages: document.pageCount)
        }
        return Drawn(image: PrivateClaimImagePreview.decode(data))
    }
}
