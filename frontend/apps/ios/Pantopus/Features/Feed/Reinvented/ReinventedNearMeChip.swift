//
//  ReinventedNearMeChip.swift
//  Pantopus
//
//  "See what's near me" (founder, 2026-11-30). A person with no Home whose phone hasn't shared its location opens Pulse
//  far out: the map settles where things are, and a thin list is followed by "Alive elsewhere · Explore" (the server's).
//  The phone's location is asked for only when they tap this chip, at the top of Around me's list. Allowed, the map
//  flies to where they are and the list follows it; refused, they are told where to turn it on.
//

import CoreLocation
import MapKit
import SwiftUI

struct ReinventedNearMeChip: View {
    let map: ReinventedMapModel
    @State private var asking = false
    @State private var refused = false
    /// Found once this visit: the chip goes, the map is where they are.
    @State private var found = false
    @Environment(\.openURL) private var openURL

    /// Offered on Around me to a person with no Home (as this phone last read it) whose location isn't shared yet, and
    /// no place searched in the lens.
    static func offered(reach: String) -> Bool {
        reach == "around" && RootTabOrder.knownNoHome() && !DeviceLocationProvider.shared.isAuthorized
            && ReinventedSearchedPlace.shared.place == nil
    }

    var body: some View {
        if !found {
            Button { Task { await ask() } } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.locateFixed, size: 16, strokeWidth: 2, color: Theme.Color.primary600)
                    Text(asking ? "Finding where you are…" : "See what's near me")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.primary600)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s2)
                .background(Capsule().fill(Theme.Color.primary50))
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(asking)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("reinventedPulse.nearMe")
            .alert("Location is off for Pantopus", isPresented: $refused) {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
                Button("Not now", role: .cancel) {}
            } message: {
                Text("Turn on location for Pantopus in Settings to see what's around you.")
            }
        }
    }

    /// The system's own question the first time; then where they are, and the map flies there.
    private func ask() async {
        asking = true
        defer { asking = false }
        guard let here = await DeviceLocationProvider.shared.requestCurrent(timeoutSeconds: 6) else {
            refused = !DeviceLocationProvider.shared.isAuthorized
            return
        }
        found = true
        map.lookMoved()
        let region = MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: here.latitude, longitude: here.longitude),
            latitudinalMeters: Self.span,
            longitudinalMeters: Self.span
        )
        withAnimation(.easeInOut(duration: 0.5)) { map.position = .region(region) }
    }

    /// About a town across: the first view around where they are.
    private static let span: CLLocationDistance = 6000
}
