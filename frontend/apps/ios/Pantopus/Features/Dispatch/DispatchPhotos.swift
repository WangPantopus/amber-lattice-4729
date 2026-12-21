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
    private(set) var isSending = false
    var problem: String?

    /// The ids of the photos that went up, in order.
    var fileIds: [String] {
        photos.compactMap(\.fileId)
    }

    var room: Int {
        max(0, most - photos.count)
    }

    func add(_ items: [PhotosPickerItem]) async {
        guard !items.isEmpty, !isSending else { return }
        isSending = true
        defer { isSending = false }
        problem = nil
        for item in items.prefix(room) {
            guard let data = try? await item.loadTransferable(type: Data.self),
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

/// The tray: the pictures picked so far, each with its remove button, and "Add photos".
struct DispatchPhotoTrayView: View {
    let tray: DispatchPhotoTray
    var label = "Add photos"
    @State private var picked: [PhotosPickerItem] = []

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !tray.photos.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.s2) {
                        ForEach(tray.photos) { photo in
                            thumbnail(photo)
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

    private func thumbnail(_ photo: DispatchPhotoTray.Photo) -> some View {
        Image(uiImage: photo.preview)
            .resizable()
            .scaledToFill()
            .frame(width: 72, height: 72)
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

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 440

    var body: some View {
        NavigationStack {
            ScrollView {
                DispatchPanel(identifier: "dispatch.done") {
                    Text("They'll be asked to confirm it's complete.")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                    TextField("What you did (optional)", text: $note, axis: .vertical)
                        .scaledFont(15)
                        .lineLimit(2...6)
                        .focused($typing)
                        .padding(Spacing.s3)
                        .typesInFieldOnTap($typing)
                        .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .accessibilityIdentifier("dispatch.done.note")
                    DispatchPhotoTrayView(tray: tray, label: "Add photos of the work")
                }
                .padding(Spacing.s4)
            }
            .background(Theme.Color.appBg)
            .navigationTitle("Done with the job?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Not yet", action: onClose)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Send") {
                        Task {
                            await model.reportDone(notes: note, mediaFileIds: tray.fileIds)
                            onClose()
                        }
                    }
                    .disabled(tray.isSending || model.working != nil)
                    .accessibilityIdentifier("dispatch.done.send")
                }
            }
        }
        // The card's height on an iPad (a NavigationStack doesn't pass its content's height up); grows with
        // the text size. Phones ignore it.
        .frame(idealHeight: cardHeight)
        // A short sheet: a card sized to its content on an iPad; phones keep the full-height sheet and its handle.
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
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
    }
}
