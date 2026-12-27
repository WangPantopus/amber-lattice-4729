//
//  NotificationMatrixTable.swift
//  Pantopus
//
//  Booking notifications as one table on a big screen: the events are its rows and Push, Email and SMS its named
//  columns, what you're told first and what attendees are told under it. The rows, what a tap does and when a channel
//  can't be chosen are the phone's two cards' (`NotifMatrixRow`).
//

import SwiftUI

struct NotificationMatrixTable<Reminders: View>: View {
    let model: SchedulingNotificationPrefsModel
    let columns: SchedulingTableColumns
    /// The lead-time chips.
    @ViewBuilder let reminders: () -> Reminders

    private var accent: Color {
        model.theme.accent
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            channelNames
            group("Notify me", helper: "Only you see these. Pick the channel for each event.")
            ForEach(model.notifyMe) { row in
                eventRow(row, kind: .notifyMe) { model.toggleNotifyMe(row.key) }
                line
            }
            SchedulingTableRow(columns: columns) {
                Text("Send reminders")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(Theme.Color.appText)
            } values: {
                reminders()
            }
            .padding(.vertical, Spacing.s3)
            group("Notify attendees", helper: "Attendees always get a confirmation — you choose the rest.")
            ForEach(model.notifyAttendees) { row in
                eventRow(row, kind: .notifyAttendees) { model.toggleNotifyAttendees(row.key) }
                if row.id != model.notifyAttendees.last?.id { line }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .opacity(model.paused ? 0.55 : 1)
    }

    private func eventRow(
        _ row: SchedulingNotificationPrefsModel.Row,
        kind: NotifRowKind,
        onToggle: @escaping () -> Void
    ) -> some View {
        NotifMatrixRow(
            row: row,
            kind: kind,
            accent: accent,
            disabled: model.paused,
            pushOff: model.pushOff,
            columns: columns,
            onToggle: onToggle
        )
    }

    private var channelNames: some View {
        // Each row says its own channels; that SMS comes later is said here only.
        SchedulingTableRow(columns: columns) {
            columnName("Event").accessibilityHidden(true)
        } values: {
            columnName("Push").frame(maxWidth: .infinity).accessibilityHidden(true)
            columnName("Email").frame(maxWidth: .infinity).accessibilityHidden(true)
            HStack(spacing: Spacing.s1) {
                columnName("SMS")
                Icon(.lock, size: 10, strokeWidth: 2.6, color: Theme.Color.appTextMuted)
                Text("soon").font(.system(size: 11)).foregroundStyle(Theme.Color.appTextMuted)
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("SMS, coming soon")
        }
        .padding(.vertical, 10)
    }

    private func columnName(_ name: String) -> some View {
        Text(name)
            .font(.system(size: 12.5, weight: .semibold))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .lineLimit(1)
    }

    private func group(_ title: String, helper: String) -> some View {
        SchedulingTableRow(columns: columns) {
            Text(title.uppercased())
                .font(.system(size: 10.5, weight: .bold))
                .tracking(0.3)
                .foregroundStyle(accent)
                .accessibilityLabel(title)
                .accessibilityAddTraits(.isHeader)
        } values: {
            Text(helper)
                .font(.system(size: 11.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, Spacing.s2)
        .background(model.theme.accentBg)
    }

    private var line: some View {
        Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, SchedulingTableColumns.inset)
    }
}

/// A channel in the table: its column is named, so the mark only says whether it is on.
struct NotifTableMark: View {
    let state: NotifChipState
    let accent: Color

    var body: some View {
        ZStack {
            switch state {
            case .on:
                Icon(.check, size: 14, strokeWidth: 3, color: Theme.Color.appTextInverse)
            case .locked:
                Icon(.lock, size: 12, strokeWidth: 2.6, color: Theme.Color.appTextInverse)
            case .disabled:
                Icon(.minus, size: 12, color: Theme.Color.appTextMuted)
            case .off:
                EmptyView()
            }
        }
        .frame(width: 26, height: 26)
        .background(background)
        .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous).stroke(border, lineWidth: 1))
        .frame(maxWidth: .infinity)
    }

    private var background: Color {
        switch state {
        case .on, .locked: accent
        case .off: Theme.Color.appSurface
        case .disabled: Theme.Color.appSurfaceSunken
        }
    }

    private var border: Color {
        switch state {
        case .on, .locked: accent
        case .off: Theme.Color.appBorderStrong
        case .disabled: Theme.Color.appBorder
        }
    }
}
