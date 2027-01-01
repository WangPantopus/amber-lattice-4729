//
//  SchedulingFeatureFlags.swift
//  Pantopus
//
//  Gates what Scheduling says about money (priced event types, paying for a
//  booking, packages, invoices, payouts). The server decides: this is its last
//  answer about `public_scheduling`, kept by `PaidSchedulingFlag`, and off
//  until it has said yes. The `SCHEDULING_PAID_ENABLED` environment override
//  is for tests and the scheme's environment.
//

import Foundation

/// Feature flags for Scheduling. Read-only from feature code; `PaidSchedulingFlag` writes the server's answer.
public enum SchedulingFeatureFlags {
    /// UserDefaults key backing `paidEnabled`.
    public static let paidEnabledDefaultsKey = "scheduling.paidEnabled"

    /// Whether bookings that take money are open, as the server last said.
    ///
    /// Resolution order: the `SCHEDULING_PAID_ENABLED` environment variable
    /// ("1"/"true" → on) wins when present (tests + scheme env); otherwise the
    /// remembered answer (off until there is one).
    public static var paidEnabled: Bool {
        get {
            if let raw = ProcessInfo.processInfo.environment["SCHEDULING_PAID_ENABLED"] {
                return raw == "1" || raw.lowercased() == "true"
            }
            return UserDefaults.standard.bool(forKey: paidEnabledDefaultsKey)
        }
        set {
            UserDefaults.standard.set(newValue, forKey: paidEnabledDefaultsKey)
        }
    }
}
