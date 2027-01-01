//
//  PlanHeaderMap.swift
//  Pantopus
//
//  The map at the top of a plan (boards J1 to J9, H9): the area (about
//  500 m, or about 1 km for a playdate) until the viewer is in; the exact
//  pin for the host and people who are in. When the host says yes it plays
//  the reveal of board P3: the area contracts toward the true point and
//  fades (0–280 ms), the pin grows from its tip to 106% and settles
//  (200–420 ms), with a success haptic as it lands. Under Reduce Motion
//  the change is a 150 ms crossfade.
//
//  Beside the big map (the Plans tab on a wide screen) it is lower, all of
//  it drawn smaller, so more of the plan is in sight (`PlanHeaderSize`).
//

import MapKit
import SwiftUI

/// How high a plan's own map is, and what is where in it.
struct PlanHeaderSize: Equatable {
    /// From the screen's top, the status bar with it.
    var height = PlanHeaderMap.height
    /// Where the exact place (or the area, before it) sits: below the middle, clear of the status bar and the buttons
    /// over the map.
    var focusY: CGFloat = 150
    /// The height its streets and its area are drawn for.
    var scale = PlanHeaderMap.height
    var isLow = false

    /// Beside the big map. As low as the buttons in its corners, the pin between them with its name, and the chip under
    /// both need. It stays so while one of the plan's pages stands in the big map's place: nothing in the plan moves then.
    static func low(under topInset: CGFloat) -> PlanHeaderSize {
        PlanHeaderSize(height: topInset + 132, focusY: topInset + 48, scale: 132, isLow: true)
    }
}

extension EnvironmentValues {
    @Entry var planHeaderSize = PlanHeaderSize()
}

extension View {
    /// On a plan's screen: its map is low beside the big map, else as the boards have it.
    func planHeaderFits() -> some View {
        modifier(PlanHeaderFits())
    }
}

private struct PlanHeaderFits: ViewModifier {
    @Environment(\.plansListBesideMap) private var isBesideMap
    /// A plan in one of those pages has no big map beside it.
    @Environment(\.planPageRoom) private var pageRoom
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var topInset: CGFloat = 0

    func body(content: Content) -> some View {
        // At the accessibility sizes the chip is too tall for the low one.
        let isLow = isBesideMap && pageRoom == nil && !typeSize.isAccessibilitySize
        content
            .environment(\.planHeaderSize, isLow ? .low(under: topInset) : PlanHeaderSize())
            .onGeometryChange(for: CGFloat.self) { isLow ? $0.safeAreaInsets.top : 0 } action: { topInset = $0 }
    }
}

/// The top of a plan: its map, and the chip over it.
struct PlanHeader: View {
    let card: PlanCardDTO
    let viewModel: PlanScreenViewModel

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            PlanHeaderMap(
                card: card,
                // A cancelled or ended plan shows its area again: no one should head there.
                place: viewModel.mode == .closed ? nil : viewModel.plan?.place,
                isHosting: viewModel.mode == .hosting,
                revealToken: viewModel.revealToken
            )
            // J1/J2 promise the place; J5/J6 carry no chip (the boards).
            PlanHeaderChip(card: card, place: viewModel.plan?.place, mode: viewModel.mode)
                .padding(.leading, Spacing.s4)
                .padding(.bottom, 34)
        }
    }
}

/// In the map's place while the plan is read.
struct PlanHeaderShimmer: View {
    @Environment(\.planHeaderSize) private var size

    var body: some View {
        Shimmer(width: nil, height: size.height, cornerRadius: 0)
    }
}

struct PlanHeaderMap: View {
    let card: PlanCardDTO
    /// The exact place, for the host and people who are in.
    let place: PlanPlaceDTO?
    let isHosting: Bool
    /// Changes when the reveal should play.
    let revealToken: Int

    @Environment(\.planHeaderSize) private var size
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var camera: MapCameraPosition = .automatic
    @State private var areaOffset: CGSize = .zero
    @State private var areaScale: CGFloat = 1
    @State private var areaOpacity: Double = 1
    @State private var pinScale: CGFloat = 1
    @State private var pinOpacity: Double = 1
    @State private var landed = 0
    @State private var revealing = false

    static let height: CGFloat = 236

    var body: some View {
        // An online plan has no place to map: the kind's tile with the video glyph (board Online). So does any plan
        // with no point at all, so nothing is ever drawn at 0, 0.
        if card.isOnline || (place?.coordinate == nil && card.area.coordinate == nil) {
            // The low one's glyph stands between the buttons, as the pin does.
            PlanOnlineHero(
                kind: card.kind,
                height: size.height,
                square: size.isLow ? 52 : 84,
                top: size.isLow ? size.focusY - 36 : nil
            )
        } else {
            map
        }
    }

    private var map: some View {
        MapReader { proxy in
            Map(position: $camera, interactionModes: []) {
                if showsArea {
                    Annotation("", coordinate: areaCoordinate, anchor: .center) {
                        areaView
                            .offset(areaOffset)
                            .scaleEffect(areaScale)
                            .opacity(areaOpacity)
                    }
                    .annotationTitles(.hidden)
                }
                if let place, let point = place.coordinate {
                    Annotation("", coordinate: point, anchor: .center) {
                        PlanPinView(look: PlanPinLook(
                            kind: card.kind,
                            tag: pinTag(place),
                            isSelected: !size.isLow,
                            // A place shown before you're in (a business's, a private plan's for the person invited) has no "in" badge.
                            badge: isHosting ? .hosting : (placeIsOpen && card.viewer?.isIn != true ? nil : .going),
                            isBusiness: card.isBusiness
                        ))
                        .scaleEffect(pinScale, anchor: .center)
                        .opacity(pinOpacity)
                    }
                    .annotationTitles(.hidden)
                }
            }
            .mapStyle(.standard(pointsOfInterest: .excludingAll))
            .onChange(of: revealToken) { _, _ in reveal(proxy) }
            .onChange(of: place) { _, newPlace in
                guard newPlace != nil else { return }
                // The exact place arrived: frame it, unless the reveal does (it
                // starts in this same update and frames the place as it ends).
                Task { @MainActor in
                    guard !revealing else { return }
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.35)) { frame() }
                }
            }
        }
        .frame(height: size.height)
        .sensoryFeedback(.success, trigger: landed)
        .onAppear { frame() }
        .onChange(of: size) { frame() }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilitySummary)
    }

    // MARK: - Pieces

    /// Before you're in the area shows; once in, a faint ghost stays under the pin.
    private var showsArea: Bool {
        // A business's place is exact and public, and a private plan's is shown to the people invited: no area
        // (boards G3 and Invited).
        !placeIsOpen && (place == nil || revealing || !isHosting)
    }

    /// The exact place is the viewer's to see before they're in: a business's, or a private plan's (Plans step 1).
    private var placeIsOpen: Bool {
        card.isBusiness || card.invitedPlace != nil
    }

    private var areaCoordinate: CLLocationCoordinate2D {
        card.area.coordinate ?? CLLocationCoordinate2D(latitude: 0, longitude: 0)
    }

    private var isNeighborhood: Bool {
        card.area.precision == "neighborhood" || card.kind == .playdate
    }

    /// Area diameter in points at the header's zoom (about 70% of its height
    /// for the 500 m area; the 1 km neighborhood spills past it).
    private var areaDiameter: CGFloat {
        isNeighborhood ? size.scale * 1.27 : size.scale * 0.72
    }

    private var areaView: some View {
        let ghost = place != nil && !revealing
        return Circle()
            .fill(RadialGradient(
                colors: [
                    card.kind.color.opacity(ghost ? 0.10 : 0.24),
                    card.kind.color.opacity(ghost ? 0.06 : 0.20),
                    card.kind.color.opacity(0)
                ],
                center: .center,
                startRadius: 0,
                endRadius: areaDiameter / 2
            ))
            .frame(width: areaDiameter, height: areaDiameter)
            .overlay {
                if isNeighborhood, place == nil {
                    Text(card.area.label)
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(card.kind.color)
                        .shadow(color: Theme.Color.appSurface, radius: 2)
                        // The low one's middle is between the buttons: under them.
                        .offset(y: size.isLow ? 12 : -12)
                }
            }
            .allowsHitTesting(false)
    }

    private func pinTag(_ place: PlanPlaceDTO) -> String {
        if isHosting { return card.placeKind == .home ? "Your place" : place.name ?? "Your plan" }
        return place.name ?? "Here"
    }

    private var accessibilitySummary: String {
        if place != nil {
            return isHosting ? "Map of your plan's place" : "Map showing the exact place"
        }
        return "Map showing the area, \(card.area.label). The exact place is shared when you're in."
    }

    // MARK: - Camera and the reveal

    private func frame() {
        let target = place?.coordinate ?? areaCoordinate
        // The area's diameter in meters over the share of the header it fills.
        let meters = (isNeighborhood ? 1000.0 / 1.27 : 500.0 / 0.72) * Double(size.height / size.scale)
        // The region fills the header's height, so the camera's center sits
        // north of the target by the gap between the middle and `focusY`.
        let north = Double(size.focusY - size.height / 2) * meters / Double(size.height) / 111_000
        let center = CLLocationCoordinate2D(latitude: target.latitude + north, longitude: target.longitude)
        camera = .region(MKCoordinateRegion(center: center, latitudinalMeters: meters, longitudinalMeters: meters))
    }

    private func reveal(_ proxy: MapProxy) {
        guard let exact = place?.coordinate else { return }
        guard !reduceMotion else {
            withAnimation(.easeInOut(duration: 0.15)) { frame() }
            landed += 1
            return
        }
        // Start from the area as the guest always saw it, the pin unseen.
        revealing = true
        areaOffset = .zero
        areaScale = 1
        areaOpacity = 1
        pinScale = 0.01
        pinOpacity = 0
        let delta: CGSize = if let from = proxy.convert(areaCoordinate, to: .local), let to = proxy.convert(exact, to: .local) {
            CGSize(width: to.x - from.x, height: to.y - from.y)
        } else {
            .zero
        }
        withAnimation(.easeOut(duration: 0.28)) {
            areaOffset = delta
            areaScale = 0.3
            areaOpacity = 0
            // The low map has little room around its middle: the place comes there while the area closes into it, so
            // the pin lands in sight.
            if size.isLow { frame() }
        }
        withAnimation(.spring(response: 0.22, dampingFraction: 0.55).delay(0.2)) {
            pinScale = 1
            pinOpacity = 1
        }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(420))
            landed += 1
            revealing = false
            areaOffset = .zero
            areaScale = 1
            areaOpacity = 1
            // The pin landed: bring the exact place to the header's focus.
            withAnimation(.easeInOut(duration: 0.35)) { frame() }
        }
    }
}
