//
//  SharedThing.swift
//  PantopusShare
//
//  What is being shared, large, above the cards on an iPad and the open iPhone
//  Duo: the photo or the video's first frame whole, with how many there are; a
//  link's page title and site; the first of the words. A phone's sheet has no
//  room for it: there the cards alone show it, small.
//

import SwiftUI

enum ShareThing: Equatable {
    case media(photos: Int, videos: Int)
    /// A page's title and its site; both nil until they are read.
    case link(title: String?, site: String?)
    case words(String)

    /// The most height it is worth on the sheet.
    var tallest: CGFloat {
        switch self {
        case .media: 420
        case .link, .words: 240
        }
    }

    /// "5 photos", when there is more than the one that shows.
    var count: String? {
        guard case let .media(photos, videos) = self, photos + videos > 1 else { return nil }
        if videos == 0 { return "\(photos) photos" }
        return photos == 0 ? "\(videos) videos" : "\(photos + videos) photos and videos"
    }

    var spoken: String {
        switch self {
        case let .media(photos, _): count ?? (photos > 0 ? "A photo" : "A video")
        case let .link(title, site): [title, site].compactMap { $0 }.joined(separator: ", ")
        case let .words(words): words
        }
    }
}

struct SharedThing: View {
    let thing: ShareThing
    /// The first photo, or the first video's first frame, once it is copied.
    let picture: UIImage?
    /// `picture` is a video's.
    let isVideo: Bool
    let height: CGFloat

    private static let corner = RoundedRectangle(cornerRadius: 14, style: .continuous)

    var body: some View {
        ZStack {
            switch thing {
            case .media:
                if let picture { photo(picture).transition(.opacity) } else { waiting.transition(.opacity) }
            case let .link(title, site):
                if let words = title ?? site { page(words, site: title == nil ? nil : site).transition(.opacity) }
            case let .words(words):
                if !words.isEmpty { note(words).transition(.opacity) }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .animation(.easeOut(duration: 0.2), value: thing)
        .animation(.easeOut(duration: 0.2), value: picture == nil)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(thing.spoken)
        // A link has no words until it is read.
        .accessibilityHidden(thing.spoken.isEmpty)
        .accessibilityIdentifier("shareIn.thing")
    }

    /// Until the picture is there, and where none can be made from the file: its place, quietly.
    private var waiting: some View {
        Self.corner
            .fill(ShareColor.ghost)
            .overlay {
                Image(systemName: isOnlyVideo ? "video" : "photo")
                    .font(.system(size: 28))
                    .foregroundStyle(.secondary)
            }
            .aspectRatio(4 / 3, contentMode: .fit)
    }

    private var isOnlyVideo: Bool {
        if case .media(photos: 0, _) = thing { true } else { false }
    }

    /// Whole, and never larger than its own pixels. What is drawn on it goes by the picture, so the most it may take comes
    /// last: that frame is as wide as the sheet has room for.
    private func photo(_ picture: UIImage) -> some View {
        Image(uiImage: picture)
            .resizable()
            .scaledToFit()
            .clipShape(Self.corner)
            .overlay(Self.corner.stroke(ShareColor.line, lineWidth: 0.5))
            .overlay {
                if isVideo {
                    Image(systemName: "play.fill")
                        .font(.system(size: 22))
                        .foregroundStyle(.white)
                        .frame(width: 56, height: 56)
                        .background(.black.opacity(0.45), in: Circle())
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if let count = thing.count {
                    Text(count)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .fixedSize()
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(.black.opacity(0.55), in: Capsule())
                        .padding(10)
                }
            }
            .shadow(color: .black.opacity(0.12), radius: 8, y: 4)
            .frame(maxWidth: picture.size.width, maxHeight: picture.size.height)
    }

    /// A page: its site above, its title below. Without a title, the site alone.
    private func page(_ title: String, site: String?) -> some View {
        card {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "link")
                    if let site { Text(site).lineLimit(1) }
                }
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(ShareColor.fill)
                Spacer(minLength: 0)
                Text(title)
                    .font(.system(size: height < 200 ? 20 : 26, weight: .bold))
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func note(_ words: String) -> some View {
        card {
            Text(words)
                .font(.system(size: height < 200 ? 17 : 20))
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func card(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .multilineTextAlignment(.leading)
            .padding(20)
            .frame(maxWidth: 480, maxHeight: .infinity)
            .background(ShareColor.paper, in: Self.corner)
            .overlay(Self.corner.stroke(ShareColor.line, lineWidth: 0.5))
            .shadow(color: .black.opacity(0.12), radius: 8, y: 4)
    }
}
