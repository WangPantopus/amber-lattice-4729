//
//  CrewDayPhotos.swift
//  Pantopus
//
//  Photos that are looked at on the phone first, then sent (or, for a crew's report, written down here) one at a time, and
//  the ones already there, which open large.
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

    /// Picked or taken, and not looked at yet: on this phone only.
    struct Waiting: Identifiable, Equatable {
        let id = UUID()
        var jpeg: Data
        var preview: UIImage
        var takenAt: Date?
        /// It was in front once. Before that nobody can have checked it.
        var isSeen = false
    }

    /// The phone couldn't write a picture down.
    struct NoRoom: Error {}

    let most: Int
    /// Puts a picture where it is kept, and answers where.
    private let store: @MainActor (Data) async throws -> String
    private(set) var photos: [Photo]
    private(set) var waiting: [Waiting] = []
    var look = CrewDayPhotoLook()
    private(set) var isReading = false
    private(set) var isSending = false
    var isReceiving = false
    private(set) var problem: String?
    /// One of the last ones picked couldn't be read, and isn't among those that wait.
    private(set) var isUnread = false
    static let unread = "One picture couldn't be read, so it isn't here."
    /// Has the server delete one that went up and isn't wanted any more.
    private let forget: (@MainActor (String) async -> Void)?
    /// Hears why one couldn't go up or be deleted: the page behind may not be this person's any more.
    private let heardNo: (@MainActor (any Error) async -> Void)?

    init(
        place: CrewDayPhotoPlace,
        most: Int,
        kept: [CrewDayPhotoDTO] = [],
        heardNo: (@MainActor (any Error) async -> Void)? = nil
    ) {
        self.most = most
        self.heardNo = heardNo
        store = { try await MultipartUploader.shared.uploadCrewDayPhoto($0, to: place) }
        forget = { path in
            do {
                _ = try await APIClient.shared.request(CrewDayEndpoints.leftOut(path, of: place), as: EmptyResponse.self)
            } catch {
                await heardNo?(error)
            }
        }
        photos = kept.map { Photo(path: $0.path, url: $0.url) }
    }

    /// Pictures kept somewhere else than on the server.
    init(most: Int, kept: [Photo], store: @escaping @MainActor (Data) async throws -> String) {
        self.most = most
        self.store = store
        forget = nil
        heardNo = nil
        photos = kept
    }

    var paths: [String] {
        photos.compactMap(\.path)
    }

    var room: Int {
        max(0, most - photos.count - waiting.count)
    }

    var isEmpty: Bool {
        photos.isEmpty && waiting.isEmpty
    }

    /// Something is on its way into the tray.
    var isMoving: Bool {
        isReading || isSending || isReceiving
    }

    /// What is sent now would go without a picture.
    var isBusy: Bool {
        isMoving || !waiting.isEmpty
    }

    /// Pictures made small enough to send, waiting to be looked at. Nothing goes up or into a report before that.
    func read(_ count: Int, isJustTaken: Bool = false, _ read: (Int) async -> Data?) async {
        guard !isMoving, count > 0 else { return }
        isReading = true
        (problem, isUnread) = (nil, false)
        defer { isReading = false }
        for index in 0..<min(count, room) {
            guard let data = await read(index), let jpeg = PlanPhotoPrep.jpeg(from: data), let preview = UIImage(data: jpeg) else {
                isUnread = true
                continue
            }
            waiting.append(Waiting(jpeg: jpeg, preview: preview, takenAt: isJustTaken ? Date() : Self.takenAt(data)))
        }
    }

    /// The first one after this place that nobody has looked at.
    func unseen(after place: Int) -> Int? {
        let count = waiting.count
        return (0..<count).map { (place + 1 + $0) % count }.first { !waiting[$0].isSeen }
    }

    func see(_ id: UUID) {
        guard let at = waiting.firstIndex(where: { $0.id == id }) else { return }
        waiting[at].isSeen = true
    }

    func leaveOut(_ photo: Waiting) {
        waiting.removeAll { $0.id == photo.id }
    }

    func leaveAllOut() {
        waiting = []
    }

    /// The covered picture takes the place of the first one, which is gone here and now. False: nothing changed.
    func cover(_ photo: Waiting, with boxes: [CrewDayCover]) async -> Bool {
        let jpeg = photo.jpeg
        let made = await Task.detached { CrewDayCover.drawn(boxes, on: jpeg) }.value
        guard let made, let preview = UIImage(data: made), let at = waiting.firstIndex(where: { $0.id == photo.id }) else { return false }
        waiting[at].jpeg = made
        waiting[at].preview = preview
        return true
    }

    /// Each one goes up, and into the tray, only once all were looked at. One that can't waits on, with those after it.
    /// Answers whether any went up.
    @discardableResult
    func use() async -> Bool {
        guard !isMoving, !waiting.isEmpty, waiting.allSatisfy(\.isSeen) else { return false }
        isSending = true
        problem = nil
        defer { isSending = false }
        var added = false
        while let next = waiting.first {
            let photo = Photo(preview: next.preview, takenAt: next.takenAt)
            waiting.removeFirst()
            photos.append(photo)
            do {
                let path = try await store(next.jpeg)
                if let at = photos.firstIndex(where: { $0.id == photo.id }) { photos[at].path = path }
                added = true
            } catch {
                photos.removeAll { $0.id == photo.id }
                waiting.insert(next, at: 0)
                let why = error is NoRoom ? "This device has no room left for it." : CrewDayErrors.message(error)
                problem = (waiting.count == 1 ? "1 photo wasn't added. " : "\(waiting.count) photos weren't added. ") + why
                await heardNo?(error)
                break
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
        // It stays while something of the visit still names it.
        guard let path = photo.path, let forget else { return }
        Task { await forget(path) }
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
    @Environment(\.appSceneID) private var sceneID
    @State private var picked: [PhotosPickerItem] = []
    @State private var takesPhoto = false
    /// Also while it goes away.
    @State private var cameraIsUp = false
    /// "Check this photo" is in front.
    @State private var looks = false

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
            // Above the button that looks at them again: under it, it could stand behind the tab bar.
            CrewDayProblemNote(text: tray.problem ?? (tray.isUnread && tray.waiting.isEmpty ? CrewDayPhotoTray.unread : nil))
            if !tray.waiting.isEmpty, !tray.isMoving {
                // The page to look at them closed, or one couldn't go up.
                CrewDayIconButton(
                    title: tray.waiting.count == 1 ? "Check your photo" : "Check \(tray.waiting.count) photos",
                    icon: .image
                ) {
                    look()
                }
                .accessibilityIdentifier("crewDay.photos.check")
            }
            if tray.room > 0 {
                let (words, isMoving) = (tray.isSending ? "Sending" : label, tray.isMoving)
                HStack(spacing: Spacing.s2) {
                    PhotosPicker(selection: $picked, maxSelectionCount: tray.room, matching: .images) {
                        CrewDayIconLabel(title: words, icon: .imagePlus, isBusy: isMoving)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("crewDay.photos.add")
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        CrewDayIconButton(title: "Take one", icon: .camera) { (takesPhoto, cameraIsUp) = (true, true) }
                            .accessibilityIdentifier("crewDay.photos.camera")
                    }
                }
                .disabled(tray.isMoving)
            }
        }
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            Task {
                await tray.read(items.count) { try? await items[$0].loadTransferable(type: Data.self) }
                picked = []
                await pickerIsGone()
                look()
            }
        }
        .acceptsDroppedPhotos(
            limit: tray.room,
            enabled: !tray.isMoving,
            isLoading: Binding(get: { tray.isReceiving }, set: { tray.isReceiving = $0 })
        ) { dropped in
            Task {
                await tray.read(dropped.count) { dropped[$0].data }
                look()
            }
        }
        .fullScreenCover(isPresented: $takesPhoto) {
            cameraIsUp = false
            look()
        } content: {
            SystemCameraPicker(isPresented: $takesPhoto) { image in
                Task {
                    await tray.read(1, isJustTaken: true) { _ in image.jpegData(compressionQuality: 0.9) }
                    look()
                }
            }
            .ignoresSafeArea()
            .sheetLeavesScreenColumn()
        }
        .fullScreenCover(isPresented: $looks) {
            CrewDayPhotoCheckPage(tray: tray) {
                looks = false
                Task { if await tray.use() { onChange?() } }
            } onClose: {
                looks = false
            }
            .sheetLeavesScreenColumn()
        }
    }

    /// A page that opens while the system's own page to pick from still goes away gets no margins, and lies under the clock.
    private func pickerIsGone() async {
        for _ in 0..<50 {
            var page = sceneID.flatMap(AppScenes.scene(withID:))?.keyWindow?.rootViewController
            var isLeaving = false
            while let now = page {
                isLeaving = isLeaving || now.isBeingDismissed
                page = now.presentedViewController
            }
            if !isLeaving { return }
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    /// Once they are read, and never while the camera is still in front.
    private func look() {
        guard !tray.waiting.isEmpty, !tray.isMoving, !cameraIsUp else { return }
        tray.look = CrewDayPhotoLook()
        looks = true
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
                .disabled(tray.isMoving)
                .accessibilityLabel("Remove photo \(number)")
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(["Photo \(number)", tag].compactMap { $0 }.joined(separator: ", "))
    }
}

/// Which photos of a sent report can be taken out of it, and what asks first.
struct CrewDayPhotoTakeOut {
    let paths: Set<String>
    let ask: @MainActor (CrewDayPhotoDTO) -> Void
}

/// Photos already there. The first one fills the width where `leads` (the finished work); a tap opens them large.
struct CrewDayPhotoGrid: View {
    let photos: [CrewDayPhotoDTO]
    let label: String
    var leads = false
    var takeOut: CrewDayPhotoTakeOut?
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
        .overlay(alignment: .topTrailing) {
            if let takeOut, takeOut.paths.contains(photo.path) { takeOutButton(photo, takeOut) }
        }
    }

    private func takeOutButton(_ photo: CrewDayPhotoDTO, _ takeOut: CrewDayPhotoTakeOut) -> some View {
        Button { takeOut.ask(photo) } label: {
            Icon(.eyeOff, size: 14, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                .frame(width: 28, height: 28)
                .background(Circle().fill(Theme.Color.appText.opacity(0.75)).environment(\.colorScheme, .light))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Take photo \((photos.firstIndex(of: photo) ?? 0) + 1) out of the report")
        .accessibilityIdentifier("crewDay.photo.takeOut")
    }
}
