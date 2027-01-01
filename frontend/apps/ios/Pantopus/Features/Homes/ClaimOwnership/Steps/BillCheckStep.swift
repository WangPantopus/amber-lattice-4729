//
//  BillCheckStep.swift
//  Pantopus
//
//  "Bill check" (FASTVERIFY drawing B1): the residency upload as a photo of a
//  bill that the server reads at once. The same claim, upload and review as
//  today; only the words, the photo and the result are new. The person still
//  may pick a PDF or a picture from Files.
//

import PhotosUI
import SwiftUI
import UIKit

struct BillCheckStep: View {
    @Bindable var viewModel: ClaimOwnershipWizardViewModel
    @State private var showsCamera = false
    @State private var showsFiles = false
    @State private var showsLibrary = false
    @State private var libraryItem: PhotosPickerItem?

    var body: some View {
        // Where the step holds two columns: what to photograph on the left, what happens with it on the right.
        WideColumns {
            HeadlineBlock("Take a photo of a bill", subtitle: "A utility bill, bank statement or lease from the last 90 days.")
                .placeColumn(.leading, order: 0)
            whatWeRead
                .padding(.top, Spacing.s4)
                .placeColumn(.leading, order: 1)
            matchNote
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 2, trimsTop: Spacing.s4)
            privacyNote
                .padding(.top, Spacing.s4)
                .placeColumn(.trailing, order: 3, trimsTop: Spacing.s4)
            if let error = viewModel.startLoadError == nil ? viewModel.submitError : nil {
                ClaimUploadErrorBanner(message: error)
                    .padding(.top, Spacing.s4)
                    .placeColumn(.trailing, order: 4, trimsTop: Spacing.s4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .fullScreenCover(isPresented: $showsCamera) {
            SystemCameraPicker(isPresented: $showsCamera) { image in use(image) }
                .ignoresSafeArea()
        }
        .acceptsDroppedPhotos(limit: 1, enabled: viewModel.canPick, isLoading: $viewModel.isLoadingDrop) { photos in
            if let photo = photos.first, let image = UIImage(data: photo.data) { use(image) }
        }
        .fileImporter(isPresented: $showsFiles, allowedContentTypes: [.pdf, .image]) { result in
            guard viewModel.canPick else { return }
            do {
                try viewModel.picked(.residency, file: ClaimPickedFile.read(result.get()))
                libraryItem = nil
            } catch { viewModel.filePickFailed(error) }
        }
        .photosPicker(isPresented: $showsLibrary, selection: $libraryItem, matching: .images)
        .onChange(of: libraryItem) { _, item in
            viewModel.isLoadingPick = item != nil
            guard let item else { return }
            Task {
                let data = try? await item.loadTransferable(type: Data.self)
                // Something newer was chosen while this one came in: the newer one is the bill to send.
                guard libraryItem == item else { return }
                if let data, let image = UIImage(data: data) { use(image) }
                libraryItem = nil
            }
        }
    }

    private var matchNote: some View {
        HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(.info, size: 16, color: Theme.Color.primary700)
                .accessibilityHidden(true)
            Text(
                "If your name and address match, you may be verified right away. Otherwise, a reviewer will check the document."
            )
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.primary700)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.infoBg))
        .accessibilityElement(children: .combine)
    }

    private var privacyNote: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(.lock, size: 14, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text(
                "Cover account numbers if you like. Pantopus AI reads it for the name, address and date. "
                    + "It runs on Claude, made by Anthropic."
            )
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    /// The photo beside the three things the server reads from it.
    private var whatWeRead: some View {
        HStack(alignment: .top, spacing: Spacing.s4) {
            photo
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("What we read", style: .overline)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                readRow("Name")
                readRow("Address")
                readRow("Date")
            }
            Spacer(minLength: 0)
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("billCheck.whatWeRead")
    }

    private func readRow(_ label: String) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(.scanLine, size: 14, color: Theme.Color.appTextSecondary)
                .accessibilityHidden(true)
            Text(label)
                .pantopusTextStyle(.body)
                .foregroundStyle(Theme.Color.appText)
        }
    }

    /// "Your photo" until one is chosen; then the photo. A tap offers the camera, the photo library and Files.
    private var photo: some View {
        Menu {
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button("Take a photo") { showsCamera = true }
            }
            Button("Choose a photo") { showsLibrary = true }
            Button("Choose a file") { showsFiles = true }
        } label: {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(Theme.Color.appSurfaceSunken)
                if let image = pickedImage {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                        .accessibilityLabel("Your photo")
                } else if let name = pickedFileName {
                    Text(name)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appText)
                        .multilineTextAlignment(.center)
                        .padding(Spacing.s2)
                } else {
                    RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                        .strokeBorder(Theme.Color.appBorderStrong, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                    Text("Your photo")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            // Large enough to check the name, address and date on it, where the screen has the room.
            .frame(width: WideLayout.isBigScreen ? 168 : 92, height: WideLayout.isBigScreen ? 220 : 120)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
            .contentShape(Rectangle())
        }
        .disabled(!viewModel.canPick)
        .accessibilityIdentifier("billCheck.photo")
    }

    private var pickedFile: ClaimPickedFile? {
        switch viewModel.slots[.residency] ?? .empty {
        case let .picked(file), let .uploading(file, _), let .uploaded(file, _), let .failed(file, _): file
        case .empty: nil
        }
    }

    private var pickedImage: UIImage? {
        guard let file = pickedFile, file.mimeType.hasPrefix("image/") else { return nil }
        return UIImage(data: file.data)
    }

    private var pickedFileName: String? {
        pickedFile?.filename
    }

    /// A photo becomes the bill, as a JPEG small enough to send.
    private func use(_ image: UIImage) {
        guard viewModel.canPick, let data = Self.jpeg(image) else { return }
        viewModel.picked(.residency, file: ClaimPickedFile(filename: "bill.jpg", mimeType: "image/jpeg", data: data))
        libraryItem = nil
    }

    private static func jpeg(_ image: UIImage) -> Data? {
        let longest = max(image.size.width, image.size.height)
        let scale = longest > 2400 ? 2400 / longest : 1
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let resized = UIGraphicsImageRenderer(size: size).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        return resized.jpegData(compressionQuality: 0.85)
    }
}
