//
//  ProfilePieceGallery.swift
//  Pantopus
//
//  The pictures and videos of one piece of work, at the top of its sheet or beside its words (`ProfilePieceSheet`).
//

import SwiftUI

/// The piece's pictures and videos: a big one with "1 of 6" and what it holds, and a strip to choose from (board 8).
/// Without any, the cover (or the drawn one every piece shares).
struct ProfilePieceGallery: View {
    let summary: ProfilePieceDTO
    let items: [ProfilePieceReadDTO.Attachment]
    /// Its side's width beside the words, where the big picture is 4:3 with rounded corners; nil in one column, where
    /// it is 290 pt tall, edge to edge.
    var besideWidth: CGFloat?
    let onOpen: (Int) -> Void

    /// The big picture's height beside the words, `width` across.
    static func besideHeight(_ width: CGFloat) -> CGFloat {
        min(max(290, width * 3 / 4), 600)
    }

    @State private var shown = 0

    /// "5 photos · 1 video", counted from what the gallery holds (the counts on the piece when it holds none).
    private var holds: String? {
        guard !items.isEmpty else { return ProfilePieceRow.mediaText(summary.media, kinds: [.photos, .videos]) }
        let photos = items.filter { $0.kind == "photo" }.count
        let videos = items.count - photos
        let parts = [(photos, "photo"), (videos, "video")].filter { $0.0 > 0 }.map { "\($0.0) \($0.1)\($0.0 == 1 ? "" : "s")" }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        VStack(spacing: Spacing.s2) {
            ZStack(alignment: .bottom) {
                if items.isEmpty {
                    ProfilePiecePicture(url: summary.coverURL)
                } else {
                    TabView(selection: $shown) {
                        ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                            Button { onOpen(index) } label: { picture(item).pointerCardHover(cornerRadius: 0) }
                                .buttonStyle(.plain)
                                .tag(index)
                                .accessibilityLabel(spoken(item, index))
                                .accessibilityHint(item.kind == "video" ? "Plays it" : "Opens it full screen")
                        }
                    }
                    .tabViewStyle(.page(indexDisplayMode: .never))
                }
                HStack {
                    if items.count > 1 {
                        ProfileGalleryTag(text: "\(shown + 1) of \(items.count)")
                    }
                    Spacer(minLength: 0)
                    if let media = holds {
                        ProfileGalleryTag(text: media)
                    }
                }
                .padding(10)
                .accessibilityHidden(true)
            }
            .frame(height: besideWidth.map(Self.besideHeight) ?? 290)
            .clipShape(RoundedRectangle(cornerRadius: besideWidth == nil ? 0 : Radii.xl, style: .continuous))
            if items.count > 1 {
                ScrollViewReader { reader in
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: Spacing.s2) {
                            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                                Button { shown = index } label: { thumb(item, chosen: index == shown).pointerLift(cornerRadius: 8) }
                                    .buttonStyle(.plain)
                                    .id(index)
                                    .accessibilityLabel(spoken(item, index))
                                    .accessibilityAddTraits(index == shown ? .isSelected : [])
                            }
                        }
                        .padding(.horizontal, Spacing.s4)
                    }
                    .onChange(of: shown) { _, index in
                        withAnimation(.easeOut(duration: 0.2)) { reader.scrollTo(index, anchor: .center) }
                    }
                }
            }
        }
    }

    private func picture(_ item: ProfilePieceReadDTO.Attachment) -> some View {
        ZStack {
            if item.kind == "video" {
                ProfileVideoBackdrop(url: item.thumbnailURL.flatMap(URL.init(string:)))
                ProfilePlayMark(size: 54)
            } else {
                ProfilePiecePicture(url: URL(string: item.url))
            }
        }
    }

    private func thumb(_ item: ProfilePieceReadDTO.Attachment, chosen: Bool) -> some View {
        ZStack {
            if item.kind == "video" {
                ProfileVideoBackdrop(url: item.thumbnailURL.flatMap(URL.init(string:)))
                ProfilePlayMark(size: 22)
            } else {
                ProfilePiecePicture(url: URL(string: item.thumbnailURL ?? item.url))
            }
        }
        .frame(width: 56, height: 44)
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .stroke(chosen ? Theme.Color.appText : Color.clear, lineWidth: 2)
        )
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private func spoken(_ item: ProfilePieceReadDTO.Attachment, _ index: Int) -> String {
        let what = item.title ?? (item.kind == "video" ? "Video" : "Photo")
        return "\(what), \(index + 1) of \(items.count)"
    }
}

/// "1 of 6" and "5 photos · 1 video" on a picture: light words on a dark pill, the same in light and dark mode.
private struct ProfileGalleryTag: View {
    let text: String

    var body: some View {
        Text(text)
            .scaledFont(11, weight: .semibold)
            .foregroundStyle(Theme.Color.appSurface)
            .padding(.horizontal, 9)
            .padding(.vertical, 4)
            .background(Theme.Color.appText.opacity(0.82), in: Capsule())
            .environment(\.colorScheme, .light)
            // Over a picture: the words grow with the reader's size up to what the picture can hold.
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
}
