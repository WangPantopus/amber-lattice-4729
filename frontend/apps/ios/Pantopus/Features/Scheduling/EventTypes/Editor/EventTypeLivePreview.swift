//
//  EventTypeLivePreview.swift
//  Pantopus
//
//  The event type being edited, as people will find it on the booking page, beside its form on a big screen
//  (`FormShell.livePreview(_:)`): the page's own service card, and under it what its settings come to in words.
//

import SwiftUI

struct EventTypeLivePreview: View {
    let viewModel: EventTypeEditorViewModel

    private var accent: Color {
        viewModel.owner.theme.accent
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            LivePreviewHeading(text: viewModel.visibilitySecret ? "From its own link" : "On your booking page")
            BookingPublicServiceCard(
                name: viewModel.nameValid ? viewModel.trimmedName : "Event type",
                minutes: viewModel.defaultDuration,
                locationMode: viewModel.location.rawValue
            )
            if !viewModel.detailDescription.isEmpty {
                Text(viewModel.detailDescription)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, Spacing.s1)
            }
            LivePreviewFacts(facts: facts, accent: accent)
        }
    }

    // MARK: The settings in words

    private var facts: [LivePreviewFact] {
        var facts: [LivePreviewFact] = []
        if !viewModel.isActiveField {
            facts.append(.init(icon: .eyeOff, text: "Off: nobody can book it right now"))
        }
        if viewModel.durations.count > 1 {
            let lengths = viewModel.durations.sorted().map(BookingDuration.label)
            facts.append(.init(icon: .clock, text: "People choose \(lengths.formatted(.list(type: .or)))"))
        }
        if viewModel.location.detailField != nil, !viewModel.locationDetail.isEmpty {
            facts.append(.init(icon: viewModel.location.icon, text: viewModel.locationDetail))
        }
        if let price { facts.append(.init(icon: .tag, text: price)) }
        facts.append(
            viewModel.requiresApproval
                ? .init(icon: .userCheck, text: "You approve each booking")
                : .init(icon: .zap, text: "Bookings confirm automatically")
        )
        if viewModel.isEditing { facts += limits }
        return facts
    }

    private var price: String? {
        guard viewModel.paidVisible, viewModel.chargeEnabled, let cents = viewModel.parsedPriceCents, cents > 0 else { return nil }
        let full = SchedulingMoney.format(cents: cents, currency: viewModel.currency)
        // No amount: the deposit customers are charged may have been set elsewhere, and this editor doesn't read it.
        return viewModel.collectMode == .deposit ? "\(full), with a deposit when they book" : full
    }

    /// The Advanced settings, each only when it limits something.
    private var limits: [LivePreviewFact] {
        var limits: [LivePreviewFact] = []
        let notice = viewModel.minNoticeHours
        if notice > 0 {
            limits.append(.init(icon: .timer, text: "Booked at least \(notice) \(notice == 1 ? "hour" : "hours") ahead"))
        }
        let horizon = viewModel.maxHorizonDays
        limits.append(.init(icon: .calendarDays, text: "Up to \(horizon) \(horizon == 1 ? "day" : "days") ahead"))
        if viewModel.dailyCap > 0 {
            limits.append(.init(icon: .listChecks, text: "At most \(viewModel.dailyCap) a day"))
        }
        let before = viewModel.bufferBeforeMin
        let after = viewModel.bufferAfterMin
        if before > 0 || after > 0 {
            let parts = [before > 0 ? "\(before) min before" : nil, after > 0 ? "\(after) min after" : nil].compactMap(\.self)
            limits.append(.init(icon: .hourglass, text: "Kept free: \(parts.formatted(.list(type: .and)))"))
        }
        return limits
    }
}
