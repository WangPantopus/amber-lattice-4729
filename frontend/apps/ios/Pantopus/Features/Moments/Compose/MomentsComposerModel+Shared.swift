//
//  MomentsComposerModel+Shared.swift
//  Pantopus
//
//  A photo or video another app's share sheet handed to Pantopus
//  (`ShareInCoordinator`, founder 2026-11-27): an album item without the
//  album. It becomes the draft exactly as one picked from the library does
//  (`use(asset:)`): it pins where its file says it was taken, when the file
//  says, and with no place in the file it pins here, as a photo with no place
//  from the album does. It is never the camera's shot, so never Live.
//

import AVFoundation
import SwiftUI
import UIKit

extension MomentsComposerModel {
    /// `dropped`: a photo dragged in says when it was taken with no place in the file too, as one from the album does.
    func use(shared file: URL, isVideo: Bool, dropped: Bool = false) async {
        error = nil
        // A photo dropped after an album one was put back: that one's height is not this one's.
        captureHeight = nil
        // The file was written for this one hand-over: it goes once it has been read or copied below, opened or not.
        defer { MomentsDraftFiles.dropHandedOver(file) }
        if isVideo {
            // In the temporary folder under a draft file's name, so it goes with its draft like an album copy.
            let copy = FileManager.default.temporaryDirectory
                .appendingPathComponent("\(MomentsDraftFiles.libraryPrefix)\(UUID().uuidString).\(file.pathExtension)")
            guard (try? FileManager.default.copyItem(at: file, to: copy)) != nil else {
                error = "Couldn't open that video."
                return
            }
            let tagged = await MomentsMediaExport.location(of: copy)
            let made = try? await AVURLAsset(url: copy).load(.creationDate)?.load(.dateValue)
            takenAt = made
            capture = tagged.map { MediaCaptureLocation(latitude: $0.latitude, longitude: $0.longitude, capturedAt: made ?? Date()) }
            await useVideo(copy)
            // Too long to post after all: nothing will read the copy.
            if draft != .video(copy) { MomentsDraftFiles.drop(copy) }
        } else {
            guard let data = try? Data(contentsOf: file), let image = UIImage(data: data) else {
                error = "Couldn't open that photo."
                return
            }
            let tagged = await MediaLocationExtractor.imageLocation(from: data)
            let taken = tagged == nil && dropped ? await MediaLocationExtractor.imageTakenAt(from: data) : tagged?.capturedAt
            // The draft and its export first (they start from no place), then where and when the file says.
            use(photo: image)
            placeWholeByDefault(image)
            takenAt = taken
            capture = tagged.map {
                MediaCaptureLocation(latitude: $0.latitude, longitude: $0.longitude, capturedAt: $0.capturedAt ?? Date())
            }
        }
        if let capture { await preview(latitude: capture.latitude, longitude: capture.longitude) }
    }
}

extension View {
    /// On the camera and the album: a photo dragged in from another app beside this one (Photos, Files) becomes the
    /// draft as one shared into Pantopus does. Not over a written card, whose words it would push aside, nor while a
    /// video is being taken or one picked in the album is on its way, which would take the draft's place.
    func takesDroppedPhoto(_ model: MomentsComposerModel) -> some View {
        acceptsDroppedPhotos(limit: 1, enabled: model.mode != .text && !model.camera.recording && !model.opensPick) { photos in
            guard let photo = photos.first, model.draft == nil, model.mode != .text,
                  !model.camera.recording, !model.opensPick else { return }
            let file = FileManager.default.temporaryDirectory
                .appendingPathComponent("shared-\(UUID().uuidString).\(photo.fileExtension)")
            guard (try? photo.data.write(to: file)) != nil else {
                model.error = "Couldn't open that photo."
                return
            }
            Task { await model.use(shared: file, isVideo: false, dropped: true) }
        }
    }
}
