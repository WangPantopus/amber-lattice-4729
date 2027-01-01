//
//  NetworkMonitor.swift
//  Pantopus
//
//  Wraps NWPathMonitor as an `@Observable` so SwiftUI views can react
//  to connectivity changes without dropping into Combine. The shared
//  monitor lives on `AppEnvironment.networkMonitor` (P15).
//

import Foundation
import Network
import Observation

/// Process-wide network reachability monitor. Boots `NWPathMonitor` on
/// init and publishes a single `isOnline` flag derived from the path
/// status. SwiftUI views observe via the standard Observation tracking.
@Observable
@MainActor
public final class NetworkMonitor {
    /// Shared instance used everywhere except tests.
    public static let shared = NetworkMonitor()

    /// True when the OS reports a usable network path. Defaults to
    /// `true` so first-launch UI doesn't flicker through an offline
    /// state before the monitor reports.
    public private(set) var isOnline: Bool = true
    /// Counts moves from one network to another (Wi-Fi to cellular) that never read as offline. A connection opened on the
    /// old one is dead from then on, though nothing says so until its next ping goes unanswered.
    public private(set) var networkChanges = 0
    /// Low Data Mode (a constrained path): nothing is loaded ahead of need.
    public private(set) var isLowData: Bool = false

    private var lastInterface: String?
    private let monitor: NWPathMonitor
    private let queue = DispatchQueue(label: "app.pantopus.NetworkMonitor")

    public init() {
        monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            let constrained = path.isConstrained
            let interface = online ? path.availableInterfaces.first?.name : nil
            Task { @MainActor [weak self] in
                guard let self else { return }
                isOnline = online
                isLowData = constrained
                guard let interface else { return }
                if let lastInterface, lastInterface != interface { networkChanges += 1 }
                lastInterface = interface
            }
        }
        monitor.start(queue: queue)
    }

    deinit { monitor.cancel() }
}
