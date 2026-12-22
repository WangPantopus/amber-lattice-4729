//
//  MomentsLibraryCell.swift
//  Pantopus
//
//  One photo or video in the library's grid, with the two marks it shares with the picked ones beside it
//  (`MomentsLibraryPicked.swift`): a video's length and the number it was picked as.
//

import Photos
import SwiftUI

/// One photo or video in the grid; a video shows its length, and one too long to post can't be chosen.
struct MomentsLibraryCell: View {
    let asset: PHAsset
    let isOpening: Bool
    /// "Select" is on, and this one's place among the ones picked (1 posts first).
    var selecting = false
    var order: Int?
    let onTap: () -> Void

    var body: some View {
        let tooLong = asset.mediaType == .video
            && asset.duration > MomentsMediaExport.longestVideoSeconds + MomentsMediaExport.videoSecondsTolerance
        Button(action: onTap) {
            MomentsLibraryThumbnail(asset: asset)
                .aspectRatio(1, contentMode: .fit)
                .overlay(alignment: .bottomTrailing) {
                    MomentsLibraryLength(asset: asset)
                }
                .overlay {
                    if tooLong { Color.black.opacity(0.55) }
                    if isOpening { ProgressView().tint(.white) }
                    if order != nil { Color.white.opacity(0.18) }
                }
                .overlay(alignment: .topTrailing) {
                    if selecting, !tooLong { MomentsLibraryBadge(order: order).padding(6) }
                }
                .contentShape(Rectangle())
                .pointerLift(cornerRadius: 0)
        }
        .buttonStyle(.plain)
        .disabled(tooLong)
        .accessibilityLabel(label(tooLong: tooLong) + (order.map { ", picked, number \($0)" } ?? ""))
        .accessibilityAddTraits(order == nil ? [] : .isSelected)
    }

    private func label(tooLong: Bool) -> String {
        guard asset.mediaType == .video else { return "Photo" }
        let length = MomentsLibraryLength.words(asset)
        return tooLong ? "Video, \(length), too long to post" : "Video, \(length)"
    }
}

/// A video's length, on its picture's corner; nothing on a photo.
struct MomentsLibraryLength: View {
    let asset: PHAsset

    var body: some View {
        if asset.mediaType == .video {
            Text(Self.words(asset))
                .font(.system(size: 12, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(.white)
                .shadow(color: .black.opacity(0.6), radius: 1)
                .padding(6)
        }
    }

    static func words(_ asset: PHAsset) -> String {
        let seconds = Int(asset.duration.rounded())
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}

/// An empty ring until it's picked, then its number.
struct MomentsLibraryBadge: View {
    let order: Int?

    var body: some View {
        ZStack {
            Circle().fill(order == nil ? Color.black.opacity(0.25) : Theme.Color.primarySolid)
            Circle().strokeBorder(Color.white, lineWidth: 1.5)
            if let order {
                Text("\(order)")
                    .font(.system(size: 13, weight: .bold))
                    .monospacedDigit()
                    .foregroundStyle(.white)
            }
        }
        .frame(width: 24, height: 24)
    }
}
