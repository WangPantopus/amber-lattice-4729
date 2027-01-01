//
//  ChatLocationMapView.swift
//  Pantopus
//
//  A location someone sent in a chat, on Pantopus's own map. A maps app opens only from here, when asked for.
//

import MapKit
import SwiftUI

extension ChatLocationCard: Identifiable {
    public var id: String {
        "\(latitude),\(longitude)"
    }

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    /// The sender's app writes the numbers: ones that are no place on Earth would stop the map, and 0, 0 is a message
    /// without them.
    var hasPoint: Bool {
        CLLocationCoordinate2DIsValid(coordinate) && !(latitude == 0 && longitude == 0)
    }
}

struct ChatLocationMapView: View {
    let card: ChatLocationCard

    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var camera: MapCameraPosition
    @State private var width: CGFloat = 0
    /// What the card along the bottom covers, so that the place and Apple's own mark on the map stay in sight above it.
    @State private var cardHeight: CGFloat = 0
    @State private var bottomInset: CGFloat = 0

    init(card: ChatLocationCard) {
        self.card = card
        _camera = State(initialValue: Self.camera(on: card))
    }

    var body: some View {
        ZStack(alignment: .top) {
            Map(position: $camera, interactionModes: [.pan, .zoom, .rotate]) {
                Annotation("", coordinate: card.coordinate, anchor: .center) {
                    ContentDetailMapPin(color: Theme.Color.primary600)
                }
            }
            .mapStyle(.standard)
            .mapControls { MapScaleView() }
            .safeAreaPadding(.bottom, isBeside ? 0 : cardHeight + bottomInset + Spacing.s6)
            .ignoresSafeArea()
            .accessibilityLabel("Map of \(card.address)")

            VStack(alignment: .leading, spacing: Spacing.s3) {
                HStack {
                    roundButton(.x, label: "Close map", identifier: "chatLocationMapClose") { dismiss() }
                    Spacer()
                    roundButton(.locateFixed, label: "Center on the location", identifier: "chatLocationMapCenter") {
                        withAnimation { camera = Self.camera(on: card) }
                    }
                }
                if !isBeside { Spacer(minLength: Spacing.s0) }
                placeCard
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { cardHeight = $0 }
            }
            .padding(Spacing.s4)
        }
        .frame(minWidth: 0, maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.bottom } action: { bottomInset = $0 }
        .accessibilityIdentifier("chatLocationMap")
        .closesOnEscape { dismiss() }
    }

    /// On a big screen the card stands in the map's corner, under Close; on a phone it lies along the bottom.
    private var isBeside: Bool {
        WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize && width >= 720
    }

    private var placeCard: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Location")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Text(card.address)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(6)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
            MapsAsk { ask in
                PrimaryButton(title: "Open in a maps app") {
                    ask(.point(card.coordinate, name: card.address, showsWay: false))
                }
                .accessibilityIdentifier("chatLocationMapOpenOutside")
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: isBeside ? 360 : .infinity, alignment: .leading)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
        .accessibilityElement(children: .contain)
    }

    private func roundButton(
        _ icon: PantopusIcon,
        label: String,
        identifier: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Icon(icon, size: 18, color: Theme.Color.appText)
                .frame(width: 44, height: 44)
                .background(.regularMaterial, in: Circle())
                .overlay(Circle().stroke(Theme.Color.appBorder.opacity(0.7), lineWidth: 1))
                .contentShape(Circle())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }

    private static func camera(on card: ChatLocationCard) -> MapCameraPosition {
        .region(MKCoordinateRegion(center: card.coordinate, latitudinalMeters: 900, longitudinalMeters: 900))
    }
}
