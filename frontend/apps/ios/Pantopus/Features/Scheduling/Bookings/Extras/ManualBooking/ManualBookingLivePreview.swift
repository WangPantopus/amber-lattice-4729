//
//  ManualBookingLivePreview.swift
//  Pantopus
//
//  The booking being made for someone, filling in beside the wizard's steps on a big screen: what it is, when, who it
//  is for and where. What isn't chosen yet says so in gray.
//

import SwiftUI

struct ManualBookingLivePreview: View {
    let viewModel: ManualBookingViewModel

    private var theme: SchedulingIdentityTheme {
        viewModel.owner.theme
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            LivePreviewHeading(text: "The booking")
            VStack(alignment: .leading, spacing: Spacing.s0) {
                row(.calendarCheck, title: eventTitle, detail: eventDetail, placeholder: "No event type yet")
                line
                row(.clock, title: dayText, detail: timeText, placeholder: "No time yet")
                line
                row(.userRound, title: filled(viewModel.inviteeName), detail: contactText, placeholder: "No one yet")
                if viewModel.takesAddress, isPastEventType {
                    line
                    row(.mapPin, title: filled(viewModel.address), detail: nil, placeholder: "No address yet")
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .pantopusShadow(.sm)
        }
        .accessibilityIdentifier("manualBooking.livePreview")
    }

    private var line: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1)
    }

    private func row(_ icon: PantopusIcon, title: String?, detail: String?, placeholder: String) -> some View {
        HStack(alignment: .center, spacing: Spacing.s3) {
            Icon(icon, size: 16, color: title == nil ? Theme.Color.appTextMuted : theme.accent)
                .frame(width: 34, height: 34)
                .background(title == nil ? Theme.Color.appSurfaceSunken : theme.accentBg)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(title ?? placeholder)
                    .font(.system(size: 14, weight: title == nil ? .regular : .bold))
                    .foregroundStyle(title == nil ? Theme.Color.appTextSecondary : Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                if title != nil, let detail {
                    Text(detail)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.vertical, Spacing.s3)
        .accessibilityElement(children: .combine)
    }

    // MARK: What is chosen so far

    private var eventTitle: String? {
        viewModel.selectedEventType?.name
    }

    private var eventDetail: String? {
        guard let eventType = viewModel.selectedEventType else { return nil }
        let minutes = eventType.defaultDuration ?? eventType.durations.first ?? 30
        return "\(BookingDuration.label(minutes)) · \(BookingLocationMode.label(eventType.locationMode))"
    }

    /// Back on the first step, the time and the address kept are the last event type's, until its own times load.
    private var isPastEventType: Bool {
        viewModel.step != .eventType
    }

    private var start: String? {
        isPastEventType ? viewModel.selectedSlotStart : nil
    }

    private var dayText: String? {
        guard let start else { return nil }
        return SchedulingTime.localString(utcISO: start, tz: viewModel.tz, dateStyle: .full, timeStyle: .none)
    }

    /// The slot's start and end; a time taken from the conflict sheet may not be among the loaded slots, so it has only
    /// its start.
    private var timeText: String? {
        guard let start else { return nil }
        if let slot = viewModel.slots.first(where: { $0.start == start }) { return viewModel.slotTimeLabel(slot) }
        return SchedulingTime.localString(utcISO: start, tz: viewModel.tz, dateStyle: .none, timeStyle: .short)
    }

    private var contactText: String? {
        switch viewModel.contactMode {
        case .email: filled(viewModel.inviteeEmail)
        case .phone: filled(viewModel.inviteePhone)
        }
    }

    private func filled(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
