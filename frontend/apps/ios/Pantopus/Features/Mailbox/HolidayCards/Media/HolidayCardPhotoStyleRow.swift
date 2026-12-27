//
//  HolidayCardPhotoStyleRow.swift
//  Pantopus
//
//  The studio's STYLE row (photo styles, 2026-11-30): one row of still previews that scrolls sideways, Photo only's
//  three frames first, then the decorated styles the server offers by family, each with its name under it and the
//  chosen one ringed. Gilded Word is one tile for its three words; the word is picked under the card.
//

import SwiftUI
import UIKit

/// A tile: one of the three frames, or a decorated style (a group's first standing for the group).
enum HolidayCardPhotoLook: Hashable, Identifiable {
    case frame(CardPhotoFrame)
    case style(CardPhotoStyle)

    var id: String {
        switch self {
        case let .frame(frame): frame.rawValue
        case let .style(style): style.group ?? style.id
        }
    }

    var title: String {
        switch self {
        case let .frame(frame): frame.title
        case let .style(style): style.title
        }
    }

    var family: String {
        switch self {
        case .frame: "Photo only"
        case let .style(style): style.family
        }
    }
}

struct HolidayCardPhotoStyleRow: View {
    let frames: [CardPhotoFrame]
    let styles: [CardPhotoStyle]
    /// The chosen frame, or the frame under the chosen style.
    let frame: CardPhotoFrame
    let style: CardPhotoStyle?
    /// The photo, small, for the previews; nil before one is chosen.
    let photo: UIImage?
    /// The photo's shape where a style leaves it free.
    let aspect: CGFloat
    let caption: String
    let year: Int
    let choose: (HolidayCardPhotoLook) -> Void

    private static let tileWidth: CGFloat = 66

    var body: some View {
        ScrollViewReader { reader in
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: Spacing.s4) {
                    ForEach(sections, id: \.family) { section in
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Text(verbatim: section.family.uppercased())
                                .font(.system(size: 11, weight: .semibold))
                                .tracking(1)
                                .foregroundStyle(HolidayCardDesk.muted(.dark))
                                .accessibilityHidden(true)
                            HStack(alignment: .top, spacing: Spacing.s2) {
                                ForEach(section.looks) { look in
                                    tile(look).id(look.id)
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s1)
            }
            .onAppear { reader.scrollTo(selectedId, anchor: .center) }
        }
    }

    private var selectedId: String {
        style.map { $0.group ?? $0.id } ?? frame.rawValue
    }

    private var sections: [(family: String, looks: [HolidayCardPhotoLook])] {
        var out: [(family: String, looks: [HolidayCardPhotoLook])] = [("Photo only", frames.map { .frame($0) })]
        var seenGroups = Set<String>()
        for each in styles {
            if let group = each.group {
                guard !seenGroups.contains(group) else { continue }
                seenGroups.insert(group)
            }
            if let last = out.indices.last, out[last].family == each.family {
                out[last].looks.append(.style(each))
            } else {
                out.append((each.family, [.style(each)]))
            }
        }
        return out.filter { !$0.looks.isEmpty }
    }

    private func tile(_ look: HolidayCardPhotoLook) -> some View {
        let chosen = look.id == selectedId
        let width = Self.tileWidth
        return Button { choose(look) } label: {
            VStack(spacing: 6) {
                preview(look)
                    .frame(width: width, height: width / CardTableShape.aspect)
                    .clipShape(RoundedRectangle(cornerRadius: 2, style: .continuous))
                    .padding(3)
                    .overlay(
                        RoundedRectangle(cornerRadius: 5, style: .continuous)
                            .strokeBorder(chosen ? MailPaper.cardNote : Color.clear, lineWidth: 2)
                    )
                    .pointerLift(cornerRadius: 5)
                Text(look.title)
                    .font(.system(size: 12, weight: chosen ? .semibold : .medium))
                    .foregroundStyle(chosen ? HolidayCardDesk.text(.dark) : HolidayCardDesk.muted(.dark))
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(width: width + 14)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(look.title)
        .accessibilityAddTraits(chosen ? [.isSelected] : [])
        .accessibilityIdentifier("photoStudioFrame-\(look.id)")
    }

    private func preview(_ look: HolidayCardPhotoLook) -> some View {
        let tileStyle: CardPhotoStyle? = if case let .style(each) = look { each } else { nil }
        let tileFrame: CardPhotoFrame = if case let .frame(each) = look { each } else { tileStyle?.frame ?? .heirloom }
        return CardPhotoFrontFace(
            frame: tileFrame,
            photo: photo,
            aspect: tileStyle.map { HolidayCardPhotoShapes.aspect(for: $0, free: aspect) } ?? aspect,
            caption: caption,
            year: year,
            mailedOn: nil,
            paperGrain: CardTableSmallArt.shared.paperGrain,
            grainOpacity: 0.25,
            // The group's chosen word when it is the chosen tile, else its first.
            style: tileStyle.map { each in style.flatMap { $0.group != nil && $0.group == each.group ? $0 : nil } ?? each },
            small: true
        )
        .equatable()
    }
}

/// The shapes a style allows: portrait (4:5) or square (1:1) when it fixes one, any of the server's otherwise.
enum HolidayCardPhotoShapes {
    static func aspect(for style: CardPhotoStyle, free: CGFloat) -> CGFloat {
        switch style.shape {
        case .portrait: 4 / 5
        case .square: 1
        case .landscape: 4 / 3
        case .any: free
        }
    }

    /// The shape ids a style lets the sender choose from; nil for any.
    static func allowed(_ style: CardPhotoStyle?) -> Set<String>? {
        guard let style, style.shape != .any else { return nil }
        return [style.shape.rawValue]
    }

    /// The shape the photo has where a style leaves it free: the one chosen, else its own orientation's.
    static func freeAspect(shapeId: String?, image: UIImage?, shapes: [HolidayCardPhotoCardSpec.Shape]) -> CGFloat {
        if let shapeId, let chosen = shapes.first(where: { $0.id == shapeId }) { return CGFloat(chosen.aspect) }
        guard let image, image.size.height > 0 else { return 0.8 }
        let ratio = image.size.width / image.size.height
        let id = ratio > 1.1 ? "landscape" : ratio < 0.9 ? "portrait" : "square"
        return CGFloat(shapes.first { $0.id == id }?.aspect ?? 0.8)
    }

    /// The photo at a size for the row's previews, made away from the main thread.
    static func small(_ image: UIImage?) async -> UIImage? {
        guard let image else { return nil }
        let size = CGSize(width: 320, height: 320 * image.size.height / max(1, image.size.width))
        return await image.byPreparingThumbnail(ofSize: size) ?? image
    }
}

/// Gilded Word's three words under the card in the studio: one picks the style.
struct HolidayCardPhotoWordChoice: View {
    let chosen: CardPhotoStyle
    let offered: [CardPhotoStyle]
    let pick: (CardPhotoStyle) -> Void

    var body: some View {
        HStack(spacing: Spacing.s2) {
            ForEach(CardPhotoStyles.group(of: chosen).filter { each in offered.contains { $0.id == each.id } }) { each in
                HolidayCardPaperButton(title: each.word ?? each.name, isPressed: each.id == chosen.id) { pick(each) }
                    .accessibilityIdentifier("photoStudioWord-\(each.id)")
            }
        }
    }
}
