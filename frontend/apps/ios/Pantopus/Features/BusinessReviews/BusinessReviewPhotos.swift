//
//  BusinessReviewPhotos.swift
//  Pantopus
//
//  Photos on a review of a business: picking up to five while writing it, and
//  seeing them under it on the page and in the full list.
//

import PhotosUI
import SwiftUI

/// A photo picked for a review. Its bytes are made once and sent as they are, so one sent twice is still one photo.
struct ReviewPhoto: Identifiable {
    let id = UUID()
    let jpeg: Data
    let image: UIImage

    /// Smaller, and without where it was taken. Nil when it isn't a picture.
    @MainActor
    init?(picked: Data) async {
        let made = await Task.detached(priority: .userInitiated) { ListingPhotoProcessor.uploadData(from: picked) }.value
        guard let made, let image = UIImage(data: made) else { return nil }
        jpeg = made
        self.image = image
    }
}

struct ReviewPhotoPicker: View {
    @Bindable var model: BusinessReviewModel

    @State private var isPicking = false
    @State private var picked: [PhotosPickerItem] = []

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !model.photos.isEmpty, WideLayout.isBigScreen {
                tiles
            } else if !model.photos.isEmpty {
                ScrollView(.horizontal) {
                    HStack(spacing: Spacing.s3) {
                        ForEach(Array(model.photos.enumerated()), id: \.element.id) { index, photo in
                            thumbnail(photo, number: index + 1)
                        }
                    }
                    .padding(.top, Spacing.s2)
                    .padding(.trailing, Spacing.s2)
                }
                .scrollIndicators(.hidden)
            }
            if model.photoRoom > 0, model.photos.isEmpty || !WideLayout.isBigScreen {
                QuoteAddChip(label: addLabel, spoken: "Add photos", identifier: "reviewSheet.addPhotos") { isPicking = true }
                    .disabled(model.isReadingPhotos)
            }
        }
        .photosPicker(
            isPresented: $isPicking,
            selection: $picked,
            maxSelectionCount: max(1, model.photoRoom),
            selectionBehavior: .ordered,
            matching: .images
        )
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            Task { await add(items) }
        }
    }

    private var addLabel: String {
        model.isReadingPhotos ? "Adding…" : "Photos"
    }

    /// On a big screen the photos fill the card's width, the next one's place after the last.
    private var tiles: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: Spacing.s3)], spacing: Spacing.s3) {
            ForEach(Array(model.photos.enumerated()), id: \.element.id) { index, photo in
                square
                    .overlay { Image(uiImage: photo.image).resizable().scaledToFill() }
                    .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                    .accessibilityElement()
                    .accessibilityAddTraits(.isImage)
                    .accessibilityLabel("Photo \(index + 1) of \(model.photos.count)")
                    .overlay(alignment: .topTrailing) { removeButton(photo, number: index + 1).padding(Spacing.s2) }
            }
            if model.photoRoom > 0 {
                Button { isPicking = true } label: {
                    square
                        .overlay {
                            VStack(spacing: Spacing.s1) {
                                Icon(.plus, size: 20, strokeWidth: 2.4, color: Theme.Color.business)
                                Text(addLabel)
                                    .scaledFont(14, weight: .semibold)
                                    .foregroundStyle(Theme.Color.business)
                            }
                        }
                        .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                        .pointerCardHover(cornerRadius: Radii.lg)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(model.isReadingPhotos)
                .accessibilityLabel("Add photos")
                .accessibilityIdentifier("reviewSheet.addPhotos")
            }
        }
    }

    /// As wide as its column, and as tall.
    private var square: some View {
        Color.clear.aspectRatio(1, contentMode: .fit)
    }

    private func add(_ items: [PhotosPickerItem]) async {
        await model.addPhotos(of: items.count) {
            var photos: [ReviewPhoto] = []
            for item in items {
                guard let data = try? await item.loadTransferable(type: Data.self),
                      let photo = await ReviewPhoto(picked: data) else { continue }
                photos.append(photo)
            }
            return photos
        }
    }

    private func thumbnail(_ photo: ReviewPhoto, number: Int) -> some View {
        Image(uiImage: photo.image)
            .resizable()
            .scaledToFill()
            .frame(width: 76, height: 76)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityLabel("Photo \(number) of \(model.photos.count)")
            .overlay(alignment: .topTrailing) { removeButton(photo, number: number).offset(x: 8, y: -8) }
    }

    private func removeButton(_ photo: ReviewPhoto, number: Int) -> some View {
        Button { model.removePhoto(photo.id) } label: {
            Icon(.x, size: 13, strokeWidth: 2.6, color: Theme.Color.appSurface)
                .frame(width: 24, height: 24)
                .background(Theme.Color.appText, in: Circle())
                .pointerLift(cornerRadius: Radii.pill)
                .hitArea(horizontal: 10, vertical: 10)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Remove photo \(number)")
        .accessibilityIdentifier("reviewSheet.removePhoto.\(number)")
    }
}

/// The photos on a posted review; a tap opens them full screen.
struct ReviewPhotoRow: View {
    let photos: [PostMediaItem]
    let reviewerName: String

    private struct Opened: Identifiable {
        let id: Int
    }

    @State private var opened: Opened?

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: Spacing.s2) {
                ForEach(Array(photos.enumerated()), id: \.element.id) { index, photo in
                    Button { opened = Opened(id: index) } label: {
                        CachedAsyncImage(url: photo.url, maxPixelSize: 320) { phase in
                            if let image = phase.image {
                                image.resizable().scaledToFill()
                            } else {
                                Theme.Color.appSurfaceSunken
                            }
                        }
                        .frame(width: 84, height: 84)
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .pointerLift(cornerRadius: Radii.md)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Photo \(index + 1) of \(photos.count) from \(reviewerName)")
                    .accessibilityIdentifier("businessProfile.review.photo.\(index + 1)")
                }
            }
        }
        .scrollIndicators(.hidden)
        .fullScreenCover(item: $opened) { opened in
            MediaViewerView(items: photos, startIndex: opened.id)
        }
    }
}
