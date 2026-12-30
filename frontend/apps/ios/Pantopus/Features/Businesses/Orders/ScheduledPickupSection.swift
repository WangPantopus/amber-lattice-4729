//
//  ScheduledPickupSection.swift
//  Pantopus
//
//  "Pickup on a later day" in the storefront's settings (Phase C1): on or off, how far ahead, how soon at the earliest,
//  how long each time is and how many orders go in one.
//

import SwiftUI

@MainActor
struct ScheduledPickupSection: View {
    @Binding var schedule: ScheduledPickupSettings
    let canEdit: Bool

    private static let leads = [15, 30, 60, 120, 240, 720, 1440, 2880, 4320, 5760]
    private static let lengths = [15, 30, 60]

    var body: some View {
        Section {
            Toggle("Let people order for later", isOn: $schedule.isOn)
                .accessibilityIdentifier("storefrontSettings.schedule")
            if schedule.isOn {
                Stepper(
                    "Up to \(schedule.maxDays) \(schedule.maxDays == 1 ? "day" : "days") ahead",
                    value: $schedule.maxDays,
                    in: 1...14
                )
                .accessibilityIdentifier("storefrontSettings.schedule.days")
                Picker("At least", selection: $schedule.leadMinutes) {
                    ForEach(choices(Self.leads, with: schedule.leadMinutes), id: \.self) { Text("\(Self.length($0)) before").tag($0) }
                }
                .accessibilityIdentifier("storefrontSettings.schedule.lead")
                Picker("Each pickup time is", selection: $schedule.slotMinutes) {
                    ForEach(choices(Self.lengths, with: schedule.slotMinutes), id: \.self) { Text(Self.length($0)).tag($0) }
                }
                .accessibilityIdentifier("storefrontSettings.schedule.slot")
                Toggle("Limit orders for each time", isOn: limits)
                    .accessibilityIdentifier("storefrontSettings.schedule.limit")
                if let most = schedule.mostPerSlot {
                    Stepper(
                        "\(most) \(most == 1 ? "order" : "orders") at most",
                        value: Binding(get: { most }, set: { schedule.mostPerSlot = $0 }),
                        in: 1...100
                    )
                    .accessibilityIdentifier("storefrontSettings.schedule.most")
                }
            }
        } header: {
            Text("Pickup on a later day")
        } footer: {
            Text("People choose a time inside your opening hours, even while you're closed. You still accept each order.")
        }
        .disabled(!canEdit)
    }

    private var limits: Binding<Bool> {
        Binding(get: { schedule.mostPerSlot != nil }, set: { schedule.mostPerSlot = $0 ? 4 : nil })
    }

    /// What is set elsewhere stays a choice here.
    private func choices(_ usual: [Int], with current: Int) -> [Int] {
        Set(usual + [current]).sorted()
    }

    static func length(_ minutes: Int) -> String {
        guard minutes >= 60, minutes % 60 == 0 else { return "\(minutes) min" }
        guard minutes % 1440 != 0 else { return minutes == 1440 ? "1 day" : "\(minutes / 1440) days" }
        return minutes == 60 ? "1 hour" : "\(minutes / 60) hours"
    }
}
