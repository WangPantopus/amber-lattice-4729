//
//  ChatMediaGrid.swift
//  Pantopus
//
//  The photos and videos of a message in one neat group: one keeps its own
//  shape, two sit side by side, three put the first over two, four make a
//  square and more say how many. A tap opens them all full screen, at the one
//  tapped; a video alone plays where it is.
//

import AVKit
import SwiftUI

struct ChatMediaGrid: View {
    let items: [ChatMediaItem]
    /// Nil while the message is on its way, or while messages are being picked.
    let onOpen: (@MainActor (Int) -> Void)?

    private static let width: CGFloat = 248
    private static let gap: CGFloat = 2

    var body: some View {
        Group {
            if items.count == 1, let item = items.first {
                if item.kind == .video, let onOpen {
                    ChatInlineVideo(item: item) { onOpen(0) }.frame(width: size(of: item).width, height: size(of: item).height)
                } else {
                    tile(0, size: size(of: item))
                }
            } else {
                group
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chatMediaGrid")
    }

    private var group: some View {
        let half = (Self.width - Self.gap) / 2
        let square = CGSize(width: half, height: half)
        return VStack(spacing: Self.gap) {
            if items.count == 3 {
                tile(0, size: CGSize(width: Self.width, height: half))
                HStack(spacing: Self.gap) { tile(1, size: square)
                    tile(2, size: square)
                }
            } else {
                HStack(spacing: Self.gap) { tile(0, size: square)
                    tile(1, size: square)
                }
                if items.count > 3 { HStack(spacing: Self.gap) { tile(2, size: square)
                    tile(3, size: square)
                } }
            }
        }
    }

    /// Its own shape, within what a bubble holds.
    private func size(of item: ChatMediaItem) -> CGSize {
        let ratio = min(1.9, max(0.6, item.ratio ?? 4 / 3))
        return ratio >= 1 ? CGSize(width: Self.width, height: Self.width / ratio) : CGSize(width: 290 * ratio, height: 290)
    }

    private func tile(_ index: Int, size: CGSize) -> some View {
        let item = items[index]
        let more = index == 3 ? items.count - 4 : 0
        return Button { onOpen?(index) } label: {
            ChatMediaStill(item: item)
                .frame(width: size.width, height: size.height)
                .overlay { if item.kind == .video { ChatPlayMark(length: item.lengthLabel) } }
                .overlay(alignment: .topLeading) {
                    if item.kind == .livePhoto {
                        Text("LIVE")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(Color.white)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.black.opacity(0.55), in: Capsule())
                            .padding(6)
                    }
                }
                .overlay {
                    if more > 0 {
                        Color.black.opacity(0.55)
                        Text("+\(more)").font(.system(size: 22, weight: .semibold)).foregroundStyle(Color.white)
                    }
                }
                .clipped()
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(onOpen == nil)
        .accessibilityLabel(label(item, index: index))
        .accessibilityHint(onOpen == nil ? "" : "Opens it full screen")
    }

    private func label(_ item: ChatMediaItem, index: Int) -> String {
        let kind = item.kind == .video ? "Video" : "Photo"
        return items.count > 1 ? "\(kind) \(index + 1) of \(items.count)" : kind
    }
}

/// A photo's small copy, a video's first frame, or the picture just picked while its message is on its way.
struct ChatMediaStill: View {
    let item: ChatMediaItem

    var body: some View {
        if item.url.scheme == ChatPhotoPreviews.scheme {
            picked
        } else if let still = item.stillURL {
            CachedAsyncImage(url: still) { phase in
                if case let .success(image) = phase { image.resizable().scaledToFill() } else { picked }
            }
        } else {
            Color.black.opacity(0.85)
        }
    }

    @ViewBuilder private var picked: some View {
        if let preview = ChatPhotoPreviews.shared.image(for: item.url) {
            Image(uiImage: preview).resizable().scaledToFill()
        } else {
            Theme.Color.appSurfaceSunken
        }
    }
}

struct ChatPlayMark: View {
    let length: String?

    var body: some View {
        ZStack {
            Image(systemName: "play.fill")
                .font(.system(size: 18))
                .foregroundStyle(Color.white)
                .frame(width: 46, height: 46)
                .background(Color.black.opacity(0.5), in: Circle())
            if let length {
                Text(length)
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1)
                    .background(Color.black.opacity(0.55), in: RoundedRectangle(cornerRadius: Radii.xs))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                    .padding(6)
            }
        }
        .accessibilityHidden(true)
    }
}

/// A video in its bubble: its first frame and length, playing where it is on a tap, without waiting for all of it.
struct ChatInlineVideo: View {
    let item: ChatMediaItem
    let onOpen: @MainActor () -> Void
    @State private var player: AVPlayer?

    var body: some View {
        ZStack(alignment: .topTrailing) {
            if let player {
                VideoPlayer(player: player)
                Button {
                    player.pause()
                    onOpen()
                } label: {
                    Icon(.maximize, size: 15, color: Color.white)
                        .frame(width: 32, height: 32)
                        .background(Color.black.opacity(0.5), in: Circle())
                        .hitArea(horizontal: 6, vertical: 6)
                }
                .buttonStyle(.plain)
                .padding(6)
                .accessibilityLabel("Open full screen")
            } else {
                Button(action: play) {
                    ChatMediaStill(item: item)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .overlay { ChatPlayMark(length: item.lengthLabel) }
                        .clipped()
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Play video\(item.lengthLabel.map { ", \($0)" } ?? "")")
                .accessibilityIdentifier("chatVideoPlay")
            }
        }
        .background(Color.black)
        .onDisappear {
            player?.pause()
            player = nil
        }
    }

    private func play() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        let playing = AVPlayer(playerItem: AVPlayerItem(asset: ChatMediaURL.streamingAsset(item.url)))
        player = playing
        playing.play()
    }
}
