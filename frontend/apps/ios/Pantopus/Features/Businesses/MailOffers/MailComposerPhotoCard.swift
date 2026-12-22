//
//  MailComposerPhotoCard.swift
//  Pantopus
//
//  The composer's optional photo (Wave E, Surface 1, step 2): one picture from the library, uploaded for this
//  business and shown 16:9 as the server crops it, with Replace and Remove. The live ticket above shows it too.
//

import PhotosUI
import SwiftUI

@MainActor
struct MailComposerPhotoCard: View {
    @Bindable var viewModel: MailCampaignComposerViewModel
    @State private var selection: PhotosPickerItem?
    @State private var showsPicker = false

    var body: some View {
        MailOffersCard(title: "Photo (optional)", identifier: "mailOffers.composer.photoCard") {
            if let url = viewModel.heroImageURL.flatMap({ URL(string: $0) }) {
                thumbnail(url)
                controls
            } else {
                addTarget
            }
            if let error = viewModel.photoError {
                MailOffersNoteLine(icon: .alertCircle, text: error, color: Theme.Color.error)
                    .accessibilityIdentifier("mailOffers.composer.photo.error")
            }
            Text("Shown across the top of your mail, cropped to 16:9.")
                .scaledFont(12)
                .foregroundStyle(Theme.Color.appTextMuted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .photosPicker(isPresented: $showsPicker, selection: $selection, matching: .images)
        .onChange(of: selection) { _, item in load(item) }
    }

    private func load(_ item: PhotosPickerItem?) {
        guard let item else { return }
        // Cleared so picking the same photo again still fires.
        selection = nil
        Task {
            guard let data = try? await item.loadTransferable(type: Data.self) else {
                viewModel.photoUnreadable()
                return
            }
            await viewModel.uploadPhoto(data)
        }
    }

    // MARK: - No photo yet

    private var addTarget: some View {
        Button { showsPicker = true } label: {
            VStack(spacing: Spacing.s1) {
                if viewModel.isUploadingPhoto {
                    ProgressView()
                        .tint(Theme.Color.business)
                    Text("Uploading your photo\u{2026}")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                } else {
                    Icon(.imagePlus, size: 22, color: Theme.Color.business)
                        .accessibilityHidden(true)
                    Text("Add a photo")
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 96)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(Theme.Color.appBorderStrong, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
            )
            .pointerLift(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(viewModel.isUploadingPhoto)
        .accessibilityLabel(viewModel.isUploadingPhoto ? "Uploading your photo" : "Add a photo")
        .accessibilityIdentifier("mailOffers.composer.photo.pick")
    }

    // MARK: - The photo

    private func thumbnail(_ url: URL) -> some View {
        Theme.Color.appSurfaceSunken
            .aspectRatio(16 / 9, contentMode: .fit)
            .overlay {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case let .success(image):
                        image
                            .resizable()
                            .scaledToFill()
                    case .failure:
                        Icon(.image, size: 22, color: Theme.Color.appTextMuted)
                    default:
                        Color.clear
                    }
                }
            }
            .overlay {
                if viewModel.isUploadingPhoto {
                    ProgressView()
                        .tint(Theme.Color.business)
                        .padding(Spacing.s3)
                        .background(Theme.Color.appSurface, in: Circle())
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(viewModel.isUploadingPhoto ? "Uploading your new photo" : "Your photo")
            .accessibilityAddTraits(.isImage)
            .accessibilityIdentifier("mailOffers.composer.photo.preview")
    }

    private var controls: some View {
        HStack(spacing: Spacing.s3) {
            control(.refreshCw, "Replace", color: Theme.Color.business, identifier: "mailOffers.composer.photo.pick") {
                showsPicker = true
            }
            control(.trash2, "Remove", color: Theme.Color.error, identifier: "mailOffers.composer.photo.remove") {
                viewModel.removePhoto()
            }
            Spacer(minLength: Spacing.s0)
        }
        .disabled(viewModel.isUploadingPhoto)
    }

    private func control(
        _ icon: PantopusIcon,
        _ title: String,
        color: Color,
        identifier: String,
        action: @escaping @MainActor () -> Void
    ) -> some View {
        Button { action() } label: {
            HStack(spacing: 6) {
                Icon(icon, size: 15, color: color)
                    .accessibilityHidden(true)
                Text(title)
                    .scaledFont(13.5, weight: .semibold)
                    .foregroundStyle(color)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}
