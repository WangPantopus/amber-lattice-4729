//
//  ProfileWallFrames.swift
//  Pantopus
//
//  What hangs on the wall (ProfileWall.swift). A frame is told by its ink: Said
//  is a print pinned up by its owner, Signed a brass frame, Seen a solid one,
//  and the word is always on the label too. A picture keeps its own shape, so
//  nothing is cropped to fit a pattern.
//

import SwiftUI

/// One thing on the eye-line: its wires, its frame and, at night, its lamp and the pool of light under it.
struct ProfileWallHanging: View {
    let frame: ProfileWallFrameDTO
    let rings: ProfileRings?
    let look: ProfileWallLook
    let index: Int
    /// The wall has arrived: the lamps come on.
    let lit: Bool
    let onGone: () -> Void

    private var lampDelay: Double {
        0.45 + Double(min(index, 5)) * 0.09
    }

    var body: some View {
        framed
            .frame(maxHeight: .infinity)
            .background {
                GeometryReader { proxy in
                    if look.night { pool(proxy.size) }
                    if frame.inkValue != .said { wire(proxy.size) }
                }
            }
            .accessibilityHidden(true)
    }

    @ViewBuilder private var framed: some View {
        let shade = look.colors.shade
        let fall = look.colors.fall
        switch frame.inkValue {
        case .said:
            inside
                .padding(.init(top: 9, leading: 9, bottom: frame.kind == .picture ? 26 : 9, trailing: 9))
                .background {
                    Rectangle()
                        .fill(WallPalette.photoPaper.color)
                        .shadow(color: shade.color(opacity: 0.32), radius: 7, x: fall.width, y: fall.height)
                        .shadow(color: shade.color(opacity: 0.28), radius: 1.5, x: 1, y: 2)
                }
                .overlay(alignment: .top) { pin.offset(y: -5) }
                .rotationEffect(.degrees(index.isMultiple(of: 2) ? -1.1 : 1))
        case .signed, .seen:
            let signed = frame.inkValue == .signed
            matted
                .padding(signed ? 6 : 7)
                .background {
                    Rectangle()
                        .fill(LinearGradient(
                            stops: signed ? WallPalette.brass : WallPalette.wood,
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ))
                        .shadow(color: shade.color(opacity: 0.42), radius: 9, x: fall.width, y: fall.height)
                        .shadow(color: shade.color(opacity: 0.35), radius: 2, x: fall.width * 0.3, y: fall.height * 0.3)
                }
                .overlay { if look.night { lamplight } }
                .overlay(alignment: .top) { if look.night { lamp } }
        }
    }

    /// A framed picture has its mat; paper goes into the frame as it is.
    @ViewBuilder private var matted: some View {
        if frame.kind == .picture {
            inside
                .padding(3)
                .background(WallPalette.matEdge.color)
                .padding(10)
                .background(WallPalette.mat.color)
                .overlay { Rectangle().strokeBorder(SkyPalette.black.color(opacity: 0.16), lineWidth: 1) }
        } else {
            inside
        }
    }

    @ViewBuilder private var inside: some View {
        switch frame.kind {
        case .picture:
            if let url = frame.pictureURL { ProfileWallPicture(url: url, first: index == 0, onGone: onGone).id(url) }
        case .letter:
            ProfileWallLetter(frame: frame, scale: look.scale)
        case .certificate:
            ProfileWallCertificate(frame: frame, scale: look.scale)
        case .rings:
            if let rings { ProfileWallRingsPrint(rings: rings, words: frame.text, scale: look.scale) }
        }
    }

    /// Two wires from the rail to the frame's upper corners; the frame hides where they end.
    private func wire(_ size: CGSize) -> some View {
        Path { path in
            for x in [0.2, 0.8] {
                path.move(to: CGPoint(x: size.width / 2, y: 0))
                path.addLine(to: CGPoint(x: size.width * x, y: size.height * 0.3))
            }
        }
        .stroke(look.colors.ink.color(opacity: 0.36), lineWidth: 0.8)
    }

    private var pin: some View {
        Circle()
            .fill(RadialGradient(
                colors: WallPalette.pinBrass,
                center: UnitPoint(x: 0.34, y: 0.3),
                startRadius: 0,
                endRadius: 8
            ))
            .frame(width: 11, height: 11)
            .shadow(color: look.colors.shade.color(opacity: 0.5), radius: 1.5, x: 2, y: 3)
    }

    /// The picture lamp on the frame's upper edge.
    private var lamp: some View {
        ZStack(alignment: .top) {
            Rectangle().fill(WallPalette.lampBrass[1]).frame(width: 3, height: 8)
            Capsule()
                .fill(LinearGradient(colors: WallPalette.lampBrass, startPoint: .top, endPoint: .bottom))
                .frame(height: 6)
                .padding(.top, 6)
                .shadow(color: WallPalette.lampGlow.color(opacity: 0.75), radius: 7, y: 3)
        }
        .frame(width: lampWidth)
        .offset(y: -15)
        .opacity(lit ? 1 : 0)
        .animation(.easeOut(duration: 0.7).delay(lampDelay), value: lit)
    }

    private var lampWidth: CGFloat {
        switch frame.kind {
        case .picture: 96
        case .letter, .certificate: 86 * look.scale
        case .rings: 74 * look.scale
        }
    }

    private var lamplight: some View {
        LinearGradient(
            stops: [
                .init(color: WallPalette.lampGlow.color(opacity: 0.4), location: 0),
                .init(color: WallPalette.lampGlow.color(opacity: 0.1), location: 0.38),
                .init(color: WallPalette.nightFoot.color(opacity: 0.2), location: 1)
            ],
            startPoint: .top,
            endPoint: .bottom
        )
        .blendMode(.softLight)
        .allowsHitTesting(false)
    }

    private func pool(_ size: CGSize) -> some View {
        Ellipse()
            .fill(EllipticalGradient(
                stops: [
                    .init(color: WallPalette.lamp.color(opacity: 0.46), location: 0),
                    .init(color: WallPalette.lamp.color(opacity: 0.17), location: 0.46),
                    .init(color: WallPalette.lamp.color(opacity: 0), location: 1)
                ],
                center: .center,
                startRadiusFraction: 0,
                endRadiusFraction: 0.5
            ))
            .frame(width: size.width * 1.52, height: size.height * 1.58)
            .position(x: size.width / 2, y: size.height * 0.38)
            .opacity(lit ? 1 : 0)
            .animation(.easeOut(duration: 0.8).delay(lampDelay), value: lit)
    }
}

/// A piece's picture in its own shape, from 3:4 to 8:5; each covers about the same wall, the first a little more.
private struct ProfileWallPicture: View {
    let url: URL
    let first: Bool
    let onGone: () -> Void

    @State private var image: UIImage?

    private static let pixels = 760

    init(url: URL, first: Bool, onGone: @escaping () -> Void) {
        self.url = url
        self.first = first
        self.onGone = onGone
        _image = State(initialValue: PantopusImagePipeline.shared.cachedImage(for: url, maxPixelSize: Self.pixels))
    }

    static func box(_ ratio: CGFloat?, first: Bool) -> CGSize {
        let shape = min(1.6, max(0.75, ratio ?? 4 / 3))
        let height = min(162, ((first ? 26500 : 22000) / shape).squareRoot())
        return CGSize(width: (height * shape).rounded(), height: height.rounded())
    }

    var body: some View {
        let ratio = image.flatMap { $0.size.height > 0 ? $0.size.width / $0.size.height : nil }
        let box = Self.box(ratio, first: first)
        ZStack {
            WallPalette.photoWaiting.color
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .transition(.opacity)
            }
        }
        .frame(width: box.width, height: box.height)
        .clipped()
        .task(id: url) {
            guard image == nil else { return }
            let loaded = await PantopusImagePipeline.shared.image(for: url, maxPixelSize: Self.pixels)
            guard !Task.isCancelled else { return }
            if let loaded {
                withAnimation(.easeOut(duration: 0.25)) { image = loaded }
            } else {
                onGone()
            }
        }
    }
}

/// A line someone wrote, on paper: upright serif, since italics are the person's own words on this page.
private struct ProfileWallLetter: View {
    let frame: ProfileWallFrameDTO
    let scale: CGFloat

    private var words: String {
        frame.text ?? ""
    }

    private var long: Bool {
        words.count > 80
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("\u{201C}\(words)\u{201D}")
                .scaledFont(long ? 14 : 15.5, design: .serif)
                .lineSpacing(3)
                .foregroundStyle(WallPalette.words.color)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            HStack(spacing: 7) {
                if let url = frame.who?.portraitURL.flatMap(URL.init(string:)) {
                    CachedAsyncImage(url: url, maxPixelSize: 90) { phase in
                        if let image = phase.image {
                            image.resizable().scaledToFill()
                        } else {
                            Color.clear
                        }
                    }
                    .frame(width: 22, height: 22)
                    .clipShape(Circle())
                }
                Text(frame.writer)
                    .scaledFont(11, weight: .medium)
                    .foregroundStyle(WallPalette.quietWords.color)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .multilineTextAlignment(.leading)
        .padding(.init(top: 18, leading: 16, bottom: 14, trailing: 16))
        .frame(width: (long ? 220 : 180) * scale, alignment: .leading)
        .frame(minHeight: 164)
        .fixedSize(horizontal: false, vertical: true)
        .background(LinearGradient(colors: WallPalette.letterPaper, startPoint: .topLeading, endPoint: .bottomTrailing))
        .overlay { Rectangle().strokeBorder(WallPalette.words.color(opacity: 0.12), lineWidth: 1) }
    }
}

/// A certificate, with the Pantopus check pressed into one we verified.
private struct ProfileWallCertificate: View {
    let frame: ProfileWallFrameDTO
    let scale: CGFloat

    var body: some View {
        VStack(spacing: Spacing.s2) {
            Text("CERTIFICATE")
                .scaledFont(8, weight: .semibold)
                .tracking(1.1)
                .foregroundStyle(WallPalette.certificateLine.color)
            Text(frame.title)
                .scaledFont(15, weight: .semibold, design: .serif)
                .foregroundStyle(WallPalette.words.color)
                .lineLimit(4)
            Spacer(minLength: 0)
            if let until = frame.text {
                Text(until)
                    .scaledFont(10)
                    .foregroundStyle(WallPalette.quietWords.color)
                    .lineLimit(2)
                    .padding(.horizontal, 24)
            }
        }
        .multilineTextAlignment(.center)
        .padding(18)
        .frame(width: 204 * scale)
        .frame(minHeight: 152)
        .fixedSize(horizontal: false, vertical: true)
        .overlay { Rectangle().strokeBorder(WallPalette.certificateLine.color(opacity: 0.75), lineWidth: 1).padding(7) }
        .overlay(alignment: .bottomTrailing) {
            if frame.inkValue == .signed { seal.padding(12) }
        }
        .background(RadialGradient(
            colors: WallPalette.certificatePaper,
            center: UnitPoint(x: 0.5, y: 0.3),
            startRadius: 0,
            endRadius: 130 * scale
        ))
    }

    private var seal: some View {
        ZStack {
            Circle().fill(WallPalette.seal.color)
            Circle()
                .strokeBorder(SkyPalette.white.color, style: StrokeStyle(lineWidth: 0.9, dash: [1.4, 1.6]))
                .padding(3)
            Icon(.check, size: 14, strokeWidth: 3, color: SkyPalette.white.color)
        }
        .frame(width: 27, height: 27)
    }
}

/// The person's rings as a print: every lane's lines over a faint guide a year, no ticks or words.
private struct ProfileWallRingsPrint: View {
    let rings: ProfileRings
    let words: String?
    let scale: CGFloat

    var body: some View {
        VStack(spacing: Spacing.s2) {
            Canvas { context, size in draw(context, side: min(size.width, size.height)) }
                .frame(width: 138, height: 138)
            if let words {
                Text(words.uppercased())
                    .scaledFont(9, weight: .medium)
                    .tracking(1.1)
                    .foregroundStyle(WallPalette.quietWords.color)
            }
        }
        .padding(.vertical, 13)
        .frame(width: max(166, 120 * scale))
        .background(WallPalette.ringsPaper.color)
        .overlay { Rectangle().strokeBorder(SkyPalette.black.color(opacity: 0.1), lineWidth: 1) }
    }

    private func draw(_ context: GraphicsContext, side: CGFloat) {
        let years = rings.years
        guard !years.isEmpty else { return }
        let unit = side / 120
        let center = CGPoint(x: side / 2, y: side / 2)
        let inner: CGFloat = 11
        let pitch = (56 - inner) / CGFloat(years.count)
        let lanePitch = pitch * 0.27
        let width = min(2.4, max(0.7, lanePitch * 0.62)) * unit
        let colors: [ProfileLane: Color] = [
            .home: WallPalette.home.color, .work: WallPalette.work.color, .others: WallPalette.others.color
        ]
        for (index, year) in years.enumerated() {
            let radius = inner + CGFloat(index) * pitch
            let guide = RingStroke.arc(center: center, radius: (radius + lanePitch) * unit, start: 0, end: 12)
            context.stroke(guide, with: .color(WallPalette.ringsGuide.color), lineWidth: 0.5 * unit)
            for (place, lane) in ProfileLane.allCases.enumerated() {
                guard let rows = rings.lanes[lane], index < rows.count, let color = colors[lane] else { continue }
                for run in rings.runs(of: rows[index], year: year) {
                    let path = RingStroke.arc(
                        center: center,
                        radius: (radius + CGFloat(place) * lanePitch) * unit,
                        start: run.start,
                        end: run.end
                    )
                    context.stroke(path, with: .color(color), style: RingStroke.style(run.ink, seen: width, thin: width * 0.5))
                }
            }
        }
    }
}

/// The label beside a picture in a museum: what it is, the year, and how we know.
struct ProfileWallLabel: View {
    let frame: ProfileWallFrameDTO
    let look: ProfileWallLook

    var body: some View {
        ProfileWallLabelWidth(least: 120, most: 214 * look.scale) {
            VStack(alignment: .leading, spacing: 2) {
                title
                    .lineLimit(2)
                    .foregroundStyle(WallPalette.labelInk.color)
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    glyph
                    Text(frame.source)
                        .scaledFont(11)
                        .foregroundStyle(WallPalette.labelQuiet.color)
                        .lineLimit(3)
                }
            }
            .multilineTextAlignment(.leading)
            .padding(.init(top: 7, leading: 10, bottom: 8, trailing: 10))
            .frame(minWidth: 120, alignment: .leading)
        }
        .background {
            RoundedRectangle(cornerRadius: 3)
                .fill(LinearGradient(colors: WallPalette.labelPaper, startPoint: .top, endPoint: .bottom))
                .shadow(color: look.colors.shade.color(opacity: 0.34), radius: 1.5, x: 1, y: 2)
        }
    }

    private var title: some View {
        let year = frame.when.map { Text(", \($0)").foregroundStyle(WallPalette.labelQuiet.color).fontWeight(.regular) }
        return (Text(frame.title) + (year ?? Text("")))
            .scaledFont(12.5, weight: .semibold)
    }

    private var glyph: some View {
        ZStack {
            switch frame.inkValue {
            case .seen:
                Circle().fill(WallPalette.labelInk.color)
            case .signed:
                Circle().strokeBorder(WallPalette.labelInk.color, lineWidth: 1.4)
                Circle().fill(WallPalette.labelInk.color).frame(width: 2.4, height: 2.4)
            case .said:
                Circle().strokeBorder(WallPalette.labelQuiet.color, style: StrokeStyle(lineWidth: 1.3, dash: [1.4, 1.5]))
            }
        }
        .frame(width: 8, height: 8)
        .alignmentGuide(.firstTextBaseline) { $0[.bottom] }
    }
}

/// As wide as the label's words want, between `least` and `most`, and as tall as they are at that width. A plain
/// `maxWidth` in the sideways scroll measured a label that wraps as one line, and the wall cut off its foot.
private struct ProfileWallLabelWidth: Layout {
    let least: CGFloat
    let most: CGFloat

    func sizeThatFits(proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        guard let label = subviews.first else { return .zero }
        let width = min(most, max(least, label.sizeThatFits(.unspecified).width.rounded(.up)))
        return CGSize(width: width, height: label.sizeThatFits(ProposedViewSize(width: width, height: nil)).height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}
