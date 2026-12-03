//
//  StoryHeroView.swift
//  Pantopus
//
//  The top of a story (Around you Magazine): a map of where it is with the
//  distance from the person's area, a number that sums it up (a civic stat),
//  licensed pictures with their credit, or a typographic masthead. Never an
//  outlet's own picture: those stay on the source cards. The lead card draws
//  it compact; the Story Reader draws it full, where the map can be opened
//  wide and asked for directions.
//

import MapKit
import SwiftUI

/// The colours a hero is drawn in: the app's theme on the magazine, the reader's paper in the reader.
struct StoryHeroInk {
    let surface: Color
    let border: Color
    let text: Color
    let textStrong: Color
    let textSecondary: Color
    let primary: Color
    let emerald: Color
    let emeraldTint: Color
    let amber: Color
    let amberTint: Color
    let amberBorder: Color
    let red: Color
    let redTint: Color
    let primaryTint: Color
    let scheme: ColorScheme?

    /// The magazine's: the app's own tokens.
    static let app = StoryHeroInk(
        surface: Theme.Color.appSurface,
        border: Theme.Color.appBorder,
        text: Theme.Color.appText,
        textStrong: Theme.Color.appTextStrong,
        textSecondary: Theme.Color.appTextSecondary,
        primary: Theme.Color.primaryInk,
        emerald: Theme.Color.success,
        emeraldTint: Theme.Color.successBg,
        amber: Theme.Color.warning,
        amberTint: Theme.Color.warningBg,
        amberBorder: Theme.Color.warningLight,
        red: Theme.Color.error,
        redTint: Theme.Color.errorBg,
        primaryTint: Theme.Color.primary50,
        scheme: nil
    )

    /// The reader's paper.
    static func paper(_ paper: ReaderPaper) -> StoryHeroInk {
        let ink = paper.ink
        return StoryHeroInk(
            surface: ink.surface,
            border: ink.border,
            text: ink.text,
            textStrong: ink.textStrong,
            textSecondary: ink.textSecondary,
            primary: ink.primary,
            emerald: ink.emerald,
            emeraldTint: ink.emeraldTint,
            amber: ink.amber,
            amberTint: ink.amberTint,
            amberBorder: ink.amberBorder,
            red: ink.red,
            redTint: ink.redTint,
            primaryTint: ink.primaryTint,
            scheme: paper.colorScheme
        )
    }

    /// A tone's colour: amber, red, emerald or (any other) primary.
    func tone(_ name: String) -> Color {
        switch name {
        case "amber": amber
        case "red": red
        case "emerald": emerald
        default: primary
        }
    }
}

struct StoryHeroView: View {
    let hero: AroundYouHeroDTO
    var compact = false
    var ink = StoryHeroInk.app
    /// The story's headline: a masthead that only repeats it leaves it out.
    var headline: String?
    /// The map opened wide (the reader's Expand).
    @State private var expandedMap: AroundYouHeroDTO.Map?

    var body: some View {
        switch hero {
        case let .map(map):
            StoryMapHero(map: map, compact: compact, ink: ink) { expandedMap = map }
                .sheet(item: $expandedMap) { map in
                    StoryMapSheet(map: map, ink: ink)
                }
        case let .stat(stat):
            statHero(stat)
        case let .media(items):
            StoryMediaHero(items: items, compact: compact, ink: ink)
        case let .typography(masthead):
            mastheadHero(masthead)
        }
    }

    private func statHero(_ stat: AroundYouHeroDTO.Stat) -> some View {
        let accent = ink.tone(stat.accent)
        let tint: Color = switch stat.accent {
        case "amber": ink.amberTint
        case "red": ink.redTint
        case "emerald": ink.emeraldTint
        default: ink.primaryTint
        }
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            if !stat.eyebrow.isEmpty {
                Text(stat.eyebrow.uppercased())
                    .scaledFont(11, weight: .bold, relativeTo: .caption2)
                    .kerning(0.6)
                    .foregroundStyle(accent)
            }
            Text(stat.value)
                .scaledFont(compact ? 24 : 28, weight: .bold, design: .serif, relativeTo: .title)
                .foregroundStyle(ink.text)
                .fixedSize(horizontal: false, vertical: true)
            if let sub = stat.subValue, !sub.isEmpty, sub.lowercased() != headline?.lowercased() {
                Text(sub)
                    .scaledFont(12, weight: .medium, relativeTo: .caption)
                    .foregroundStyle(ink.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !stat.chips.isEmpty {
                MagazineFlow(spacing: Spacing.s1 + 2) {
                    ForEach(stat.chips, id: \.self) { chip in
                        Text(chip)
                            .scaledFont(11, weight: .semibold, relativeTo: .caption2)
                            .foregroundStyle(ink.textStrong)
                            .padding(.horizontal, Spacing.s2 + 2)
                            .padding(.vertical, Spacing.s1)
                            .background(ink.surface, in: Capsule())
                            .overlay(Capsule().strokeBorder(ink.border, lineWidth: 1))
                    }
                }
                .padding(.top, Spacing.s1)
            }
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(tint, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .strokeBorder(stat.accent == "amber" ? ink.amberBorder : ink.border, lineWidth: 1)
        )
        .accessibilityElement(children: .combine)
    }

    private func mastheadHero(_ masthead: AroundYouHeroDTO.Masthead) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if !masthead.eyebrow.isEmpty {
                Text(masthead.eyebrow.uppercased())
                    .scaledFont(11, weight: .bold, relativeTo: .caption2)
                    .kerning(1.1)
                    .foregroundStyle(ReaderMasthead.eyebrow)
            }
            if let callout = masthead.callout(besides: headline) {
                Text(callout)
                    .scaledFont(compact ? 26 : 30, weight: .bold, design: .serif, relativeTo: .title)
                    .foregroundStyle(ReaderMasthead.callout)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let caption = masthead.caption, !caption.isEmpty {
                Text(caption)
                    .scaledFont(12, relativeTo: .caption)
                    .lineSpacing(2)
                    .foregroundStyle(ReaderMasthead.caption)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(Spacing.s5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(ReaderMasthead.gradient, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// The map hero: where the story is, its area or corridor, and how far it is from the person's area.
private struct StoryMapHero: View {
    let map: AroundYouHeroDTO.Map
    let compact: Bool
    let ink: StoryHeroInk
    let onExpand: @MainActor () -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: Spacing.s1) {
            canvas
            // An OpenStreetMap landmark's credit: Apple's map tiles don't give it.
            if let attribution = map.attribution {
                Text(attribution)
                    .scaledFont(10, relativeTo: .caption2)
                    .foregroundStyle(ink.textSecondary)
                    .lineLimit(1)
                    .accessibilityLabel("Map data \(attribution)")
            }
        }
    }

    private var canvas: some View {
        StoryMapCanvas(map: map, ink: ink, interactive: false)
            .frame(height: compact ? 160 : 208)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(ink.border, lineWidth: 1)
            )
            // The pill and the place under it, top left: the bottom left is Apple Maps' own logo and Legal link.
            .overlay(alignment: .topLeading) {
                VStack(alignment: .leading, spacing: Spacing.s1 + 2) {
                    distancePill
                    placeLabel
                }
                .padding(Spacing.s3)
                // VoiceOver reads the map as where it is and how far, then reaches Expand and Directions on their own.
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(accessibilityText)
            }
            .overlay(alignment: .bottomTrailing) {
                if !compact { buttons.padding(Spacing.s3) }
            }
            // The whole map opens wide in the reader; on a card the tap opens the story.
            .contentShape(Rectangle())
            .onTapGesture { if !compact { onExpand() } }
            .accessibilityElement(children: .contain)
    }

    private var accessibilityText: String {
        [map.label, map.corridorLabel, map.distanceLabel].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
    }

    @ViewBuilder private var distancePill: some View {
        if let distance = map.distanceLabel, !distance.isEmpty {
            HStack(spacing: Spacing.s1 + 2) {
                Circle().fill(ink.tone(map.tone)).frame(width: 8, height: 8)
                Text(distance)
                    .scaledFont(11, weight: .bold, relativeTo: .caption2)
                    .foregroundStyle(ink.text)
            }
            .padding(.horizontal, Spacing.s2 + 2)
            .padding(.vertical, Spacing.s1)
            .background(ink.surface, in: Capsule())
            .overlay(Capsule().strokeBorder(ink.border, lineWidth: 1))
            .shadow(color: .black.opacity(0.08), radius: 2, y: 1)
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder private var placeLabel: some View {
        let label = map.corridorLabel.map { compact ? map.label : "\(map.label) · \($0)" } ?? map.label
        if !label.isEmpty {
            Text(label)
                .scaledFont(11, weight: .semibold, relativeTo: .caption2)
                .foregroundStyle(ReaderMasthead.callout)
                .lineLimit(1)
                .padding(.horizontal, Spacing.s2 + 2)
                .padding(.vertical, Spacing.s1)
                .background(ReaderMasthead.mapLabelBackground, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                .accessibilityHidden(true)
        }
    }

    private var buttons: some View {
        HStack(spacing: Spacing.s2) {
            mapButton("Expand", icon: .map, hint: "Opens the map full screen.", action: onExpand)
            mapButton("Directions", icon: .navigation, hint: "Opens directions in Maps.") {
                StoryDirections.open(map)
            }
        }
    }

    private func mapButton(_ title: String, icon: PantopusIcon, hint: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Spacing.s1) {
                Icon(icon, size: 12, color: ink.primary)
                Text(title)
                    .scaledFont(11, weight: .semibold, relativeTo: .caption2)
                    .foregroundStyle(ink.primary)
            }
            .padding(.horizontal, Spacing.s2 + 2)
            .padding(.vertical, Spacing.s1 + 1)
            .background(ink.surface, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).strokeBorder(ink.border, lineWidth: 1))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(hint)
        .accessibilityIdentifier(title == "Expand" ? "storyReader.mapExpand" : "storyReader.mapDirections")
    }
}

/// The map itself: the story's pin, its area or corridor around it.
struct StoryMapCanvas: View {
    let map: AroundYouHeroDTO.Map
    let ink: StoryHeroInk
    let interactive: Bool

    var body: some View {
        let center = CLLocationCoordinate2D(latitude: map.latitude, longitude: map.longitude)
        let tone = ink.tone(map.tone)
        Map(initialPosition: .region(region(center)), interactionModes: interactive ? .all : []) {
            if let radius = map.radiusMeters, radius > 0 {
                MapCircle(center: center, radius: radius)
                    .foregroundStyle(tone.opacity(0.14))
                    .stroke(tone.opacity(0.6), lineWidth: 1.5)
            }
            Annotation("", coordinate: center, anchor: .center) {
                StoryMapPin(color: tone)
            }
            .annotationTitles(.hidden)
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        .mapControlVisibility(.hidden)
        .allowsHitTesting(interactive)
        .modifier(OptionalColorScheme(scheme: ink.scheme))
        .accessibilityHidden(!interactive)
    }

    /// The area around the pin: its radius with room around it, else a few blocks.
    private func region(_ center: CLLocationCoordinate2D) -> MKCoordinateRegion {
        let meters = max((map.radiusMeters ?? 0) * 4, 1600)
        return MKCoordinateRegion(center: center, latitudinalMeters: meters, longitudinalMeters: meters)
    }
}

/// The magazine's map follows the app's theme; the reader's follows its paper.
private struct OptionalColorScheme: ViewModifier {
    let scheme: ColorScheme?
    @Environment(\.colorScheme) private var appScheme

    func body(content: Content) -> some View {
        content.environment(\.colorScheme, scheme ?? appScheme)
    }
}

/// The story's pin, with a slow ping around it (still while Reduce Motion is on).
private struct StoryMapPin: View {
    let color: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pinging = false

    var body: some View {
        ZStack {
            if !reduceMotion {
                Circle()
                    .fill(color)
                    .frame(width: 18, height: 18)
                    .scaleEffect(pinging ? 2.4 : 1)
                    .opacity(pinging ? 0 : 0.6)
            }
            Circle()
                .fill(color)
                .frame(width: 14, height: 14)
                .overlay(Circle().strokeBorder(.white, lineWidth: 2.5))
        }
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeOut(duration: 2.2).repeatForever(autoreverses: false)) { pinging = true }
        }
    }
}

extension AroundYouHeroDTO.Map: Identifiable {
    public var id: String {
        "\(latitude),\(longitude)"
    }
}

/// The map opened wide from the reader: pan and zoom, and Directions.
private struct StoryMapSheet: View {
    let map: AroundYouHeroDTO.Map
    let ink: StoryHeroInk
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            StoryMapCanvas(map: map, ink: ink, interactive: true)
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(map.label)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close") { dismiss() }
                            .accessibilityIdentifier("storyMapClose")
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button("Directions") { StoryDirections.open(map) }
                            .accessibilityIdentifier("storyMapSheetDirections")
                    }
                }
                .overlay(alignment: .bottom) {
                    VStack(spacing: Spacing.s2) {
                        if let distance = map.distanceLabel {
                            Text(distance)
                                .scaledFont(13, weight: .semibold, relativeTo: .footnote)
                                .foregroundStyle(Theme.Color.appText)
                                .padding(.horizontal, Spacing.s4)
                                .padding(.vertical, Spacing.s2)
                                .background(.regularMaterial, in: Capsule())
                        }
                        if let attribution = map.attribution {
                            Text(attribution)
                                .scaledFont(11, relativeTo: .caption2)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .padding(.horizontal, Spacing.s3)
                                .padding(.vertical, Spacing.s1)
                                .background(.regularMaterial, in: Capsule())
                                .accessibilityLabel("Map data \(attribution)")
                        }
                    }
                    .padding(.bottom, Spacing.s8)
                }
        }
    }
}

enum StoryDirections {
    /// Opens directions to the story's place in Maps.
    @MainActor
    static func open(_ map: AroundYouHeroDTO.Map) {
        let point = CLLocationCoordinate2D(latitude: map.latitude, longitude: map.longitude)
        let item = MKMapItem(placemark: MKPlacemark(coordinate: point))
        item.name = map.label.isEmpty ? nil : map.label
        item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault])
    }
}

/// Licensed pictures: one at a time with its credit and license, swiped through.
private struct StoryMediaHero: View {
    let items: [AroundYouMediaDTO]
    let compact: Bool
    let ink: StoryHeroInk
    @State private var page = 0

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s1 + 2) {
            TabView(selection: $page) {
                ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                    CachedAsyncImage(url: ExternalLink.webURL(item.url), maxPixelSize: 1600) { phase in
                        switch phase {
                        case let .success(image):
                            image.resizable().scaledToFill()
                        default:
                            Rectangle().fill(ink.border.opacity(0.4))
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .clipped()
                    .accessibilityLabel(item.alt ?? "Photo")
                    .tag(index)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: items.count > 1 ? .automatic : .never))
            .frame(height: compact ? 160 : 220)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            if let credit = creditLine {
                Text(credit)
                    .scaledFont(11, relativeTo: .caption2)
                    .foregroundStyle(ink.textSecondary)
                    .lineLimit(2)
            }
        }
    }

    /// "Photo: Port of Vancouver · CC BY 4.0".
    private var creditLine: String? {
        guard items.indices.contains(page) else { return nil }
        let item = items[page]
        let parts = [item.credit.map { "Photo: \($0)" }, item.license].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}
