import AVFoundation
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// What an attached photo or video becomes before it waits to be sent: small enough to go quickly, in a format every
/// Pantopus app and browser opens, and a video with a still to show before it plays.
enum ChatMediaPreparation {
    /// Sharp on any screen, zoomed in too, at a fraction of a 12 to 48 megapixel original's wait.
    private static let longestSide = 3072
    private static let smallEnough = 2_500_000
    private static let imageLimit = 10 * 1024 * 1024
    private static let videoLimit = 100 * 1024 * 1024

    struct Prepared {
        var data: Data
        var mimeType: String
        var filename: String
        var poster: Data?
    }

    /// Whether anything needs doing; a small photo or a document goes as it is, at once.
    static func isNeeded(mimeType: String, size: Int) -> Bool {
        if mimeType.hasPrefix("video/") { return true }
        if ["image/heic", "image/heif"].contains(mimeType) { return true }
        if mimeType == "image/jpeg" { return size > smallEnough }
        return mimeType == "image/png" && size > imageLimit
    }

    /// Never fails: what can't be prepared goes as it was picked, and the size and type limits say so if it can't go.
    static func prepare(data: Data, mimeType: String, filename: String) async -> Prepared {
        let original = Prepared(data: data, mimeType: mimeType, filename: filename, poster: nil)
        if mimeType.hasPrefix("video/") { return await video(original) }
        return await Task.detached(priority: .userInitiated) {
            guard let jpeg = smallerJPEG(data), jpeg.count < data.count || mimeType != "image/jpeg" else { return original }
            let name = (filename as NSString).deletingPathExtension
            return Prepared(data: jpeg, mimeType: "image/jpeg", filename: "\(name.isEmpty ? "photo" : name).jpg", poster: nil)
        }.value
    }

    /// A photo made smaller, turned upright, without the metadata of the original. Decoded at the size it's needed.
    static func smallerJPEG(_ data: Data, longestSide: Int = longestSide, quality: Double = 0.86) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: longestSide
              ] as CFDictionary) else { return nil }
        return jpeg(image, quality: quality)
    }

    private static func jpeg(_ image: CGImage, quality: Double) -> Data? {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? output as Data : nil
    }

    private static func video(_ original: Prepared) async -> Prepared {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let file = folder.appendingPathComponent(original.mimeType == "video/quicktime" ? "video.mov" : "video.mp4")
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try original.data.write(to: file, options: .completeFileProtection)
        } catch { return original }
        var prepared = original
        // An iPhone's own recording (HEVC) doesn't play in many browsers and older Android phones.
        if await !playsEverywhere(file) || original.data.count > videoLimit,
           let exported = try? await export(file, limit: videoLimit) {
            let name = (original.filename as NSString).deletingPathExtension
            prepared = Prepared(data: exported, mimeType: "video/mp4", filename: "\(name.isEmpty ? "video" : name).mp4", poster: nil)
        }
        prepared.poster = await still(of: file)
        return prepared
    }

    private static func playsEverywhere(_ file: URL) async -> Bool {
        guard let track = try? await AVURLAsset(url: file).loadTracks(withMediaType: .video).first,
              let formats = try? await track.load(.formatDescriptions) else { return true }
        return formats.allSatisfy { CMFormatDescriptionGetMediaSubType($0) == kCMVideoCodecType_H264 }
    }

    /// At most 1080p, or 720p where that is still too large, without where it was filmed.
    static func export(_ file: URL, limit: Int) async throws -> Data {
        for preset in [AVAssetExportPreset1920x1080, AVAssetExportPreset1280x720, AVAssetExportPreset960x540] {
            let output = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension("mp4")
            defer { try? FileManager.default.removeItem(at: output) }
            guard let exporter = AVAssetExportSession(asset: AVURLAsset(url: file), presetName: preset) else { continue }
            exporter.outputURL = output
            exporter.outputFileType = .mp4
            exporter.metadata = []
            exporter.shouldOptimizeForNetworkUse = true
            await exporter.export()
            guard exporter.status == .completed else { throw exporter.error ?? URLError(.cannotDecodeContentData) }
            let size = try output.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            if size > 0, size <= limit { return try Data(contentsOf: output) }
        }
        throw URLError(.dataLengthExceedsMaximum)
    }

    private static func still(of file: URL) async -> Data? {
        let asset = AVURLAsset(url: file)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1280, height: 1280)
        // The very first frame is often black.
        let length = await (try? asset.load(.duration).seconds) ?? 1
        let moment = CMTime(seconds: min(0.5, max(0, length.isFinite ? length : 1) / 10), preferredTimescale: 600)
        guard let image = try? await generator.image(at: moment).image else { return nil }
        return jpeg(image, quality: 0.8)
    }
}
