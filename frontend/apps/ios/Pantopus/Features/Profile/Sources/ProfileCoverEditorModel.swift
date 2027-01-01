//
//  ProfileCoverEditorModel.swift
//  Pantopus
//
//  Setting the picture at the top of your profile: the picture chosen or taken, the part of it that shows, and saving
//  both. Moving the picture that is already there sends only the new part.
//

import SwiftUI
import UIKit

@Observable
@MainActor
final class ProfileCoverEditorModel {
    /// The top's shape on this device, for a frame that shows here exactly as it was placed.
    let shape: CGFloat
    /// How much of the top's width the mark around the portrait takes.
    let mark: CGFloat
    /// The picture at the top now, when there is one.
    let current: ProfileCoverDTO?
    private(set) var image: UIImage?
    var crop = ProfileCoverCrop()
    /// The picture is new: it is sent with its frame.
    private(set) var isNew = false
    /// A picture is being read, or the one at the top now is being opened.
    private(set) var reading = false
    private(set) var saving = false
    var problem: String?
    private var opened = ProfileCoverCrop()

    init(top: ProfileCoverTop, current: ProfileCoverDTO?) {
        shape = min(ProfileCoverFit.shapes.upperBound, max(ProfileCoverFit.shapes.lowerBound, top.shape))
        mark = min(0.4, max(0.24, top.mark))
        self.current = current
    }

    /// Closing would lose a picture or a move.
    var holdsWork: Bool {
        isNew || (image != nil && crop != opened)
    }

    var pictureSize: CGSize {
        image?.size ?? CGSize(width: 1, height: 1)
    }

    /// Opens the picture at the top now, placed as it stands there.
    func openCurrent() async {
        guard image == nil, !reading, let current else { return }
        reading = true
        problem = nil
        let loaded = await PantopusImagePipeline.shared.image(for: current.url)
        reading = false
        guard image == nil else { return }
        guard let loaded else {
            problem = "Couldn't open your picture. Check your connection, or choose another one."
            return
        }
        image = loaded
        crop = ProfileCoverCrop(showing: current, shape: shape)
        opened = crop
    }

    /// Reads a picture from the library, a drop or the camera; a failed one leaves the picture before it.
    func use(_ load: @escaping @Sendable () async -> Data?) async {
        reading = true
        problem = nil
        let picked = await Task.detached(priority: .userInitiated) { await load().flatMap(CardPhotoCrop.prepared) }.value
        reading = false
        guard let picked else {
            problem = "Couldn't read that picture. Try another one."
            return
        }
        use(picked)
    }

    func use(_ picture: UIImage) {
        image = CardPhotoCrop.upright(picture)
        isNew = true
        crop = ProfileCoverCrop()
        problem = nil
    }

    /// Saves the picture and its frame, or only the frame. True once the server has them.
    func save() async -> Bool {
        guard let image, !saving else { return false }
        saving = true
        problem = nil
        defer { saving = false }
        let part = crop.part(of: pictureSize, shape: shape)
        let frame = ProfileCoverFrameDTO(x: part.minX, y: part.minY, width: part.width, height: part.height)
        do {
            if isNew {
                guard let data = await Task.detached(priority: .userInitiated, operation: { Self.jpeg(image) }).value else {
                    problem = "Couldn't use that picture. Try another one."
                    return false
                }
                let answer = try await MultipartUploader.shared.uploadProfileCover(data, frame: frame)
                // Opened before the page draws it, so the top never shows an empty band.
                if let url = answer.cover?.url { _ = await PantopusImagePipeline.shared.image(for: url) }
            } else {
                _ = try await APIClient.shared.request(ProfilePageEndpoints.moveCover(frame), as: ProfileCoverAnswerDTO.self)
            }
            return true
        } catch {
            problem = ProfilePieceEditorModel.sentence(error, otherwise: "Couldn't save your picture. Check your connection and try again.")
            return false
        }
    }

    /// At most 2400 on its long side, as the server keeps it.
    private nonisolated static func jpeg(_ image: UIImage) -> Data? {
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let shrink = min(1, 2400 / max(1, pixels.width, pixels.height))
        let size = CGSize(width: max(1, (pixels.width * shrink).rounded()), height: max(1, (pixels.height * shrink).rounded()))
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format)
            .image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
            .jpegData(compressionQuality: 0.88)
    }
}
