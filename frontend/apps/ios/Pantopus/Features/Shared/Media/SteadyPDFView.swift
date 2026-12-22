//
//  SteadyPDFView.swift
//  Pantopus
//
//  PDFKit's page view, which keeps the page being read when its size changes:
//  an iPad turned, an iPhone Duo folded, a window resized. PDFKit fits the
//  pages to the new width and leaves the reader at the document's end.
//

import PDFKit

final class SteadyPDFView: PDFView {
    /// The size the pages were last laid out for.
    private var laidOut: CGSize = .zero

    override func layoutSubviews() {
        // Read before the pages are fitted anew.
        let place = laidOut == .zero || laidOut == bounds.size ? nil : currentDestination
        super.layoutSubviews()
        laidOut = bounds.size
        guard let place, let page = place.page else { return }
        // The point alone, so the pages keep the scale that fits them now; after PDFKit's own fitting, which goes on until
        // the next turn of the run loop.
        let top = PDFDestination(page: page, at: place.point)
        DispatchQueue.main.async { [weak self] in self?.go(to: top) }
    }
}
