//
//  ProfileWall.swift
//  Pantopus
//
//  "On Maria's wall": what a person has made and what people wrote about them,
//  hung at the front of their page (2026-12-23). The server hangs it
//  from what this viewer may see anyway. The light is the time of day over the
//  person's city: a window by day, low sun at dawn and in the evening, picture
//  lamps at night. You walk along it sideways; a frame opens what it shows.
//  The frames themselves are in ProfileWallFrames.swift. The web's Wall.tsx and
//  Android's ProfileWall.kt draw the same wall.
//

import SwiftUI

struct ProfileWallBlock: View {
    let title: String
    let wall: ProfileWallDTO
    let rings: ProfileRings?
    /// Goes up each time the page is read: pictures that didn't load are tried again.
    var reads = 0
    let onOpen: (ProfilePageLinkDTO) -> Void
    /// Your own page: the empty place opens "Add a piece". Nil for anyone else, and in a preview.
    var onAdd: (() -> Void)?

    /// Pictures that didn't load take their frames down with them.
    @State private var gone: Set<String> = []
    @State private var arrived = false
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Letters and labels grow with the reader's text, so the wall does too.
    @ScaledMetric(relativeTo: .body) private var textScale: CGFloat = 1

    private var light: SkyPalette.Phase {
        ProfileSky(wall.light).phase
    }

    private var look: ProfileWallLook {
        ProfileWallLook(light: light, colors: WallPalette.wall(light, dark: colorScheme == .dark), scale: min(max(textScale, 1), 1.7))
    }

    private var frames: [ProfileWallFrameDTO] {
        wall.frames.filter { frame in
            guard !gone.contains(frame.id) else { return false }
            return switch frame.kind {
            case .picture: frame.pictureURL != nil
            case .letter: !(frame.text ?? "").isEmpty
            case .certificate: true
            case .rings: rings != nil
            }
        }
    }

    private var add: String? {
        onAdd == nil ? nil : wall.add
    }

    var body: some View {
        let frames = frames
        // The rings alone would only repeat the header.
        if add != nil || frames.contains(where: { $0.kind != .rings }) {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                top
                rail
                walk(frames)
                if add != nil, !frames.isEmpty, let note = wall.note {
                    Text(note)
                        .scaledFont(12)
                        .foregroundStyle(look.colors.ink.color(opacity: 0.88))
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Spacing.s5)
                        .padding(.bottom, Spacing.s4)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(ProfileWallPlaster(light: light, dark: colorScheme == .dark, paint: look.colors.paint))
            .clipped()
            .onAppear { arrived = true }
            .onChange(of: reads) { gone = [] }
        } else if !gone.isEmpty {
            // Nothing left to hang until the pictures are tried again.
            Color.clear.frame(height: 0).onChange(of: reads) { gone = [] }
        }
    }

    private var top: some View {
        HStack(spacing: Spacing.s3) {
            Text(title, style: .overline)
                .foregroundStyle(look.colors.ink.color(opacity: 0.9))
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s2)
            if let more = wall.more, let link = more.link {
                Button { onOpen(link) } label: {
                    Text(more.text)
                        .scaledFont(13, weight: .semibold)
                        .foregroundStyle(look.colors.ink.color)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("profileWallMore")
            }
        }
        .padding(.horizontal, Spacing.s5)
        .frame(minHeight: 46)
    }

    /// The picture rail, in brass.
    private var rail: some View {
        LinearGradient(
            colors: [
                look.colors.rail.mixed(with: SkyPalette.white, by: 0.38).color,
                look.colors.rail.color,
                look.colors.rail.mixed(with: SkyPalette.black, by: 0.4).color
            ],
            startPoint: .top,
            endPoint: .bottom
        )
        .frame(height: 3)
        .shadow(color: look.colors.shade.color(opacity: 0.28), radius: 1.5, y: 2)
        .accessibilityHidden(true)
    }

    private func walk(_ frames: [ProfileWallFrameDTO]) -> some View {
        ScrollViewReader { scroller in
            hangings(frames)
                .onChange(of: frames.filter { $0.kind == .picture }.map(\.id)) { was, now in
                    bringIn(was: was, now: now, scroller)
                }
        }
    }

    /// A picture hung while the page is open comes into view: its owner was at the empty place, past the last frame. One
    /// that only fills the place of a picture taken down leaves the wall where it is.
    private func bringIn(was: [String], now: [String], _ scroller: ScrollViewProxy) {
        guard add != nil, let fresh = now.first(where: { !was.contains($0) }),
              fresh != now.last || was.allSatisfy(now.contains) else { return }
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.5)) { scroller.scrollTo(fresh, anchor: .center) }
    }

    private func hangings(_ frames: [ProfileWallFrameDTO]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 30) {
                ForEach(Array(frames.enumerated()), id: \.element.id) { index, frame in
                    spot(frame, at: index)
                        .modifier(ProfileWallArrival(arrived: arrived || reduceMotion, index: index, still: reduceMotion))
                }
                if let add, let onAdd {
                    ProfileWallEmptyPlace(text: add, look: look, onAdd: onAdd)
                    if frames.isEmpty, let note = wall.note {
                        Text(note)
                            .scaledFont(15)
                            .foregroundStyle(look.colors.ink.color)
                            .fixedSize(horizontal: false, vertical: true)
                            .containerRelativeFrame(.horizontal, alignment: .leading) { width, _ in noteWidth(width) }
                            .frame(height: look.hang)
                    }
                }
            }
            .scrollTargetLayout()
            .padding(.bottom, 22)
        }
        .contentMargins(.horizontal, 28, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned)
    }

    /// The words beside the empty place: as wide as the phone leaves them, unless that is too narrow to read.
    private func noteWidth(_ container: CGFloat) -> CGFloat {
        let most = 190 * look.scale
        let room = container - ProfileWallEmptyPlace.width * look.scale - 30
        return room < 110 ? most : min(most, room)
    }

    /// One frame on the shared eye-line with its label under it.
    private func spot(_ frame: ProfileWallFrameDTO, at index: Int) -> some View {
        Button {
            if let link = frame.link { onOpen(link) }
        } label: {
            VStack(spacing: Spacing.s0) {
                ProfileWallHanging(frame: frame, rings: rings, look: look, index: index, lit: arrived) { gone.insert(frame.id) }
                    .frame(height: look.hang)
                ProfileWallLabel(frame: frame, look: look)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(ProfileWallPress())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(frame.spoken)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("profileWall_\(frame.kind.rawValue)_\(index)")
    }
}

/// What every part of the wall draws with.
struct ProfileWallLook {
    let light: SkyPalette.Phase
    let colors: WallPalette.Wall
    /// How much the reader's text size grows what is written on the wall, up to 1.7.
    let scale: CGFloat

    /// The room between the rail and the labels.
    var hang: CGFloat {
        254 * min(scale, 1.45)
    }

    var night: Bool {
        light == .night
    }
}

extension ProfileWallFrameDTO {
    var inkValue: ProfileInk {
        ProfileInk(serverValue: ink)
    }

    /// "Tom Birch, hired Maria"; on a page opened by a link only what they did.
    var writer: String {
        [who?.name, who?.did].compactMap(\.self).joined(separator: ", ")
    }

    /// "Seen · A paid job, signed by Dan Reyes".
    var source: String {
        guard let how, !how.isEmpty else { return inkValue.word }
        return "\(inkValue.word) · \(how)"
    }

    /// Read aloud: the title and year (or a letter's words and writer), then how we know it.
    var spoken: String {
        let what: String = switch kind {
        case .letter: ProfileSourceLine.spokenJoin(text ?? "", writer)
        case .certificate: [title, text].compactMap(\.self).joined(separator: ". ")
        case .picture, .rings: [title, when].compactMap(\.self).joined(separator: ", ")
        }
        return ProfileSourceLine.spokenJoin(what, source)
    }
}

/// The frames settle on their wires as the page opens, one after the other. Still for people who asked for less motion.
private struct ProfileWallArrival: ViewModifier {
    let arrived: Bool
    let index: Int
    let still: Bool

    func body(content: Content) -> some View {
        content
            .rotationEffect(.degrees(arrived ? 0 : -1.6), anchor: .top)
            .opacity(arrived ? 1 : 0)
            .animation(still ? nil : .spring(duration: 0.9, bounce: 0.42).delay(Double(min(index, 5)) * 0.07), value: arrived)
    }
}

/// A frame gives a little under the finger.
private struct ProfileWallPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.15), value: configuration.isPressed)
    }
}

/// The owner's empty place at the end of the wall.
private struct ProfileWallEmptyPlace: View {
    static let width: CGFloat = 154

    let text: String
    let look: ProfileWallLook
    let onAdd: () -> Void

    var body: some View {
        Button(action: onAdd) {
            VStack(spacing: Spacing.s2) {
                Icon(.plus, size: 24, strokeWidth: 1.6, color: look.colors.ink.color)
                Text(text)
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(look.colors.ink.color)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(Spacing.s3)
            .frame(width: Self.width * look.scale)
            .frame(minHeight: 180)
            .overlay {
                RoundedRectangle(cornerRadius: 3)
                    .strokeBorder(look.colors.ink.color(opacity: 0.55), style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(height: look.hang)
        .accessibilityIdentifier("profileWallAdd")
    }
}

/// The plaster and the light on it. A still picture: only the frames move.
private struct ProfileWallPlaster: View {
    let light: SkyPalette.Phase
    let dark: Bool
    let paint: SkyRGB

    var body: some View {
        Canvas { context, size in
            context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(paint.color))
            switch light {
            case .day: day(context, size)
            case .dawn: dawn(context, size)
            case .dusk: dusk(context, size)
            case .night:
                fade(context, size, [
                    (WallPalette.nightTop.color, 0),
                    (WallPalette.nightTop.color(opacity: 0), 0.4),
                    (WallPalette.nightFoot.color, 1)
                ])
            }
            grain(context, size)
        }
        .accessibilityHidden(true)
    }

    /// The sun through a window: two panes across the wall, and a glow at the corner they come from.
    private func day(_ context: GraphicsContext, _ size: CGSize) {
        let pane = WallPalette.windowLight
        let strong = dark ? 0.11 : 0.78
        let (start, end) = Self.line(degrees: 112, size)
        let panes = Gradient(stops: [
            .init(color: pane.color(opacity: 0), location: 0.13),
            .init(color: pane.color(opacity: strong), location: 0.16),
            .init(color: pane.color(opacity: strong), location: 0.27),
            .init(color: pane.color(opacity: strong * 0.2), location: 0.285),
            .init(color: pane.color(opacity: strong * 0.2), location: 0.3),
            .init(color: pane.color(opacity: strong * 0.9), location: 0.315),
            .init(color: pane.color(opacity: strong * 0.9), location: 0.42),
            .init(color: pane.color(opacity: 0), location: 0.47)
        ])
        glow(context, size, at: UnitPoint(x: 0.12, y: -0.1), reach: CGSize(width: 1.2, height: 1.1), [
            ((dark ? WallPalette.dayGlowDark : WallPalette.dayGlow).color(opacity: dark ? 0.24 : 1), 0),
            (WallPalette.dayGlow.color(opacity: dark ? 0.08 : 0.5), 0.34),
            (WallPalette.dayGlow.color(opacity: 0), 0.68)
        ])
        context.fill(Path(CGRect(origin: .zero, size: size)), with: .linearGradient(panes, startPoint: start, endPoint: end))
        let foot = dark ? SkyPalette.black.color(opacity: 0.35) : WallPalette.dayFoot.color(opacity: 0.13)
        fade(context, size, [(foot.opacity(0), 0.58), (foot, 1)])
    }

    private func dawn(_ context: GraphicsContext, _ size: CGSize) {
        glow(context, size, at: UnitPoint(x: 0, y: 0.78), reach: CGSize(width: 1.1, height: 1.2), [
            (WallPalette.dawnGlow.color(opacity: dark ? 0.3 : 1), 0),
            (WallPalette.dawnGlow.color(opacity: dark ? 0.16 : 0.55), 0.3),
            (WallPalette.dawnGlow.color(opacity: 0), 0.66)
        ])
        fade(context, size, [
            (WallPalette.dawnTop.color(opacity: dark ? 0.12 : 0.22), 0),
            (WallPalette.dawnTop.color(opacity: 0), 0.55),
            (WallPalette.dawnFoot.color(opacity: dark ? 0.3 : 0.12), 1)
        ])
    }

    private func dusk(_ context: GraphicsContext, _ size: CGSize) {
        glow(context, size, at: UnitPoint(x: 1.04, y: 0.7), reach: CGSize(width: 1.2, height: 1.3), [
            (WallPalette.duskGlow.color(opacity: dark ? 0.42 : 0.8), 0),
            (WallPalette.duskGlow.color(opacity: dark ? 0.18 : 0.38), 0.34),
            (WallPalette.duskGlow.color(opacity: 0), 0.7)
        ])
        fade(context, size, [
            (WallPalette.duskTop.color(opacity: 0.42), 0),
            (WallPalette.duskTop.color(opacity: 0), 0.62),
            (WallPalette.duskFoot.color(opacity: 0.35), 1)
        ])
    }

    /// Top to bottom.
    private func fade(_ context: GraphicsContext, _ size: CGSize, _ stops: [(Color, CGFloat)]) {
        context.fill(
            Path(CGRect(origin: .zero, size: size)),
            with: .linearGradient(
                Gradient(stops: stops.map { .init(color: $0.0, location: $0.1) }),
                startPoint: .zero,
                endPoint: CGPoint(x: 0, y: size.height)
            )
        )
    }

    /// Light spreading from a point, `reach` of the wall's width and height wide.
    private func glow(
        _ context: GraphicsContext,
        _ size: CGSize,
        at point: UnitPoint,
        reach: CGSize,
        _ stops: [(Color, CGFloat)]
    ) {
        guard size.width > 0, size.height > 0 else { return }
        var layer = context
        let radii = CGSize(width: size.width * reach.width, height: size.height * reach.height)
        let center = CGPoint(x: size.width * point.x, y: size.height * point.y)
        layer.translateBy(x: center.x, y: center.y)
        layer.scaleBy(x: radii.width, y: radii.height)
        layer.fill(
            Path(CGRect(
                x: -center.x / radii.width,
                y: -center.y / radii.height,
                width: size.width / radii.width,
                height: size.height / radii.height
            )),
            with: .radialGradient(
                Gradient(stops: stops.map { .init(color: $0.0, location: $0.1) }),
                center: .zero,
                startRadius: 0,
                endRadius: 1
            )
        )
    }

    /// A very fine grain, so the wall isn't a flat colour. The same specks every time.
    private func grain(_ context: GraphicsContext, _ size: CGSize) {
        var state: UInt64 = 41
        func next() -> CGFloat {
            state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
            return CGFloat(state >> 33) / CGFloat(UInt64(1) << 31)
        }
        var specks = Path()
        for _ in 0..<Int(min(1400, size.width * size.height / 110)) {
            specks.addRect(CGRect(x: next() * size.width, y: next() * size.height, width: 1, height: 1))
        }
        context.fill(specks, with: .color(SkyPalette.black.color(opacity: light == .night || dark ? 0.09 : 0.045)))
    }

    /// The two ends of a gradient at a CSS angle (0 up, clockwise), as the web draws it.
    private static func line(degrees: Double, _ size: CGSize) -> (CGPoint, CGPoint) {
        let angle = degrees * .pi / 180
        let direction = CGPoint(x: sin(angle), y: -cos(angle))
        let half = (abs(size.width * direction.x) + abs(size.height * direction.y)) / 2
        let center = CGPoint(x: size.width / 2, y: size.height / 2)
        return (
            CGPoint(x: center.x - direction.x * half, y: center.y - direction.y * half),
            CGPoint(x: center.x + direction.x * half, y: center.y + direction.y * half)
        )
    }
}
