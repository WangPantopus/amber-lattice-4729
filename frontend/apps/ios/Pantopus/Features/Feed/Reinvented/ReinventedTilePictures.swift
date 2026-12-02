//
//  ReinventedTilePictures.swift
//  Pantopus
//
//  In-memory, off-main-thread downsampled picture cache for the new Pulse's 3:4 Moment tiles and Alive strip.
//  Replaces bare `AsyncImage` in `LazyVStack`, eliminating re-fetch flicker on scroll reuse while bounding decoded
//  bitmap memory (~1.5 MB per tile instead of full 12 MP camera bitmaps) and keeping ephemeral Moment media off disk.
//

import ImageIO
import SwiftUI
import UIKit

/// Decoded tile thumbnails kept in memory only: bounded by count and byte cost, cleared on memory warning and sign-out.
@MainActor
final class ReinventedTilePictures {
    static let shared = ReinventedTilePictures()

    private static let countLimit = 120
    private static let costLimit = 64 * 1024 * 1024
    /// 720 px covers a 2-column 3:4 tile cleanly at 3x retina while keeping each bitmap tiny in RAM.
    private static let maxPixelSize = 720
    private static let retryAfter: TimeInterval = 30

    /// Ephemeral session so signed URLs for fading Moments are never written to URLCache on disk.
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpMaximumConnectionsPerHost = 6
        config.timeoutIntervalForRequest = 15
        return URLSession(configuration: config)
    }()

    private let cache: NSCache<NSURL, UIImage> = {
        let store = NSCache<NSURL, UIImage>()
        store.countLimit = countLimit
        store.totalCostLimit = costLimit
        return store
    }()

    private var loading: [URL: Task<UIImage?, Never>] = [:]
    private var failedAt: [URL: Date] = [:]
    private var warned: (any NSObjectProtocol)?

    private init() {
        warned = NotificationCenter.default.addObserver(
            forName: UIApplication.didReceiveMemoryWarningNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.cache.removeAllObjects()
            }
        }
    }

    func held(_ url: URL) -> UIImage? {
        cache.object(forKey: url as NSURL)
    }

    func picture(_ url: URL) async -> UIImage? {
        if let image = held(url) { return image }
        if let failed = failedAt[url], Date().timeIntervalSince(failed) < Self.retryAfter { return nil }
        if let running = loading[url] { return await running.value }
        let maxPixels = Self.maxPixelSize
        let task = Task.detached(priority: .utility) { [session] () -> UIImage? in
            guard let (data, response) = try? await session.data(from: url),
                  (response as? HTTPURLResponse)?.statusCode ?? 200 < 400 else { return nil }
            return Self.downsample(data: data, maxPixelSize: maxPixels)
        }
        loading[url] = task
        let image = await task.value
        loading[url] = nil
        if let image {
            cache.setObject(image, forKey: url as NSURL, cost: Self.pixelCost(of: image))
            failedAt[url] = nil
        } else {
            failedAt[url] = Date()
        }
        return image
    }

    /// The account signed out (or another signed in): drop every cached image and in-flight fetch.
    func signedOut() {
        loading.values.forEach { $0.cancel() }
        loading = [:]
        cache.removeAllObjects()
        failedAt = [:]
    }

    private nonisolated static func downsample(data: Data, maxPixelSize: Int) -> UIImage? {
        let sourceOptions: [CFString: Any] = [kCGImageSourceShouldCache: false]
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions as CFDictionary) else {
            return UIImage(data: data)?.preparingForDisplay()
        }
        let thumbOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions as CFDictionary) else {
            return UIImage(data: data)?.preparingForDisplay()
        }
        let image = UIImage(cgImage: cgImage)
        return image.preparingForDisplay() ?? image
    }

    private static func pixelCost(of image: UIImage) -> Int {
        guard let cg = image.cgImage else { return 512 * 1024 }
        return max(cg.bytesPerRow * cg.height, 1)
    }
}

/// A 3:4 tile or strip image backed by `ReinventedTilePictures`: instant on cache hit, zero flash on scroll reuse.
struct ReinventedTileImage: View {
    let url: URL?
    @State private var loaded: (url: URL, image: UIImage)?

    private var shown: UIImage? {
        guard let url else { return nil }
        if let loaded, loaded.url == url { return loaded.image }
        return ReinventedTilePictures.shared.held(url)
    }

    var body: some View {
        ZStack {
            Theme.Color.appSurfaceRaised
            if let image = shown {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
            }
        }
        .task(id: url) { await load() }
    }

    private func load() async {
        guard let url else {
            loaded = nil
            return
        }
        if let cached = ReinventedTilePictures.shared.held(url) {
            loaded = (url, cached)
            return
        }
        let image = await ReinventedTilePictures.shared.picture(url)
        guard !Task.isCancelled, let image else { return }
        loaded = (url, image)
    }
}
