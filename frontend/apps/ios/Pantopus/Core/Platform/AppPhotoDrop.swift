//
//  AppPhotoDrop.swift
//  Pantopus
//
//  Photos dragged onto a composer or a chat from another app beside it on an
//  iPad (Photos, Files, Safari, Messages) or from another Pantopus window.
//  Still photos only: a video, or a Live Photo's motion, still goes through
//  the composer's own photo button. While a drag is over the composer it
//  shows a dashed outline that says "Drop photos to add", then "Adding
//  photos…" while they load, and says so if some couldn't be added. Phones
//  can drag between apps only in rare cases; where nothing is dragged
//  nothing changes.
//

import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// One photo dropped in: its bytes and their type. HEIC, JPEG, PNG and GIF arrive as they are; any other image (TIFF,
/// WebP, RAW, …) is turned into a JPEG, so every caller gets a type it already handles. At most 30 MB each, as the
/// composers' photo pickers allow.
struct DroppedPhoto: Transferable {
    let data: Data
    let contentType: UTType

    /// "image/heic", "image/jpeg", …, for an upload's content type.
    var mimeType: String {
        contentType.preferredMIMEType ?? "image/jpeg"
    }

    /// "heic", "jpg", …, for an upload's file name.
    var fileExtension: String {
        contentType.preferredFilenameExtension ?? "jpg"
    }

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .heic) { try DroppedPhoto(file: $0.file, contentType: .heic) }
        FileRepresentation(importedContentType: .jpeg) { try DroppedPhoto(file: $0.file, contentType: .jpeg) }
        FileRepresentation(importedContentType: .png) { try DroppedPhoto(file: $0.file, contentType: .png) }
        FileRepresentation(importedContentType: .gif) { try DroppedPhoto(file: $0.file, contentType: .gif) }
        FileRepresentation(importedContentType: .image) { received in
            let original = try boundedData(at: received.file)
            guard let image = UIImage(data: original), let jpeg = image.jpegData(compressionQuality: 0.9) else {
                throw URLError(.cannotDecodeContentData)
            }
            return DroppedPhoto(data: jpeg, contentType: .jpeg)
        }
    }

    private init(data: Data, contentType: UTType) {
        self.data = data
        self.contentType = contentType
    }

    private init(file: URL, contentType: UTType) throws {
        try self.init(data: Self.boundedData(at: file), contentType: contentType)
    }

    private static func boundedData(at url: URL) throws -> Data {
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size > 0, size <= 30 * 1024 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
        return try Data(contentsOf: url)
    }
}

extension View {
    /// Photos dropped here, at most `limit` per drop (1 for an avatar or a logo), in the order they were dragged. Pass
    /// what the composer does with a picked photo. `enabled: false` (a full composer, a closed chat) doesn't take
    /// drops at all. `cornerRadius` is the outline's (`Radii.pill` on a round avatar).
    ///
    /// Put it on the whole composer, around its text box: a drop right on a text box is the text box's own (it
    /// takes text and links). Nothing arrives if the screen closes or the account changes while photos load.
    ///
    /// `isLoading` is true from a drop until its photos have been handed over or couldn't be read, for a button that has
    /// to wait for them (Send, "Seal it"). If `perform` works on the photos first (makes them smaller, reads them), the
    /// button has to wait for that too. One flag for each place that takes drops.
    func acceptsDroppedPhotos(
        limit: Int,
        enabled: Bool = true,
        cornerRadius: CGFloat = Radii.lg,
        isLoading: Binding<Bool>? = nil,
        perform: @escaping @MainActor ([DroppedPhoto]) -> Void
    ) -> some View {
        modifier(AcceptsDroppedPhotos(
            limit: limit,
            enabled: enabled,
            cornerRadius: cornerRadius,
            isLoading: isLoading,
            perform: perform
        ))
    }
}

private struct AcceptsDroppedPhotos: ViewModifier {
    let limit: Int
    let enabled: Bool
    let cornerRadius: CGFloat
    let isLoading: Binding<Bool>?
    let perform: @MainActor ([DroppedPhoto]) -> Void
    @State private var targeted = false
    @State private var loading = false
    @State private var failed = 0
    /// How many of a drop's photos went in, where more were dropped than fit.
    @State private var kept = 0
    @State private var life = DropTargetLife()

    func body(content: Content) -> some View {
        content
            .overlay {
                if loading || (targeted && enabled) {
                    PhotoDropOutline(title: loading ? "Adding photos…" : "Drop photos to add", cornerRadius: cornerRadius)
                        .allowsHitTesting(false)
                        .transition(.opacity)
                } else if let note {
                    PhotoDropNote(title: note)
                        .allowsHitTesting(false)
                        .transition(.opacity)
                }
            }
            .animation(.easeOut(duration: 0.15), value: targeted)
            .animation(.easeOut(duration: 0.15), value: loading)
            .animation(.easeOut(duration: 0.15), value: note)
            // While one drop loads, another isn't offered, so two drops can't overfill the composer.
            .onDrop(of: enabled && limit > 0 && !loading ? [.image] : [], isTargeted: $targeted) { providers in
                accept(providers)
            }
            .onAppear { life.isShown = true }
            .onDisappear { life.isShown = false }
            .task(id: note) {
                guard note != nil else { return }
                try? await Task.sleep(for: .seconds(2.5))
                guard !Task.isCancelled else { return }
                failed = 0
                kept = 0
            }
    }

    /// For a moment after a drop that didn't go in whole.
    private var note: String? {
        if failed > 0 { return failed == 1 ? "Couldn't add 1 photo" : "Couldn't add \(failed) photos" }
        guard kept > 0 else { return nil }
        return kept == 1 ? "Only the first photo fits" : "Only the first \(kept) photos fit"
    }

    /// Starts every photo's load inside the drop (where the system lets the app read what was dropped), all at once,
    /// and hands them over in drag order when the last one is in.
    private func accept(_ providers: [NSItemProvider]) -> Bool {
        let dropped = providers.filter { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }
        let images = Array(dropped.prefix(limit))
        guard !images.isEmpty else { return false }
        let fit = dropped.count > images.count ? images.count : 0
        loading = true
        isLoading?.wrappedValue = true
        failed = 0
        kept = 0
        let life = life
        let generation = AuthManager.shared.requestSessionGeneration
        let perform = perform
        let batch = DroppedPhotoBatch(count: images.count) { photos, missing in
            loading = false
            // Last: by then the photos are the composer's, so a button that waited sends them too.
            defer { isLoading?.wrappedValue = false }
            guard life.isShown, AuthManager.shared.requestSessionGeneration == generation else { return }
            if !photos.isEmpty { perform(photos) }
            failed = missing
            kept = fit
        }
        for (index, provider) in images.enumerated() {
            _ = provider.loadTransferable(type: DroppedPhoto.self) { result in
                let photo = try? result.get()
                Task { @MainActor in batch.receive(photo, at: index) }
            }
        }
        return true
    }
}

/// Whether the drop target is still on screen, read when its photos finish loading.
@MainActor
private final class DropTargetLife {
    var isShown = false
}

/// One drop's photos as they arrive, in any order, handed over in drag order once all are in.
@MainActor
private final class DroppedPhotoBatch {
    private var photos: [DroppedPhoto?]
    private var remaining: Int
    private let finish: @MainActor ([DroppedPhoto], Int) -> Void

    init(count: Int, finish: @escaping @MainActor ([DroppedPhoto], Int) -> Void) {
        photos = Array(repeating: nil, count: count)
        remaining = count
        self.finish = finish
    }

    func receive(_ photo: DroppedPhoto?, at index: Int) {
        photos[index] = photo
        remaining -= 1
        guard remaining == 0 else { return }
        let arrived = photos.compactMap { $0 }
        finish(arrived, photos.count - arrived.count)
    }
}

/// A dashed outline over the composer while photos are dragged over it or load. On a target too small for the words
/// (an avatar, a logo) it shows an icon instead.
private struct PhotoDropOutline: View {
    let title: String
    let cornerRadius: CGFloat

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .fill(Theme.Color.primary600.opacity(0.08))
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(Theme.Color.primary600, style: StrokeStyle(lineWidth: 2, dash: [7, 5]))
            ViewThatFits(in: .horizontal) {
                PhotoDropNote(title: title)
                Icon(.imagePlus, size: 20, color: Theme.Color.primary600)
            }
            .padding(Spacing.s2)
        }
        .accessibilityHidden(true)
    }
}

/// The outline's words in a capsule; alone, it says photos couldn't be added.
private struct PhotoDropNote: View {
    let title: String

    var body: some View {
        Text(title)
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.primary600)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.appBg, in: Capsule())
            .accessibilityHidden(true)
    }
}
