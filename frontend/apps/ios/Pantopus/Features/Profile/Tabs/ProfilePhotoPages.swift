//
//  ProfilePhotoPages.swift
//  Pantopus
//
//  A person's portfolio and review photos as pages of the app's full-screen
//  viewer, on an iPad and the open iPhone Duo: all of them, from the one that
//  was tapped. A phone opens the one item in its sheet (`ProfileMediaViewer`).
//

import Foundation
import UniformTypeIdentifiers

extension ProfilePieceViewing {
    /// The portfolio in the order it is listed, open at `item`. Nil where the viewer can't show that item (a Word file,
    /// one with no file): it opens as on a phone, which says so.
    static func portfolio(_ items: [PortfolioItem], from item: PortfolioItem) -> ProfilePieceViewing? {
        let pages = items.compactMap { item in
            PostMediaItem(profileFile: item.fullURL ?? item.imageURL, preview: item.imageURL, id: item.id, kind: item.kind)
        }
        guard let start = pages.firstIndex(where: { $0.id == item.id }) else { return nil }
        return ProfilePieceViewing(items: pages, start: start)
    }

    /// A video or a document, not a picture.
    static func isFile(_ item: PortfolioItem) -> Bool {
        guard let kind = portfolio([item], from: item)?.items.first?.kind else { return false }
        return kind == .video || kind == .document
    }

    /// The photos of every review in the list, open at one of `review`'s.
    static func reviewPhotos(_ reviews: [ProfileGigReview], from review: ProfileGigReview, photo: URL) -> ProfilePieceViewing? {
        let pages = reviews.flatMap { review in
            review.mediaURLs.enumerated().compactMap { index, url in
                PostMediaItem(profileFile: url, preview: nil, id: "\(review.id)-\(index)", kind: .photo)
            }
        }
        guard let index = review.mediaURLs.firstIndex(of: photo),
              let start = pages.firstIndex(where: { $0.id == "\(review.id)-\(index)" }) else { return nil }
        return ProfilePieceViewing(items: pages, start: start)
    }
}

private extension PostMediaItem {
    /// A file as the viewer's page: a photo, a video or a PDF, by its name's ending, and by what the person filed it as
    /// where the name has none. Nil for anything else.
    init?(profileFile url: URL?, preview: URL?, id: String, kind: PortfolioItemKind) {
        guard let url else { return nil }
        let type = UTType(filenameExtension: url.pathExtension)
        let pageKind: PostMediaKind
        if let type, type.conforms(to: .image) {
            pageKind = .image
        } else if let type, type.conforms(to: .audiovisualContent) {
            pageKind = .video
        } else if let type, type.conforms(to: .pdf) {
            pageKind = .document
        } else if url.pathExtension.isEmpty, kind == .photo || kind == .video {
            pageKind = kind == .video ? .video : .image
        } else {
            return nil
        }
        // A video or a PDF without a picture of its own hands its own address on as one: the strip then shows its icon.
        self.init(id: id, kind: pageKind, url: url, thumbnailURL: preview == url ? nil : preview)
    }
}
