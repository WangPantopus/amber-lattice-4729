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
import Observation
import SwiftUI

struct ReinventedNearMeChip: View {
    let map: ReinventedMapModel
    /// Where they are is known, and the map is about to fly there.
    let onFound: () -> Void
    @State private var asking = false
    @State private var refused = false
    /// Found once this visit: the chip goes, the map is where they are.
    @State private var found = false
    @Environment(\.openURL) private var openURL

    /// Offered on Around me to a person with no Home (as this phone last read it) whose location isn't shared yet, and
    /// no place searched in the lens.
    static func offered(reach: String, searched: ReinventedSearchedPlace.Place?) -> Bool {
        reach == "around" && RootTabOrder.knownNoHome() && !DeviceLocationProvider.shared.isAuthorized
            && searched == nil
    }

    var body: some View {
        if !found {
            Button { Task { await ask() } } label: {
                ReinventedLocateChipLabel(words: asking ? "Finding where you are…" : "See what's near me")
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
        let fix = await DeviceLocationProvider.shared.requestCurrent(timeoutSeconds: 6)
        // Allowed, but no fresh fix in time: the phone's last one will do. With none either, the map goes to the person
        // by itself once a fix comes (`ReinventedMapModel.centerIfNeeded`); it used to stay put and say nothing.
        let point = fix.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
            ?? DeviceLocationProvider.shared.lastKnown()
        guard let coordinate = point else {
            refused = !DeviceLocationProvider.shared.isAuthorized
            if !refused { Task { await map.centerIfNeeded() } }
            return
        }
        found = true
        map.lookMoved()
        onFound()
        if let open = map.searched.lastOpen, map.shownRegion != nil {
            map.flyTown(to: coordinate, into: open)
        } else {
            map.fly(ReinventedMapModel.townRegion(around: coordinate), seconds: 0.5)
        }
    }
}

/// The chip's look: the locate mark and its words on a tinted capsule.
private struct ReinventedLocateChipLabel: View {
    let words: String

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.locateFixed, size: 16, strokeWidth: 2, color: Theme.Color.primary600)
            Text(words)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.primary600)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .background(Capsule().fill(Theme.Color.primary50))
        .pointerLift(cornerRadius: Radii.pill)
        .contentShape(Capsule())
    }
}

/// "Back to where I am" (founder, 2026-12-04). The list at full height keeps the part of the map the person left it on;
/// when that is away from their own place, this chip over the list takes the map and the list back there.
struct ReinventedOwnPlaceChip: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) { ReinventedLocateChipLabel(words: "Back to where I am") }
            .buttonStyle(.plain)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("reinventedPulse.ownPlace")
    }
}

// MARK: - Back to where I am, without a shared location

/// "Location is off for Pantopus", after "Back to where I am" or ✕ on a searched place was refused the phone's location
/// (the chip says it itself). The rail shows it (`ReinventedLocationOffAlert`), whichever of the two asked.
@Observable
@MainActor
final class ReinventedLocationOff {
    static let shared = ReinventedLocationOff()

    var said = false
}

extension ReinventedMapModel {
    /// Back to where the person is. With the phone's location shared, the map follows it again. Without it there was
    /// nothing to follow: the map stayed where it was and nothing said why. So it is asked for as the chip asks: the
    /// system's own question the first time, then the map flies to where they are; refused, the chip's words say so.
    func goToPhone() {
        let location = DeviceLocationProvider.shared
        if location.isAuthorized, let here = location.lastKnown() {
            flyTown(to: here, into: searched.lastOpen)
            return
        }
        Task {
            let here = await location.requestCurrent(timeoutSeconds: 6)
            guard location.isAuthorized else {
                ReinventedLocationOff.shared.said = true
                return
            }
            lookMoved()
            if let here {
                let coordinate = CLLocationCoordinate2D(latitude: here.latitude, longitude: here.longitude)
                flyTown(to: coordinate, into: searched.lastOpen)
            } else {
                // Allowed, but no fix yet: the map follows the phone once it has one and stays where it is until then
                // (never `.automatic`, which frames the map's own pins: `ReinventedMapStart`).
                let stays = shownRegion.map { MapCameraPosition.region($0) } ?? position
                (start.onGlobe, start.fresh) = (false, true)
                withAnimation(.easeInOut(duration: 0.5)) { position = .userLocation(fallback: stays) }
            }
        }
    }
}

/// The chip's own alert, for the rail's "Back to where I am" and ✕ on a searched place.
struct ReinventedLocationOffAlert: ViewModifier {
    @State private var off = ReinventedLocationOff.shared
    @Environment(\.appSceneID) private var sceneID
    @Environment(\.openURL) private var openURL

    func body(content: Content) -> some View {
        let said = AppScenes.shared.oneWindow($off.said, "pulse.locationOff", in: sceneID)
        content.alert("Location is off for Pantopus", isPresented: said) {
            Button("Open Settings") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
            Button("Not now", role: .cancel) {}
        } message: {
            Text("Turn on location for Pantopus in Settings to see what's around you.")
        }
    }
}
