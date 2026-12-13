//
//  MailCampaignComposerViewModel+Media.swift
//  Pantopus
//
//  The composer's photo and its order targets. A picked photo is made small enough to send (2000 px on its long side,
//  JPEG), uploaded for this business (`POST /api/upload/mail-campaign-media/:businessId`, which crops it to 16:9) and
//  kept as the address the draft sends. The order targets (`GET …/mail-campaigns/order-targets`) are what a coupon's
//  "Order on Pantopus" can open, the counter first.
//

import ImageIO
import UIKit

extension MailCampaignComposerViewModel {
    // MARK: - Photo

    /// Uploads a picked photo. The one already there stays until the new one is up.
    func uploadPhoto(_ picked: Data) async {
        guard !isUploadingPhoto else { return }
        isUploadingPhoto = true
        photoError = nil
        defer { isUploadingPhoto = false }
        let jpeg = await Task.detached(priority: .userInitiated) {
            MailCampaignPhotoEncoder.jpeg(from: picked)
        }.value
        guard let jpeg else {
            photoError = "That photo couldn\u{2019}t be read. Try another one."
            return
        }
        do {
            let photo = try await MultipartUploader.shared.uploadMailCampaignPhoto(businessId: businessId, jpeg: jpeg)
            heroImageURL = photo.url
        } catch {
            let failure = MailOffersFailure(error, fallback: "Couldn't upload that photo. Please try again.")
            if failure.isNotFound { await switchedOff() }
            photoError = failure.message
        }
    }

    /// The picked photo couldn't be read from the library.
    func photoUnreadable() {
        photoError = "That photo couldn\u{2019}t be read. Try another one."
    }

    func removePhoto() {
        guard !isUploadingPhoto else { return }
        heroImageURL = nil
        photoError = nil
    }

    // MARK: - Order targets

    /// Whether the coupon can be used in an order at all.
    var offersOrdering: Bool {
        isCoupon && redemptionMode != "instore"
    }

    /// The chosen target, the first one (the counter) until another is picked; nil while there is no list.
    var selectedOrderTarget: MailOrderTargetOptionDTO? {
        orderTargets.first { $0.id == orderTargetKey } ?? orderTargets.first
    }

    /// Reads the list once. A failed read leaves it empty: nothing is shown, and the draft keeps what it has.
    func loadOrderTargets() async {
        guard offersOrdering, !orderTargetsRequested else { return }
        orderTargetsRequested = true
        let response = try? await api.request(
            MailCampaignsEndpoints.orderTargets(businessId: businessId),
            as: MailOrderTargetsResponse.self
        )
        orderTargets = response?.targets ?? []
    }

    func selectOrderTarget(_ option: MailOrderTargetOptionDTO) {
        orderTargetKey = option.id
    }
}

/// Makes a picked photo small enough to send.
enum MailCampaignPhotoEncoder {
    /// The photo upright, at most 2000 px on its long side, as JPEG; nil when it isn't a picture.
    nonisolated static func jpeg(from data: Data) -> Data? {
        let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions as CFDictionary) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: 2000
        ]
        guard let scaled = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: scaled).jpegData(compressionQuality: 0.85)
    }
}
