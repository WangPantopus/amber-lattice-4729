//
//  CatalogItemPhotoField.swift
//  Pantopus
//
//  An item's photo in its editor: uploaded as soon as it is picked, and on the item once the item is saved.
//

import PhotosUI
import SwiftUI

@MainActor
struct CatalogItemPhotoField: View {
    @Binding var imageUrl: String?
    @Binding var imageFileId: String?
    let isUploading: Bool
    /// Uploads what was picked (nil when it couldn't be read); nil when it didn't go through.
    let upload: @MainActor (Data?) async -> CatalogItemPhotoDTO?

    @State private var selection: PhotosPickerItem?
    @State private var showsPicker = false

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Button { showsPicker = true } label: {
                StorefrontItemPicture(url: imageUrl.flatMap(URL.init(string:)), size: 64, emptyIcon: .imagePlus)
                    .overlay { if isUploading { ProgressView().tint(Theme.Color.business) } }
            }
            .buttonStyle(.plain)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.s0) {
                control(title, color: Theme.Color.business, identifier: "businessCatalog.editor.photo") { showsPicker = true }
                if imageUrl != nil {
                    control("Remove photo", color: Theme.Color.error, identifier: "businessCatalog.editor.photo.remove") {
                        imageUrl = nil
                        imageFileId = nil
                    }
                }
            }
            Spacer(minLength: Spacing.s0)
        }
        .disabled(isUploading)
        .photosPicker(isPresented: $showsPicker, selection: $selection, matching: .images)
        .onChange(of: selection) { _, item in load(item) }
    }

    private var title: String {
        if isUploading { return "Uploading your photo\u{2026}" }
        return imageUrl == nil ? "Add a photo" : "Change photo"
    }

    private func control(_ text: String, color: Color, identifier: String, action: @escaping @MainActor () -> Void) -> some View {
        Button { action() } label: {
            Text(text)
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(color)
                .frame(minHeight: 40, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    private func load(_ item: PhotosPickerItem?) {
        guard let item else { return }
        // Cleared so picking the same photo again still fires.
        selection = nil
        Task {
            let data = try? await item.loadTransferable(type: Data.self)
            guard let photo = await upload(data) else { return }
            imageUrl = photo.url
            imageFileId = photo.fileId
        }
    }
}
