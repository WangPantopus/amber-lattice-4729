//
//  CrewDayPhotos.swift
//  Pantopus
//
//  Photos sent one at a time as they are picked or taken, and the ones already there, which open large.
//

import PhotosUI
import SwiftUI

@Observable
@MainActor
final class CrewDayPhotoTray {
    struct Photo: Identifiable, Equatable {
        let id = UUID()
        /// Where the server keeps it, once it went up.
        var path: String?
        var preview: UIImage?
        /// One sent earlier.
        var url: String?
    }

    let most: Int
    private let place: CrewDayPhotoPlace
    private(set) var photos: [Photo]
    private(set) var isSending = false
    var isReceiving = false
    private(set) var problem: String?

    init(place: CrewDayPhotoPlace, most: Int, kept: [CrewDayPhotoDTO] = []) {
        self.place = place
        self.most = most
        photos = kept.map { Photo(path: $0.path, url: $0.url) }
    }

    var paths: [String] {
        photos.compactMap(\.path)
    }

    var room: Int {
        max(0, most - photos.count)
    }

    var isBusy: Bool {
        isSending || isReceiving
    }

    /// Each picture small enough to send, up, and in the tray. Answers whether any went up.
    @discardableResult
    func add(_ count: Int, _ read: (Int) async -> Data?) async -> Bool {
        guard !isSending, count > 0 else { return false }
        isSending = true
        problem = nil
        defer { isSending = false }
        var added = false
        for index in 0..<min(count, room) {
            guard let data = await read(index), let jpeg = PlanPhotoPrep.jpeg(from: data), let preview = UIImage(data: jpeg) else {
                problem = "That picture couldn't be read."
                continue
            }
            let photo = Photo(preview: preview)
            photos.append(photo)
            do {
                let path = try await MultipartUploader.shared.uploadCrewDayPhoto(jpeg, to: place)
                if let at = photos.firstIndex(where: { $0.id == photo.id }) { photos[at].path = path }
                added = true
            } catch {
                photos.removeAll { $0.id == photo.id }
                problem = CrewDayErrors.message(error)
            }
        }
        return added
    }

    func remove(_ photo: Photo) {
        photos.removeAll { $0.id == photo.id }
    }
}

/// The pictures picked so far, each with its remove button, "Add photos", and the camera where there is one.
struct CrewDayPhotoPicker: View {
    let tray: CrewDayPhotoTray
    var label = "Add photos"
    /// The tray changed by the person's hand, once a photo is up or gone.
    var onChange: (@MainActor () -> Void)?
    @State private var picked: [PhotosPickerItem] = []
    @State private var takesPhoto = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !tray.photos.isEmpty {
                LazyVGrid(
                    columns: [GridItem(.adaptive(minimum: 92, maximum: 140), spacing: Spacing.s2)],
                    alignment: .leading,
                    spacing: Spacing.s2
                ) {
                    ForEach(Array(tray.photos.enumerated()), id: \.element.id) { index, photo in tile(photo, number: index + 1) }
                }
            }
            if tray.room > 0 {
                let isBusy = tray.isBusy
                let words = isBusy ? "Sending" : label
                HStack(spacing: Spacing.s2) {
                    PhotosPicker(selection: $picked, maxSelectionCount: tray.room, matching: .images) {
                        CrewDayIconLabel(title: words, icon: .imagePlus, isBusy: isBusy)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("crewDay.photos.add")
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        CrewDayIconButton(title: "Take one", icon: .camera) { takesPhoto = true }
                            .accessibilityIdentifier("crewDay.photos.camera")
                    }
                }
                .disabled(tray.isBusy)
            }
            CrewDayProblemNote(text: tray.problem)
        }
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            Task {
                let added = await tray.add(items.count) { try? await items[$0].loadTransferable(type: Data.self) }
                picked = []
                if added { onChange?() }
            }
        }
        .acceptsDroppedPhotos(
            limit: tray.room,
            enabled: !tray.isBusy,
            isLoading: Binding(get: { tray.isReceiving }, set: { tray.isReceiving = $0 })
        ) { dropped in
            Task { if await tray.add(dropped.count, { dropped[$0].data }) { onChange?() } }
        }
        .fullScreenCover(isPresented: $takesPhoto) {
            SystemCameraPicker(isPresented: $takesPhoto) { image in
                Task { if await tray.add(1, { _ in image.jpegData(compressionQuality: 0.9) }) { onChange?() } }
            }
            .ignoresSafeArea()
            .sheetLeavesScreenColumn()
        }
    }

    private func tile(_ photo: CrewDayPhotoTray.Photo, number: Int) -> some View {
        Color.clear
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                Group {
                    if let preview = photo.preview {
                        Image(uiImage: preview).resizable().scaledToFill()
                    } else {
                        CachedAsyncImage(url: photo.url.flatMap(URL.init(string:)), keepsOnDisk: false) {
                            $0.resizable().scaledToFill()
                        } placeholder: { Theme.Color.appSurfaceSunken }
                    }
                }
                .allowsHitTesting(false)
            }
            .overlay { if photo.path == nil { ProgressView() } }
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(alignment: .topTrailing) {
                Button {
                    tray.remove(photo)
                    onChange?()
                } label: {
                    Icon(.x, size: 12, strokeWidth: 2.6, color: Theme.Color.appTextInverse)
                        .frame(width: 26, height: 26)
                        .background(Circle().fill(Theme.Color.appText.opacity(0.75)).environment(\.colorScheme, .light))
                        .frame(width: 44, height: 44, alignment: .topTrailing)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(tray.isBusy)
                .accessibilityLabel("Remove photo \(number)")
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Photo \(number)")
    }
}

/// Photos already there. The first one fills the width where `leads` (the finished work); a tap opens them large.
struct CrewDayPhotoGrid: View {
    let photos: [CrewDayPhotoDTO]
    let label: String
    var leads = false
    @State private var opened: CrewDayPhotoDTO?

    var body: some View {
        if !photos.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if leads, let first = photos.first { tile(first, ratio: 4 / 3) }
                let rest = leads ? Array(photos.dropFirst()) : photos
                if !rest.isEmpty {
                    LazyVGrid(
                        columns: [GridItem(.adaptive(minimum: 92, maximum: 140), spacing: Spacing.s2)],
                        alignment: .leading,
                        spacing: Spacing.s2
                    ) {
                        ForEach(rest) { tile($0, ratio: 1) }
                    }
                }
            }
            .fullScreenCover(item: $opened) { photo in
                let items = photos.compactMap { photo in
                    URL(string: photo.url).map { PostMediaItem(id: photo.id, kind: .image, url: $0) }
                }
                MediaViewerView(items: items, startIndex: items.firstIndex { $0.id == photo.id } ?? 0)
                    .sheetLeavesScreenColumn()
            }
        }
    }

    private func tile(_ photo: CrewDayPhotoDTO, ratio: CGFloat) -> some View {
        Button { opened = photo } label: {
            Color.clear
                .aspectRatio(ratio, contentMode: .fit)
                .overlay {
                    CachedAsyncImage(url: URL(string: photo.url), keepsOnDisk: false) {
                        $0.resizable().scaledToFill()
                    } placeholder: { Theme.Color.appSurfaceSunken }
                        .allowsHitTesting(false)
                }
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .contentShape(Rectangle())
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(label) \((photos.firstIndex(of: photo) ?? 0) + 1) of \(photos.count)")
        .accessibilityHint("Opens it large")
    }
}
