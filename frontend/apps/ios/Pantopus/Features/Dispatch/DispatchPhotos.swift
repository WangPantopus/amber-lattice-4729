//
//  DispatchPhotos.swift
//  Pantopus
//
//  Photos on a "What do you need?" ask and on a business's "Done" (Track A Sub-Wave 2A; addendum `ta-core` H): each
//  picked picture goes up at once through the existing `POST /api/files/upload` (`file_type=dispatch_photo`), which strips
//  location and camera data from every image; the ask and the proof then name the files by id, at most six. A picture
//  that can't be sent says so and is left out.
//

import Observation
import PhotosUI
import SwiftUI

@Observable
@MainActor
final class DispatchPhotoTray {
    struct Photo: Identifiable, Equatable {
        let id = UUID()
        let preview: UIImage
        /// The upload's `File.id`, once it went up.
        var fileId: String?
    }

    /// Six on an ask or a proof; Snap & Forget takes three.
    static let usual = 6
    let most: Int

    init(most: Int = usual) {
        self.most = most
    }

    private(set) var photos: [Photo] = []
    private var isUploading = false
    /// Photos dropped in are on their way here (`takesDroppedPhotos(into:)`).
    fileprivate var isReceiving = false
    var problem: String?

    /// Photos are on their way: what sends the ids waits for them.
    var isSending: Bool {
        isUploading || isReceiving
    }

    /// The ids of the photos that went up, in order.
    var fileIds: [String] {
        photos.compactMap(\.fileId)
    }

    var room: Int {
        max(0, most - photos.count)
    }

    func add(_ items: [PhotosPickerItem]) async {
        guard !items.isEmpty, !isSending else { return }
        isUploading = true
        await send(items.count) { try? await items[$0].loadTransferable(type: Data.self) }
    }

    fileprivate func add(dropped: [DroppedPhoto]) {
        guard !dropped.isEmpty, !isUploading else { return }
        isUploading = true
        Task { await send(dropped.count) { dropped[$0].data } }
    }

    /// Picked or dropped, each photo goes the same way: small enough to send, up, and in the tray.
    private func send(_ count: Int, _ read: (Int) async -> Data?) async {
        defer { isUploading = false }
        problem = nil
        for index in 0..<min(count, room) {
            guard let data = await read(index),
                  let jpeg = PlanPhotoPrep.jpeg(from: data), let preview = UIImage(data: jpeg) else {
                problem = "That picture couldn't be read."
                continue
            }
            var photo = Photo(preview: preview)
            photos.append(photo)
            do {
                let file = MultipartFile(fieldName: "file", filename: "photo.jpg", mimeType: "image/jpeg", data: jpeg)
                let answer = try await MultipartUploader.shared.uploadFile(file, formFields: ["file_type": "dispatch_photo"])
                photo.fileId = answer.file.id
                if let index = photos.firstIndex(where: { $0.id == photo.id }) { photos[index] = photo }
            } catch {
                photos.removeAll { $0.id == photo.id }
                problem = MoneyErrorBody.message(for: error, fallback: "A picture couldn't be sent. Try again.")
            }
        }
    }

    func remove(_ id: UUID) {
        photos.removeAll { $0.id == id }
    }
}

extension View {
    /// Photos dragged onto this page go into its tray, as picked ones do. On the whole sheet or panel the tray is in.
    func takesDroppedPhotos(into tray: DispatchPhotoTray, enabled: Bool = true) -> some View {
        acceptsDroppedPhotos(
            limit: tray.room,
            enabled: enabled && !tray.isSending,
            isLoading: Binding(get: { tray.isReceiving }, set: { tray.isReceiving = $0 })
        ) { tray.add(dropped: $0) }
    }
}

/// The tray: the pictures picked so far, each with its remove button, and "Add photos".
struct DispatchPhotoTrayView: View {
    let tray: DispatchPhotoTray
    var label = "Add photos"
    @State private var picked: [PhotosPickerItem] = []

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !tray.photos.isEmpty {
                if WideLayout.isBigScreen {
                    // Large enough to see what each shows, all of them at once.
                    LazyVGrid(
                        columns: [GridItem(.adaptive(minimum: 104), spacing: Spacing.s2)],
                        alignment: .leading,
                        spacing: Spacing.s2
                    ) {
                        ForEach(tray.photos) { photo in
                            thumbnail(photo, size: nil)
                        }
                    }
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: Spacing.s2) {
                            ForEach(tray.photos) { photo in
                                thumbnail(photo, size: 72)
                            }
                        }
                    }
                }
            }
            if tray.room > 0 {
                let words = tray.isSending ? "Sending\u{2026}" : label
                PhotosPicker(selection: $picked, maxSelectionCount: tray.room, matching: .images) {
                    DispatchAddPhotosLabel(text: words)
                }
                .disabled(tray.isSending)
                .accessibilityIdentifier("dispatch.photos.add")
            }
            if let problem = tray.problem {
                DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error)
            }
        }
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            Task {
                await tray.add(items)
                picked = []
            }
        }
    }

    /// `size`: a phone's fixed tile; nil fills its place in the grid.
    private func thumbnail(_ photo: DispatchPhotoTray.Photo, size: CGFloat?) -> some View {
        Color.clear
            .frame(width: size, height: size)
            .aspectRatio(1, contentMode: .fit)
            // What fills past the tile isn't there to tap: it would cover the next one's remove button.
            .overlay { Image(uiImage: photo.preview).resizable().scaledToFill().allowsHitTesting(false) }
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay {
                if photo.fileId == nil { ProgressView() }
            }
            .overlay(alignment: .topTrailing) {
                Button {
                    tray.remove(photo.id)
                } label: {
                    Icon(.x, size: 12, strokeWidth: 2.6, color: Theme.Color.appTextInverse)
                        .frame(width: 22, height: 22)
                        .background(Circle().fill(Theme.Color.appText.opacity(0.7)))
                        .pointerLift(cornerRadius: Radii.pill)
                        .hitArea(horizontal: 11, vertical: 11)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Remove photo")
            }
            .accessibilityElement(children: .contain)
    }
}

/// The business doing the job says it's done: a note and photos of the work (the proof the customer sees before
/// confirming, and that goes to their home record).
struct DispatchDoneSheet: View {
    let model: DispatchDetailModel
    let onClose: @MainActor () -> Void
    @State private var note = ""
    @State private var tray = DispatchPhotoTray()
    @FocusState private var typing: Bool

    /// What the sheet holds is this tall: an iPad's card is as tall. Its usual height until it is measured.
    @State private var height: CGFloat = 300

    var body: some View {
        NavigationStack {
            ScrollView {
                Group {
                    // The note and the photos are the sheet's own, so folding or opening a Duo keeps them.
                    if WideLayout.isBigScreen {
                        // The photos stand beside the words about them where the card is wide.
                        WideColumns {
                            DispatchPanel(identifier: "dispatch.done") {
                                askedToConfirm
                                noteField
                            }
                            .placeColumn(.leading, order: 0)
                            DispatchPanel(identifier: "dispatch.done.photos") {
                                DispatchPhotoTrayView(tray: tray, label: "Add photos of the work")
                            }
                            .padding(.top, Spacing.s4)
                            .placeColumn(.trailing, order: 1, trimsTop: Spacing.s4)
                        }
                    } else {
                        DispatchPanel(identifier: "dispatch.done") {
                            askedToConfirm
                            noteField
                            DispatchPhotoTrayView(tray: tray, label: "Add photos of the work")
                        }
                    }
                }
                .padding(Spacing.s4)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Done with the job?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Not yet", action: onClose)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Send", action: send)
                        .disabled(tray.isSending || model.working != nil)
                        .accessibilityIdentifier("dispatch.done.send")
                }
            }
        }
        .quoteCardHeight(height)
        // Page-wide on an iPad and only as tall as its two parts. Phones keep their sheet.
        .presentationSizingPageFittedOnIPad([.large], dragIndicator: .visible)
        // "Not yet" drops the note and the photos without asking, so Esc does it only while there are none.
        .closesOnEscape(
            "Not yet",
            enabled: note.isEmpty && tray.photos.isEmpty && !tray.isSending && model.working == nil,
            perform: onClose
        )
        .keepsTypedWords(!note.isEmpty || !tray.photos.isEmpty || tray.isSending || model.working != nil)
        .sendsOnCommandReturn(enabled: !tray.isSending, isSending: model.working != nil, perform: send)
        .takesDroppedPhotos(into: tray, enabled: model.working == nil)
    }

    private func send() {
        Task {
            await model.reportDone(notes: note, mediaFileIds: tray.fileIds)
            onClose()
        }
    }

    private var askedToConfirm: some View {
        Text("They'll be asked to confirm it's complete.")
            .scaledFont(14)
            .foregroundStyle(Theme.Color.appTextSecondary)
    }

    private var noteField: some View {
        TextField("What you did (optional)", text: $note, axis: .vertical)
            .scaledFont(15)
            .lineLimit(WideLayout.isBigScreen ? 5...12 : 2...6)
            .focused($typing)
            .padding(Spacing.s3)
            .typesInFieldOnTap($typing)
            .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityIdentifier("dispatch.done.note")
    }
}

/// "Add photos", in the app's link colour.
private struct DispatchAddPhotosLabel: View {
    let text: String

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.imagePlus, size: 16, strokeWidth: 2, color: Theme.Color.primaryInk)
            Text(text)
                .scaledFont(14, weight: .medium)
                .foregroundStyle(Theme.Color.primaryInk)
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .pointerHighlightsWords()
    }
}
