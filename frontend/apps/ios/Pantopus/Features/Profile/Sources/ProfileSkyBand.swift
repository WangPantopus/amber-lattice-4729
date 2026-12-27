//
//  ProfileSkyBand.swift
//  Pantopus
//
//  The band over the portrait (boards 1–4): the sky over the person's city
//  right now, over two soft hills. Drawn only when the server sends a place (the city part is on
//  for this viewer); otherwise the header starts with the mark. A still
//  picture in the Today sky's palette (`SkyPalette`), so it reads the same in
//  light and dark, as a sky does. The weather is the city's, when the server
//  knows it: a lid of cloud, rain, snow, fog or a storm. Android's
//  ProfileSkyBand.kt draws the same shapes.
//

import SwiftUI

/// The server's sky word: "<time>_<weather>", e.g. "evening_rain", "night", "day_clear".
struct ProfileSky: Equatable {
    let phase: SkyPalette.Phase
    let weather: SkyPalette.Weather

    init(_ word: String?) {
        let parts = (word ?? "").lowercased().split(separator: "_").map(String.init)
        phase = switch parts.first {
        case "dawn", "morning", "sunrise": .dawn
        case "evening", "dusk", "sunset": .dusk
        case "night": .night
        default: .day
        }
        weather = switch parts.dropFirst().first {
        case "partly": .partly
        case "cloudy", "overcast", "clouds": .overcast
        case "fog", "mist", "haze": .fog
        case "rain", "drizzle", "wet", "showers": .wet
        case "snow", "sleet": .snow
        case "storm", "thunder": .storm
        default: .clear
        }
    }

    /// "evening, light rain" for the band's spoken label.
    var spoken: String {
        let time = switch phase {
        case .dawn: "morning"
        case .day: "day"
        case .dusk: "evening"
        case .night: "night"
        }
        let sky = switch weather {
        case .clear: "clear"
        case .partly: "a few clouds"
        case .overcast: "cloudy"
        case .fog: "fog"
        case .wet: "rain"
        case .snow: "snow"
        case .storm: "a storm"
        }
        return "\(time), \(sky)"
    }
}

struct ProfileSkyBand: View {
    let sky: ProfileSky

    private var palette: SkyPalette.Sky {
        SkyPalette.sky(sky.phase, sky.weather)
    }

    private var night: Bool {
        sky.phase == .night
    }

    var body: some View {
        Canvas { context, size in
            let gradient = Gradient(stops: [
                .init(color: palette.top.color, location: 0),
                .init(color: palette.mid.color, location: 0.55),
                .init(color: palette.bottom.color, location: 1)
            ])
            context.fill(
                Path(CGRect(origin: .zero, size: size)),
                with: .linearGradient(gradient, startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height))
            )
            var seed = SkyNoise(seed: 23)
            if night, sky.weather == .clear || sky.weather == .partly {
                stars(context, size, &seed)
            }
            switch sky.weather {
            case .clear, .fog: break
            case .partly: clouds(context, size, Self.puffs)
            case .overcast, .wet, .snow: clouds(context, size, Self.lid + Self.puffs)
            case .storm: clouds(context, size, Self.lid + Self.puffs + Self.stormPuffs)
            }
            if sky.weather == .storm { bolt(context, size) }
            if sky.weather == .wet || sky.weather == .storm { rain(context, size, &seed) }
            hills(context, size)
            if sky.weather == .snow { snow(context, size, &seed) }
            if sky.weather == .fog { fog(context, size) }
            let mist = CGRect(x: 0, y: size.height - 16, width: size.width, height: 16)
            context.fill(
                Path(mist),
                with: .linearGradient(
                    Gradient(colors: [SkyPalette.white.color(opacity: 0), SkyPalette.white.color(opacity: night ? 0.1 : 0.18)]),
                    startPoint: CGPoint(x: 0, y: mist.minY),
                    endPoint: CGPoint(x: 0, y: mist.maxY)
                )
            )
        }
        .accessibilityHidden(true)
    }

    private func stars(_ context: GraphicsContext, _ size: CGSize, _ seed: inout SkyNoise) {
        for _ in 0..<38 {
            let point = CGPoint(x: seed.next() * size.width, y: seed.next() * size.height * 0.62)
            let dot = 0.6 + seed.next() * 0.9
            context.fill(
                Path(ellipseIn: CGRect(x: point.x, y: point.y, width: dot, height: dot)),
                with: .color(SkyPalette.white.color(opacity: 0.55 + seed.next() * 0.4))
            )
        }
        // Clear of the status bar and the top bar when the band runs up under them.
        let moon = CGRect(x: size.width * 0.84, y: max(size.height * 0.18, size.height - 72), width: 18, height: 18)
        // Cut out of the disc: painted over it, the bite showed as a darker disc beside the moon.
        let crescent = Path(ellipseIn: moon).subtracting(Path(ellipseIn: moon.offsetBy(dx: 5, dy: -3)))
        context.fill(crescent, with: .color(SkyPalette.moon.color))
    }

    /// Each cloud's box, as parts of the band's width and height, and how light it is.
    private typealias Cloud = (box: CGRect, light: Double)
    private static let puffs: [Cloud] = [
        (CGRect(x: 0.04, y: 0.13, width: 0.36, height: 0.2), 0.22),
        (CGRect(x: 0.485, y: 0.235, width: 0.47, height: 0.23), 0.28),
        (CGRect(x: 0.335, y: 0.075, width: 0.31, height: 0.15), 0.16)
    ]
    /// Two more that close a grey sky at its corners, behind the three.
    private static let lid: [Cloud] = [
        (CGRect(x: -0.2, y: -0.02, width: 0.46, height: 0.2), 0.12),
        (CGRect(x: 0.72, y: -0.01, width: 0.5, height: 0.22), 0.12)
    ]
    /// A storm's low cloud: it sits where the header shows it, below the bar.
    private static let stormPuffs: [Cloud] = [
        (CGRect(x: -0.12, y: 0.42, width: 0.5, height: 0.2), 0.16),
        (CGRect(x: 0.6, y: 0.46, width: 0.56, height: 0.2), 0.2)
    ]

    private func clouds(_ context: GraphicsContext, _ size: CGSize, _ clouds: [Cloud]) {
        for cloud in clouds {
            let color = night
                ? palette.mid.mixed(with: SkyPalette.cloudNight, by: (sky.weather == .storm ? 1.6 : 3) * cloud.light)
                : palette.mid.mixed(with: SkyPalette.white, by: (sky.weather == .storm ? 0.7 : 1) * cloud.light)
            let rect = CGRect(
                x: size.width * cloud.box.minX,
                y: size.height * cloud.box.minY,
                width: size.width * cloud.box.width,
                height: size.height * cloud.box.height
            )
            context.fill(Path(ellipseIn: rect), with: .color(color.color(opacity: 0.85)))
        }
    }

    private func rain(_ context: GraphicsContext, _ size: CGSize, _ seed: inout SkyNoise) {
        let storm = sky.weather == .storm
        var drops = Path()
        for _ in 0..<(storm ? 64 : 46) {
            let x = seed.next() * size.width
            let y = seed.next() * size.height * 0.8
            drops.move(to: CGPoint(x: x, y: y))
            drops.addLine(to: CGPoint(x: x - (storm ? 7 : 5), y: y + (storm ? 19 : 14)))
        }
        let drop = night ? SkyPalette.rainNight : SkyPalette.rainDay
        context.stroke(drops, with: .color(drop.color(opacity: 0.4)), style: StrokeStyle(lineWidth: 1.1, lineCap: .round))
    }

    private func snow(_ context: GraphicsContext, _ size: CGSize, _ seed: inout SkyNoise) {
        var flakes = Path()
        for index in 0..<54 {
            let width: CGFloat = [2, 2.8, 3.6][index % 3]
            flakes.addEllipse(in: CGRect(x: seed.next() * size.width, y: seed.next() * size.height * 0.86, width: width, height: width))
        }
        context.fill(flakes, with: .color(SkyPalette.white.color(opacity: night ? 0.7 : 0.85)))
    }

    /// One still bolt where a clear night has its moon.
    private func bolt(_ context: GraphicsContext, _ size: CGSize) {
        let x = size.width * 0.86
        let y = max(size.height * 0.18, size.height - 72)
        var path = Path()
        path.addLines([(8, 0), (-5, 23), (3, 23), (-3, 42), (16, 17), (7, 17), (13, 0)].map { CGPoint(x: x + $0.0, y: y + $0.1) })
        path.closeSubpath()
        context.fill(path, with: .color(SkyPalette.bolt.color(opacity: 0.92)))
    }

    /// Banks of fog low in the sky and over the hills, thinning out at both ends.
    private func fog(_ context: GraphicsContext, _ size: CGSize) {
        let tint = night ? SkyPalette.fogNight : SkyPalette.fogDay
        // Left end and width as parts of the band's width, 14 pt tall; `y` is the height above the bottom edge in points.
        let banks = [
            CGRect(x: -0.2, y: 104, width: 0.9, height: 14),
            CGRect(x: 0.35, y: 86, width: 0.9, height: 14),
            CGRect(x: -0.25, y: 66, width: 1, height: 14),
            CGRect(x: 0.25, y: 48, width: 1, height: 14),
            CGRect(x: -0.2, y: 32, width: 1, height: 14),
            CGRect(x: 0.3, y: 18, width: 0.95, height: 14)
        ]
        for (bank, strength) in zip(banks, [0.6, 0.7, 0.85, 1, 1, 1]) {
            let rect = CGRect(x: size.width * bank.minX, y: size.height - bank.minY, width: size.width * bank.width, height: 14)
            let color = tint.color(opacity: (night ? 0.2 : 0.5) * strength)
            context.fill(
                Path(roundedRect: rect, cornerRadius: 7),
                with: .linearGradient(
                    Gradient(stops: [
                        .init(color: tint.color(opacity: 0), location: 0),
                        .init(color: color, location: 0.3),
                        .init(color: color, location: 0.7),
                        .init(color: tint.color(opacity: 0), location: 1)
                    ]),
                    startPoint: CGPoint(x: rect.minX, y: 0),
                    endPoint: CGPoint(x: rect.maxX, y: 0)
                )
            )
        }
    }

    /// Two soft hills along the bottom, darker than the horizon, or white under snow.
    private func hills(_ context: GraphicsContext, _ size: CGSize) {
        var back = palette.bottom.mixed(with: SkyPalette.black, by: night ? 0.35 : 0.5).color(opacity: night ? 0.42 : 0.36)
        var front = palette.bottom.mixed(with: SkyPalette.black, by: night ? 0.55 : 0.68).color(opacity: night ? 0.66 : 0.58)
        if sky.weather == .snow {
            let light = sky.phase == .day ? 0.1 : 0.35
            let backSnow = night ? SkyPalette.snowHillBackNight : SkyPalette.snowHillBackDay.mixed(with: palette.bottom, by: light)
            let frontSnow = night
                ? SkyPalette.snowHillFrontNight.mixed(with: SkyPalette.snowHillBackNight, by: 0.5)
                : SkyPalette.snowHillFrontDay.mixed(with: palette.bottom, by: light)
            back = backSnow.color(opacity: 0.8)
            front = frontSnow.color(opacity: 0.95)
        }
        context.fill(hill(in: size, rise: [24, 44, 22, 34, 18], at: [0, 0.17, 0.38, 0.74, 1]), with: .color(back))
        context.fill(hill(in: size, rise: [12, 28, 13, 22], at: [0, 0.26, 0.52, 1]), with: .color(front))
    }

    /// A smooth hill line through points `rise` pt above the bottom at fractions `at` of the width, filled down to the
    /// bottom edge.
    private func hill(in size: CGSize, rise: [CGFloat], at: [CGFloat]) -> Path {
        let points = zip(at, rise).map { CGPoint(x: size.width * $0, y: size.height - $1) }
        var path = Path()
        path.move(to: CGPoint(x: 0, y: size.height))
        path.addLine(to: points[0])
        for (from, to) in zip(points, points.dropFirst()) {
            let midX = (from.x + to.x) / 2
            path.addCurve(to: to, control1: CGPoint(x: midX, y: from.y), control2: CGPoint(x: midX, y: to.y))
        }
        path.addLine(to: CGPoint(x: size.width, y: size.height))
        path.closeSubpath()
        return path
    }
}

/// The same scatter of stars and drops every time (a small linear congruential generator).
private struct SkyNoise {
    private var state: UInt64

    init(seed: UInt64) {
        state = seed
    }

    mutating func next() -> CGFloat {
        state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
        return CGFloat((state >> 33) % 10000) / 10000
    }
}
