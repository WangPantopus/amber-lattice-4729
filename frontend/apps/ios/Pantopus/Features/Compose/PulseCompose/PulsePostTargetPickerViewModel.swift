//
//  PulsePostTargetPickerViewModel.swift
//  Pantopus
//
//  Loads homes for step 1 of the Pulse compose flow and resolves
//  current-location coordinates via Core Location + reverse geocode.
//  (Businesses don't post to Pulse, Pulse S1, so none are offered.)
//

import Foundation
import Observation

public struct PulseHomeTargetOption: Sendable, Hashable, Identifiable {
    public let id: String
    /// Its town, which the post goes by.
    public let label: String
    /// What the household calls it.
    public let name: String
    public let latitude: Double
    public let longitude: Double
}

extension [PulseHomeTargetOption] {
    /// "my home", "my home in Camas, WA" beside another town's, or the home's name beside another in the same town.
    func called(_ id: String?) -> String {
        guard count > 1, let home = first(where: { $0.id == id }) else { return "my home" }
        let sameTown = contains { $0.id != home.id && $0.label == home.label }
        return sameTown && !home.name.isEmpty ? home.name : "my home in \(home.label)"
    }
}

public enum PulsePostTargetPickerState: Sendable, Equatable {
    case loading
    case ready
    case error(String)
}

@Observable
@MainActor
public final class PulsePostTargetPickerViewModel {
    public private(set) var state: PulsePostTargetPickerState = .loading
    public private(set) var homes: [PulseHomeTargetOption] = []
    public private(set) var isLocating = false
    /// The step's screens: one rebuilt by a fold or a turn reads nothing again (`load()`).
    let screens = PulseScreenRebuilds()
    /// The last read ran to its end (a screen that leaves mid-read cancels it).
    @ObservationIgnored private var lastLoadFinished = false

    private let api: APIClient
    private let locationProvider: any LocationProviding

    init(
        api: APIClient = .shared,
        locationProvider: any LocationProviding = DeviceLocationProvider.shared
    ) {
        self.api = api
        self.locationProvider = locationProvider
    }

    /// The device's place can be read without the system asking for permission.
    var canLocateWithoutAsking: Bool {
        locationProvider.canLocateWithoutAsking
    }

    public func load() async {
        if lastLoadFinished, screens.isRebuilding { return }
        lastLoadFinished = false
        defer { lastLoadFinished = !Task.isCancelled }
        state = .loading
        do {
            let homesResponse: MyHomesResponse = try await api.request(HomesEndpoints.myHomes())
            homes = homesResponse.sharedHomes.compactMap { row in
                guard let loc = row.location else { return nil }
                return PulseHomeTargetOption(
                    id: row.id,
                    label: row.areaLabel,
                    name: row.home.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "",
                    latitude: loc.latitude,
                    longitude: loc.longitude
                )
            }
            state = .ready
        } catch {
            // A fold or a turn that takes the screen away mid-read cancels it; the rebuilt screen reads again.
            guard !Task.isCancelled else { return }
            state = .error(error.localizedDescription)
        }
    }

    public func selectCurrentLocation() async -> PulsePostingTarget? {
        isLocating = true
        defer { isLocating = false }
        guard let coordinate = await locationProvider.requestCurrent(timeoutSeconds: 4) else {
            return nil
        }
        var label = String(format: "%.2f, %.2f", coordinate.latitude, coordinate.longitude)
        do {
            let response: GeoReverseResponse = try await api.request(
                GeoEndpoints.reverse(latitude: coordinate.latitude, longitude: coordinate.longitude)
            )
            let locality = response.normalized.localityLabel
            if !locality.isEmpty { label = locality }
        } catch {
            // keep coordinate fallback
        }
        return .currentLocation(
            latitude: coordinate.latitude,
            longitude: coordinate.longitude,
            label: label
        )
    }
}
