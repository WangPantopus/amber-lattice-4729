//
//  BusinessDayCount.swift
//  Pantopus
//
//  One pickup day counted, above the Completed orders: a line that opens, the day, and the server's own title, rows and
//  note (`GET …/pickup-day`). Nothing is added up or worded here. It is read each time it is opened or the day is
//  changed, with nothing of an earlier day shown meanwhile, read again when a finished order changes, and closed when
//  Completed is left.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class BusinessDayCountModel {
    private(set) var isOpen = false
    /// The day picked; nil until one is, and the server opens on the latest with pickups.
    private(set) var day: String?
    private(set) var answer: PickupDayCountDTO?
    private(set) var failure: String?
    /// The shop's today, from the last answer.
    private(set) var today: String?
    /// Only what the last read asked for is shown.
    private var asked = 0

    func toggle(in queue: BusinessOrdersViewModel) {
        if isOpen {
            close()
        } else {
            isOpen = true
            read(in: queue)
        }
    }

    func close() {
        asked += 1
        (isOpen, day, answer, failure, today) = (false, nil, nil, nil, nil)
    }

    func pick(_ picked: String, in queue: BusinessOrdersViewModel) {
        guard picked != (day ?? answer?.day) else { return }
        day = picked
        read(in: queue)
    }

    /// The same day again; what is shown stays up until the answer is in.
    func readAgain(in queue: BusinessOrdersViewModel) {
        guard isOpen else { return }
        read(in: queue, keeping: true)
    }

    func read(in queue: BusinessOrdersViewModel, keeping: Bool = false) {
        asked += 1
        let turn = asked
        if !keeping { (answer, failure) = (nil, nil) }
        let endpoint = StorefrontEndpoints.pickupDay(businessId: queue.businessId, day: day)
        Task {
            do {
                let new: PickupDayCountDTO = try await StorefrontAPI.send(endpoint, api: queue.api)
                guard turn == asked else { return }
                (answer, failure, today) = (new, nil, new.today)
            } catch {
                guard turn == asked else { return }
                let fallback = "We couldn't read that just now. Please try again."
                let words = (error as? StorefrontFailure).map { BusinessOrdersViewModel.words(for: $0, or: fallback) }
                (answer, failure) = (nil, words ?? fallback)
            }
        }
    }
}

@MainActor
struct BusinessDayCount: View {
    let queue: BusinessOrdersViewModel
    /// How wide the card may be: a board's keeps off the Duo's fold.
    let widest: CGFloat
    @Environment(\.dynamicTypeSize) private var typeSize

    private var count: BusinessDayCountModel {
        queue.dayCount
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            header
            if count.isOpen {
                Rectangle().fill(Theme.Color.appBorder).frame(height: 1).accessibilityHidden(true)
                content
                    .padding(.horizontal, Spacing.s4)
                    .padding(.vertical, Spacing.s3)
            }
        }
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .frame(maxWidth: widest, alignment: .leading)
        .onChange(of: queue.finished) { count.readAgain(in: queue) }
    }

    private var header: some View {
        Button { count.toggle(in: queue) } label: {
            HStack(spacing: Spacing.s3) {
                Text("Count one pickup day")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Spacing.s2)
                Icon(count.isOpen ? .chevronUp : .chevronDown, size: 16, color: Theme.Color.appTextSecondary)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
            .pointerRowHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityValue(count.isOpen ? "Open" : "Closed")
        .accessibilityIdentifier("businessOrders.dayCount")
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let shown = date(count.day ?? count.answer?.day), let latest = date(count.today) {
                dayRow(shown, latest: latest)
            }
            if let failure = count.failure {
                Text(failure)
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                GhostButton(title: "Try again") { count.read(in: queue) }
                    .accessibilityIdentifier("businessOrders.dayCount.retry")
            } else if let answer = count.answer {
                Text(answer.title)
                    .scaledFont(13, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                ForEach(Array(answer.rows.enumerated()), id: \.offset) { _, row in MailResultsRow(row: row) }
                Text(answer.note)
                    .scaledFont(12.5)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                VStack(spacing: Spacing.s2) {
                    ForEach(0..<3, id: \.self) { _ in Shimmer(height: 18) }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Loading")
            }
        }
        // A label and its number stay close on a wide card.
        .frame(maxWidth: 448, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func dayRow(_ shown: Date, latest: Date) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Spacing.s1))
            : AnyLayout(HStackLayout(spacing: Spacing.s3))
        let picked = Binding(get: { shown }, set: { count.pick(words($0), in: queue) })
        return layout {
            Text("Pickup day")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityHidden(true)
            DatePicker("Pickup day", selection: picked, in: ...latest, displayedComponents: .date)
                .labelsHidden()
                .tint(Theme.Color.business)
                .environment(\.calendar, calendar)
                .environment(\.timeZone, calendar.timeZone)
                .accessibilityIdentifier("businessOrders.dayCount.day")
        }
    }

    // MARK: - The server's days as the picker's dates, at noon on this phone's clock

    private var calendar: Calendar {
        var here = Calendar(identifier: .gregorian)
        here.timeZone = .current
        return here
    }

    private func date(_ day: String?) -> Date? {
        let parts = (day ?? "").split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    private func words(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}
