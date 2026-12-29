//
//  CrewDayPhotos.swift
//  Pantopus
//
//  Photos sent (or, for a crew's report, written down on the phone) one at a time as they are picked or taken, and the ones
//  already there, which open large.
//

import ImageIO
import PhotosUI
import SwiftUI

@Observable
@MainActor
final class CrewDayPhotoTray {
    struct Photo: Identifiable, Equatable {
        let id = UUID()
        /// Where it is kept: the server's path once it went up, or its name on this phone.
        var path: String?
        var preview: UIImage?
        /// One sent earlier.
        var url: String?
        /// When it was taken: now for the camera, else what the picture says of itself; nil where it says nothing.
        var takenAt: Date?
    }

    /// The phone couldn't write a picture down.
    struct NoRoom: Error {}

    let most: Int
    /// Puts a picture where it is kept, and answers where.
    private let store: @MainActor (Data) async throws -> String
    private(set) var photos: [Photo]
    private(set) var isSending = false
    var isReceiving = false
    private(set) var problem: String?

    init(place: CrewDayPhotoPlace, most: Int, kept: [CrewDayPhotoDTO] = []) {
        self.most = most
        store = { try await MultipartUploader.shared.uploadCrewDayPhoto($0, to: place) }
        photos = kept.map { Photo(path: $0.path, url: $0.url) }
    }

    /// Pictures kept somewhere else than on the server.
    init(most: Int, kept: [Photo], store: @escaping @MainActor (Data) async throws -> String) {
        self.most = most
        self.store = store
        photos = kept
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
    func add(_ count: Int, isJustTaken: Bool = false, _ read: (Int) async -> Data?) async -> Bool {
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
            let photo = Photo(preview: preview, takenAt: isJustTaken ? Date() : Self.takenAt(data))
            photos.append(photo)
            do {
                let path = try await store(jpeg)
                if let at = photos.firstIndex(where: { $0.id == photo.id }) { photos[at].path = path }
                added = true
            } catch {
                photos.removeAll { $0.id == photo.id }
                problem = error is NoRoom ? "This device has no room left for the photo." : CrewDayErrors.message(error)
            }
        }
        return added
    }

    private static func takenAt(_ data: Data) -> Date? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let all = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let exif = all[kCGImagePropertyExifDictionary] as? [CFString: Any],
              let taken = exif[kCGImagePropertyExifDateTimeOriginal] as? String else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        if let offset = exif[kCGImagePropertyExifOffsetTimeOriginal] as? String {
            formatter.dateFormat = "yyyy:MM:dd HH:mm:ssxxx"
            return formatter.date(from: taken + offset)
        }
        formatter.dateFormat = "yyyy:MM:dd HH:mm:ss"
        return formatter.date(from: taken)
    }

    func remove(_ photo: Photo) {
        photos.removeAll { $0.id == photo.id }
    }
}

/// The pictures picked so far, each with its remove button, "Add photos", and the camera where there is one.
struct CrewDayPhotoPicker: View {
    let tray: CrewDayPhotoTray
    var label = "Add photos"
    /// Said on each picture: where it is.
    var tag: String?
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
                Task { if await tray.add(1, isJustTaken: true, { _ in image.jpegData(compressionQuality: 0.9) }) { onChange?() } }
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
            .overlay(alignment: .bottomLeading) {
                if let tag, photo.path != nil {
                    Text(tag)
                        .scaledFont(11, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(Theme.Color.appSurface.opacity(0.94), in: RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                        .padding(Spacing.s1)
                        .accessibilityHidden(true)
                }
            }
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
            .accessibilityLabel(["Photo \(number)", tag].compactMap { $0 }.joined(separator: ", "))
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
