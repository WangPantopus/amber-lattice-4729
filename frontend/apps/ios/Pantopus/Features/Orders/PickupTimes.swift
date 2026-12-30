//
//  PickupTimes.swift
//  Pantopus
//
//  The times an order for later can be picked up (Phase C1): read from the business's opening hours, chosen in a sheet
//  over the bag, a day first and then a time. One that filled up shows as full.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class PickupTimes {
    enum State: Equatable {
        case loading
        case loaded([PickupDayDTO])
        case failed(message: String)
    }

    private(set) var state: State = .loading
    /// The shop's time zone, when the phone is in another one: its times are the shop's.
    private(set) var otherTimeZone: String?
    private let businessId: String
    private let api: APIClient
    /// The times an order was just refused for, by when they start. The server keeps its list for 30 seconds, so until
    /// that has surely passed these are full, or gone, whatever the list says.
    private var lost: [Date: (full: Bool, until: Date)] = [:]
    /// The location the days are of.
    private var place: String?
    /// The bag the days are for, where a batch in it has a window of its own.
    private var items: [String] = []
    /// The days as the server last sent them.
    private var days: [PickupDayDTO]?
    private static let lostFor: TimeInterval = 35

    /// The times were read, whatever they are.
    var isRead: Bool {
        days != nil
    }

    init(businessId: String, api: APIClient) {
        self.businessId = businessId
        self.api = api
    }

    func read(at locationId: String?, for items: [String] = []) async {
        if locationId != place || items != self.items {
            // Another location's times, or another batch's, and what was refused there, are its own.
            (place, self.items) = (locationId, items)
            (lost, days, state) = ([:], nil, .loading)
        }
        do {
            let answer: PickupSlotsResponse = try await StorefrontAPI.send(
                StorefrontEndpoints.pickupSlots(businessId: businessId, locationId: locationId, items: items), api: api
            )
            // Another place or another bag was asked for meanwhile: that answer counts.
            guard locationId == place, items == self.items else { return }
            otherTimeZone = StorefrontTime.otherZoneName(answer.timezone)
            days = answer.days
            state = .loaded(withoutLost(answer.days))
        } catch let failure as StorefrontFailure {
            guard !Task.isCancelled, locationId == place, items == self.items else { return }
            state = .failed(message: failure.message(or: "Couldn't load the pickup times."))
        } catch {}
    }

    /// An order for this time was refused: it is full, or not offered at all, until the server's list has caught up.
    func lose(_ startAt: String, full: Bool, now: Date = Date()) {
        guard let start = StorefrontTime.date(startAt) else { return }
        lost[start] = (full, now.addingTimeInterval(Self.lostFor))
        if let days { state = .loaded(withoutLost(days, now: now)) }
    }

    private func withoutLost(_ days: [PickupDayDTO], now: Date = Date()) -> [PickupDayDTO] {
        lost = lost.filter { $0.value.until > now }
        guard !lost.isEmpty else { return days }
        return days.compactMap { day in
            let slots = day.slots.compactMap { slot -> PickupSlotDTO? in
                guard let refused = StorefrontTime.date(slot.startAt).flatMap({ lost[$0] }) else { return slot }
                return refused.full ? slot.full : nil
            }
            return slots.isEmpty ? nil : day.with(slots)
        }
    }

    /// The time that starts then, while it can still be had.
    func slot(startingAt start: Date) -> (day: PickupDayDTO, slot: PickupSlotDTO)? {
        guard case let .loaded(days) = state else { return nil }
        for day in days {
            if let slot = day.slots.first(where: { $0.available && StorefrontTime.date($0.startAt) == start }) { return (day, slot) }
        }
        return nil
    }
}

extension StorefrontBag.Pickup {
    init(_ slot: PickupSlotDTO, on day: PickupDayDTO) {
        self.init(startAt: slot.startAt, endAt: slot.endAt, words: "\(day.label), \(slot.label)")
    }
}

@MainActor
struct PickupTimeSheet: View {
    let businessName: String
    let times: PickupTimes
    let picked: StorefrontBag.Pickup?
    /// Why there is no time to choose, for a bag with a batch in it.
    var noneWords: String?
    let onRead: @MainActor () async -> Void
    let onPick: @MainActor (StorefrontBag.Pickup) -> Void
    @State private var date: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    /// The iPad card's height for this form at the default text size.
    @ScaledMetric(relativeTo: .body) private var cardHeight: CGFloat = 560

    var body: some View {
        NavigationStack {
            content
                .background(Theme.Color.appBg)
                .navigationTitle("Pickup time")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }
                            .accessibilityIdentifier("pickupTime.cancel")
                    }
                }
        }
        .frame(idealHeight: cardHeight)
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .visible)
        .task { await onRead() }
        .accessibilityIdentifier("pickupTime")
        .closesOnEscape("Cancel") { dismiss() }
    }

    @ViewBuilder private var content: some View {
        switch times.state {
        case .loading:
            VStack(spacing: Spacing.s3) {
                Shimmer(height: 44, cornerRadius: Radii.lg)
                ForEach(0..<6, id: \.self) { _ in Shimmer(height: 48, cornerRadius: Radii.lg) }
                Spacer()
            }
            .padding(Spacing.s4)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading pickup times")
        case let .failed(message):
            ErrorState(message: message) { await onRead() }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case let .loaded(days) where days.isEmpty:
            EmptyState(
                icon: .calendarClock,
                headline: "No pickup times right now",
                subcopy: noneWords ?? "\(businessName) has no times to choose from. Try again later.",
                tint: Theme.Color.businessBg,
                accent: Theme.Color.business
            )
            .frame(maxHeight: .infinity)
            .accessibilityIdentifier("pickupTime.empty")
        case let .loaded(days):
            choices(days)
        }
    }

    private func choices(_ days: [PickupDayDTO]) -> some View {
        let day = days.first { $0.date == date } ?? days.first { $0.slots.contains { $0.startAt == picked?.startAt } } ?? days[0]
        return VStack(spacing: Spacing.s0) {
            dayStrip(days, shown: day)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s3) {
                    if let zone = times.otherTimeZone {
                        StorefrontNotice(icon: .globe, text: "Times are where \(businessName) is: \(zone).")
                    }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 280 : 150), spacing: Spacing.s2)]) {
                        ForEach(day.slots) { slot in button(slot, on: day) }
                    }
                }
                .padding(Spacing.s4)
                .frame(maxWidth: 640)
                .frame(maxWidth: .infinity)
            }
            .id(day.date)
        }
    }

    private func dayStrip(_ days: [PickupDayDTO], shown: PickupDayDTO) -> some View {
        ScrollViewReader { scroller in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spacing.s2) {
                    ForEach(days) { day in
                        let on = day.date == shown.date
                        Button { date = day.date } label: {
                            Text(day.label)
                                .scaledFont(13.5, weight: .semibold)
                                .foregroundStyle(on ? Theme.Color.appTextInverse : Theme.Color.appText)
                                .padding(.horizontal, 14)
                                .frame(minHeight: 40)
                                .background(Capsule().fill(on ? Theme.Color.businessSolid : Theme.Color.appSurface))
                                .overlay(Capsule().stroke(on ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                                .pointerLift(cornerRadius: Radii.pill)
                                .hitArea(vertical: 2)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                        .accessibilityIdentifier("pickupTime.day.\(day.date)")
                        .id(day.date)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
            }
            .background(Theme.Color.appSurface)
            .overlay(alignment: .bottom) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
            .onAppear { scroller.scrollTo(shown.date, anchor: .center) }
        }
    }

    private func button(_ slot: PickupSlotDTO, on day: PickupDayDTO) -> some View {
        let on = slot.startAt == picked?.startAt
        return Button {
            onPick(StorefrontBag.Pickup(slot, on: day))
            dismiss()
        } label: {
            VStack(spacing: 1) {
                Text(slot.label)
                    .scaledFont(14, weight: .semibold)
                    .multilineTextAlignment(.center)
                if !slot.available {
                    Text("Full")
                        .scaledFont(12)
                }
            }
            .foregroundStyle(slot.available ? (on ? Theme.Color.business : Theme.Color.appText) : Theme.Color.appTextMuted)
            .padding(.horizontal, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(
                slot.available ? (on ? Theme.Color.businessBg : Theme.Color.appSurface) : Theme.Color.appSurfaceSunken,
                in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(on ? Theme.Color.business : Theme.Color.appBorder, lineWidth: on ? 2 : 1)
            )
            .pointerLift()
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!slot.available)
        .accessibilityLabel(slot.available ? slot.label : "\(slot.label), full")
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("pickupTime.slot.\(slot.startAt)")
    }
}
