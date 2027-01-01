//
//  MyBookingsParts.swift
//  Pantopus
//
//  Three parts of My bookings (`MyBookingsView`): the "Session packages" row it
//  shows in "Orders, bookings & rewards", the "Book again" line under a past
//  booking, and the rows it shows while it loads.
//

import SwiftUI

/// Sessions bought ahead and not used up: how many are left, opening them.
struct SessionPackagesRow: View {
    let left: Int
    let onOpen: @MainActor () -> Void

    var body: some View {
        Button { onOpen() } label: {
            HStack(spacing: Spacing.s3) {
                Icon(.package, size: 18, strokeWidth: 2, color: Theme.Color.primary600)
                    .frame(width: 36, height: 36)
                    .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Session packages")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    Text(left == 1 ? "1 session left" : "\(left) sessions left")
                        .scaledFont(13)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer(minLength: Spacing.s2)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .pointerCardHover(cornerRadius: Radii.lg)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("activityHub.packages")
    }
}

/// "Book again" under a past booking, set off by a line.
struct BookAgainFooter: View {
    let identifier: String
    let onBookAgain: @MainActor () -> Void

    var body: some View {
        Rectangle()
            .fill(Theme.Color.appBorder)
            .frame(height: 1)
        HStack {
            Spacer()
            Button { onBookAgain() } label: {
                HStack(spacing: 5) {
                    Icon(.rotateCcw, size: 12, strokeWidth: 2.3, color: Theme.Color.primaryInk)
                    Text("Book again")
                        .font(.system(size: 11.5, weight: .bold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .tracking(-0.05)
                }
                .frame(minHeight: WideLayout.isBigScreen ? 28 : nil)
                .pointerHighlightsWords()
                .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: Spacing.s2)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(identifier)
        }
        .padding(.horizontal, 13)
        .padding(.vertical, Spacing.s2)
    }
}

/// Two bookings still to come under the bar of their heading.
struct MyBookingsLoadingGroup: View {
    let overlineWidth: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Shimmer(width: overlineWidth, height: 9)
            ForEach(0..<2, id: \.self) { _ in row }
        }
    }

    private var row: some View {
        HStack(spacing: 11) {
            Circle().fill(Theme.Color.appSurfaceSunken).frame(width: 42, height: 42)
            VStack(alignment: .leading, spacing: 7) {
                Shimmer(width: 120, height: 11)
                Shimmer(width: 160, height: 9)
            }
            Spacer(minLength: Spacing.s2)
            Shimmer(width: 54, height: 16)
        }
        .padding(.horizontal, 13)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
        .edgeShadow(.sm)
    }
}

struct MyBookingSegments: View {
    let viewModel: MyBookingsViewModel

    var body: some View {
        HStack(spacing: 3) {
            segmentButton(title: "Upcoming", value: .upcoming)
            if CustomerWaitlist.current != nil { segmentButton(title: "Waiting", value: .waiting) }
            segmentButton(title: "Past", value: .past)
        }
        .padding(3)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    private func segmentButton(title: String, value: MyBookingsViewModel.Segment) -> some View {
        let isSelected = viewModel.segment == value
        return Button { viewModel.segment = value } label: {
            Text(title)
                .font(.system(size: 12.5, weight: isSelected ? .bold : .semibold))
                .foregroundStyle(isSelected ? Theme.Color.primary700 : Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.s2)
                .frame(minHeight: CustomerWaitlist.current != nil ? 44 : nil)
                .background(isSelected ? Theme.Color.appSurface : Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
                .edgeShadow(isSelected ? .sm : nil)
                .clickTakesAll()
                .pointerCardHover(cornerRadius: Radii.sm)
                .hitAreaOnBigScreens(vertical: 7)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityIdentifier("scheduling.myBookings.segment.\(title)")
    }
}

/// The existing My bookings list owns the left column on iPad and open Duo.
struct CustomerWaitlistRows: View {
    let model: CustomerWaitlist
    let account: CustomerWaitlist.Account
    @State private var target: CustomerWaitlist.Entry?
    @Environment(\.scenePhase) private var scene

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if !NetworkMonitor.shared.isOnline {
                Text("Connect to check or leave a waitlist.")
            } else if model.account == account, CustomerWaitlist.current == account {
                switch model.state {
                case .loading:
                    progress
                case let .ready(entries):
                    if model.left {
                        Text("You left the waitlist. Your appointments haven’t changed.")
                            .foregroundStyle(Theme.Color.success)
                    }
                    if entries.isEmpty {
                        Text("You have no active business waitlists on this account.")
                    } else {
                        Text("These aren’t booked yet. Times are shown in \(TimeZone.current.identifier).")
                        ForEach(entries) { entry in row(entry) }
                    }
                case let .check(message):
                    Text(message)
                    ExtrasGhostButton(title: "Check again", icon: .rotateCcw) {
                        Task { await model.load(for: account) }
                    }
                }
            } else {
                progress
            }
        }
        .scaledFont(14)
        .foregroundStyle(Theme.Color.appTextSecondary)
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: NetworkMonitor.shared.isOnline && scene == .active) {
            target = nil
            if scene == .active { await model.load(for: account) }
        }
        .accessibilityIdentifier("scheduling.myBookings.waiting")
    }

    private var progress: some View {
        Shimmer(height: 74, cornerRadius: Radii.lg)
            .accessibilityLabel("Checking waitlists")
    }

    private func row(_ entry: CustomerWaitlist.Entry) -> some View {
        let service = entry.serviceName ?? "Service waitlist"
        let times = [entry.provider.map(restriction), window(entry)].compactMap { $0 }.joined(separator: "\n")
        return HStack(alignment: .top, spacing: Spacing.s3) {
            Icon(.bell, size: 18, color: Theme.Color.appTextSecondary)
                .frame(width: 36, height: 36)
                .background(Theme.Color.appSurfaceSunken, in: RoundedRectangle(cornerRadius: Radii.md))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(service)
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                if let business = entry.businessName { Text(business) }
                Text(times)
                Button { target = entry } label: {
                    Text(model.leaving == entry.id ? "Leaving…" : "Leave the waitlist")
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.primary700)
                        .frame(minHeight: 44)
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .disabled(model.leaving != nil)
                .accessibilityHint(Text("\(service). \(times)"))
                .dialogsOpenHere { anchor in
                    anchor.confirmationDialog(
                        "Leave the waitlist?",
                        isPresented: DialogPlace.button(entry.id).isPresented($target),
                        titleVisibility: .visible,
                        presenting: target
                    ) { request in
                        Button("Leave the waitlist", role: .destructive) {
                            Task { await model.leave(request, for: account) }
                        }
                        Button("Stay on the list", role: .cancel) {}
                    } message: { _ in
                        Text([service, entry.businessName, times, "Any appointments stay booked."].compactMap { $0 }
                            .joined(separator: "\n"))
                    }
                }
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg).stroke(Theme.Color.appBorder))
    }

    private func restriction(_ choice: MyWaitlistResponse.Provider) -> String {
        let name = choice.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let label = name.isEmpty ? "Chosen provider only" : "Only \(name)"
        guard let minutes = choice.minutes, minutes > 0 else { return label }
        return "\(label) · \(minutes) min"
    }

    private func window(_ entry: CustomerWaitlist.Entry) -> String {
        let formatter = DateFormatter()
        formatter.timeZone = .current
        formatter.setLocalizedDateFormatFromTemplate("EEE MMM d y jm z")
        func label(_ iso: String) -> String {
            guard let date = SchedulingTime.parseUTC(iso) else { return "Time unavailable" }
            return formatter.string(from: date)
        }
        let start = entry.desiredFrom.map { "From \(label($0))" }
        let finish = entry.desiredTo.map { "Done by \(label($0))" }
        let lines = [start, finish].compactMap { $0 }
        return lines.isEmpty ? "Joined \(label(entry.createdAt))" : lines.joined(separator: "\n")
    }
}
