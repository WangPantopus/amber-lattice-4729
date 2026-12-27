//
//  ProfileCover.swift
//  Pantopus
//
//  The person's own picture at the top of their profile, in the place of the sky: how it fits a top of any shape (a
//  phone's, an iPad's), and the band that draws it. Android's ProfileCover.kt and the web's cover.ts fit it the same way.
//

import SwiftUI

/// The top of the page as it is on this device: its width over its height, and how much of its width the mark around the
/// portrait takes.
struct ProfileCoverTop: Equatable {
    var shape: CGFloat = 2.2
    var mark: CGFloat = 0.36

    /// How much of a picture shows below the page's top bar: as much as of the sky on a phone, more on a wide window, or
    /// an iPad would show only a strip of it.
    static func belowBar(_ pageWidth: CGFloat, _ topRoom: CGFloat) -> CGFloat {
        min(280, max(80, pageWidth * 0.42 - topRoom))
    }
}

/// Which part of a picture shows in a window of some shape (its width over its height). Parts are in shares of the
/// picture's width and height.
enum ProfileCoverFit {
    /// The shapes a person frames their picture in: this device's own top, or the nearest that is still like a phone's.
    static let shapes: ClosedRange<CGFloat> = 1.8...3

    /// The largest part of this shape the picture holds.
    static func largest(in picture: CGSize, shape: CGFloat) -> CGSize {
        let own = picture.width / max(1, picture.height)
        return own > shape ? CGSize(width: shape / own, height: 1) : CGSize(width: 1, height: own / shape)
    }

    /// The smallest part of this shape that holds the chosen frame, around its middle and inside the picture; the
    /// largest there is when the picture can't hold it.
    static func part(of picture: CGSize, holding frame: ProfileCoverFrameDTO, shape: CGFloat) -> CGRect {
        let most = largest(in: picture, shape: shape)
        // Width and height grow together: how much of the largest part it takes to hold the frame both ways.
        let need = min(1, max(frame.width / most.width, frame.height / most.height))
        return within(
            size: CGSize(width: most.width * need, height: most.height * need),
            middle: CGPoint(x: frame.x + frame.width / 2, y: frame.y + frame.height / 2)
        )
    }

    /// A part of this size as near to this middle as the picture's edges allow.
    static func within(size: CGSize, middle: CGPoint) -> CGRect {
        CGRect(
            x: min(1 - size.width, max(0, middle.x - size.width / 2)),
            y: min(1 - size.height, max(0, middle.y - size.height / 2)),
            width: size.width,
            height: size.height
        )
    }
}

/// How the person has placed the picture so far: how large, and which point of it is in the middle.
struct ProfileCoverCrop: Equatable {
    /// 1 shows as much as fits; 4 is the closest.
    var zoom: CGFloat = 1
    var middle = CGPoint(x: 0.5, y: 0.5)

    static let zooms: ClosedRange<CGFloat> = 1...4

    init() {}

    /// As the picture stands at the top now.
    init(showing cover: ProfileCoverDTO, shape: CGFloat) {
        let picture = CGSize(width: cover.width, height: cover.height)
        let part = ProfileCoverFit.part(of: picture, holding: cover.frame, shape: shape)
        zoom = Self.zooms.clamping(ProfileCoverFit.largest(in: picture, shape: shape).width / part.width)
        middle = CGPoint(x: part.midX, y: part.midY)
    }

    func part(of picture: CGSize, shape: CGFloat) -> CGRect {
        let most = ProfileCoverFit.largest(in: picture, shape: shape)
        return ProfileCoverFit.within(size: CGSize(width: most.width / zoom, height: most.height / zoom), middle: middle)
    }

    /// Enlarged by a pinch and moved by a finger, in a window of this size; it never uncovers an edge.
    func changed(by scale: CGFloat, moved: CGSize, of picture: CGSize, in window: CGSize) -> ProfileCoverCrop {
        guard window.width > 0, window.height > 0 else { return self }
        let shape = window.width / window.height
        var next = self
        next.zoom = Self.zooms.clamping(zoom * scale)
        let part = next.part(of: picture, shape: shape)
        // From where it really is: a middle past what the edges allow would hold the next drag back.
        next.middle = CGPoint(
            x: part.midX - moved.width / window.width * part.width,
            y: part.midY - moved.height / window.height * part.height
        )
        let settled = next.part(of: picture, shape: shape)
        next.middle = CGPoint(x: settled.midX, y: settled.midY)
        return next
    }
}

private extension ClosedRange where Bound == CGFloat {
    func clamping(_ value: CGFloat) -> CGFloat {
        Swift.min(upperBound, Swift.max(lowerBound, value))
    }
}

/// One part of a picture, filling the room it is given.
struct ProfileCoverPart: View {
    let image: Image
    let part: CGRect

    var body: some View {
        GeometryReader { room in
            let whole = CGSize(width: room.size.width / part.width, height: room.size.height / part.height)
            image
                .resizable()
                .frame(width: whole.width, height: whole.height)
                .offset(x: -part.minX * whole.width, y: -part.minY * whole.height)
        }
        .clipped()
    }
}

/// The picture across the top of the page. While it loads, a plain band; if it can't be, `onFail` puts the sky back.
struct ProfileCoverBand: View {
    let cover: ProfileCoverDTO
    let onFail: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        GeometryReader { room in
            CachedAsyncImage(url: cover.url) { phase in
                switch phase {
                case let .success(image):
                    ProfileCoverPart(
                        image: image,
                        part: ProfileCoverFit.part(
                            of: CGSize(width: cover.width, height: cover.height),
                            holding: cover.frame,
                            shape: room.size.width / max(1, room.size.height)
                        )
                    )
                case .failure:
                    Theme.Color.appSurfaceSunken.onAppear(perform: onFail)
                default:
                    Theme.Color.appSurfaceSunken
                }
            }
        }
        .overlay(alignment: .top) { underClock }
        // Pulled past the top, the picture grows with the pull instead of coming away from the edge.
        .visualEffect { band, proxy in
            let pulled = max(0, proxy.frame(in: .scrollView).minY)
            return band.scaleEffect(1 + pulled / max(1, proxy.size.height), anchor: .bottom)
        }
        .accessibilityHidden(true)
    }

    /// The clock and the battery keep their own colour over any picture: black by day, white in the dark.
    private var underClock: some View {
        let shade = colorScheme == .dark ? SkyPalette.black : SkyPalette.white
        return LinearGradient(
            colors: [shade.color(opacity: 0.5), shade.color(opacity: 0)],
            startPoint: .top,
            endPoint: .bottom
        )
        .frame(height: 84)
        .allowsHitTesting(false)
    }
}
