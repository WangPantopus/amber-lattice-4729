//
//  DiscoverySlotPickerView.swift
//  Pantopus
//
//  C6 Date + Time Slot Picker (Stream I5). Summary header (event type +
//  duration) stacked over the Foundation `SlotPicker` in one scroll. The
//  SlotPicker owns the tappable timezone chip, month calendar, Morning/Afternoon
//  slot groups, and the day-full / no-availability calm states (C8 inline).
//  C7 Timezone Selector is the Foundation `TimezoneSelectorSheet`, presented
//  locally; choosing a zone re-fetches slots.
//

import SwiftUI

struct DiscoverySlotPickerView: View {
    @State private var viewModel: DiscoverySlotPickerViewModel
    @State private var showTimezoneSheet = false
    @State private var waitlist: WaitlistJoinViewModel?
    @State private var requests = WaitlistRequests()
    @State private var savingChoice = false

    init(viewModel: DiscoverySlotPickerViewModel) {
        _viewModel = State(wrappedValue: viewModel)
    }

    var body: some View {
        // The notice remains until another choice. Keep the last row visible and tappable.
        VStack(spacing: 0) {
            content.disabled(savingChoice)
            if viewModel.slotJustTaken {
                slotTakenToast
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .animation(.spring(response: 0.35, dampingFraction: 0.78), value: viewModel.slotJustTaken)
            }
        }
        .sheet(item: $waitlist) { model in
            WaitlistJoinSheet(viewModel: model, accent: viewModel.accent) { waitlist = nil }
        }
        .background(Theme.Color.appBg)
        .navigationTitle(viewModel.title)
        .navigationBarTitleDisplayMode(.inline)
        .task { await viewModel.load() }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .accessibilityIdentifier("scheduling.slotPicker")
        .sheet(isPresented: $showTimezoneSheet) {
            TimezoneSelectorSheet(
                selectedIdentifier: viewModel.timezoneId,
                accent: viewModel.accent,
                onSelect: { identifier in
                    Task { await viewModel.changeTimezone(identifier) }
                },
                onDone: { showTimezoneSheet = false }
            )
            // A steady card on iPad: the search's results would otherwise grow and shrink it.
            .frame(idealHeight: 560)
            .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        }
    }

    // MARK: - Slot-just-taken toast (Frame 6)

    /// Warning shown when another booking takes the selected slot.
    /// Design Frame 6: amber fill + 1px amber border + triangle-alert icon +
    /// "That time was just taken". Sits below the scrollable choices.
    private var slotTakenToast: some View {
        HStack(spacing: Spacing.s2) {
            Icon(.triangleAlert, size: 15, strokeWidth: 2.2, color: Theme.Color.warning)
            Text("That time was just taken")
                .font(.system(size: 12.5, weight: .bold))
                .foregroundStyle(Theme.Color.warning)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .background(Theme.Color.warningBg)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .strokeBorder(Theme.Color.warningLight, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .shadow(color: Theme.Color.warning.opacity(0.18), radius: 8, y: 4)
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s5)
        .accessibilityLabel("That time was just taken. Please select another.")
        .besideFoldKeepingSize()
    }

    @ViewBuilder
    private var content: some View {
        switch viewModel.phase {
        case let .error(message):
            errorState(message)
        case .expiredOpening:
            EmptyState(
                icon: .link,
                headline: "Open the link again",
                subcopy: "We couldn’t check this opening in time. Reopen the original link to check its start and length."
            )
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .paused:
            pausedScroll
        case let .otherWays(other):
            OtherWaysPage(other: other)
        case .loading, .ready:
            pickerScroll
        }
    }

    private var pickerScroll: some View {
        ScrollView {
            // Where the screen holds two phone-wide columns: the service, who does it and the month on the left, the
            // day's times on the right; elsewhere one column in this order.
            WideColumns {
                summaryHeader.schedulingSection(.leading, order: 0)
                if viewModel.openingChanged {
                    openingChangedNote.schedulingSection(.leading, order: 1)
                }
                if let choice = openingChoice {
                    WaitlistOfferChoice(choice: choice, accent: viewModel.accent, saving: $savingChoice)
                        .id(choice)
                        .schedulingSection(.leading, order: 1)
                }
                if !viewModel.hosts.isEmpty || viewModel.missingHost != nil {
                    hostPicker.schedulingSection(.leading, order: 2)
                }
                if viewModel.showsPlaceTimes {
                    placeTimesLine.schedulingSection(.leading, order: 3)
                }
                SlotPicker(
                    firstOrder: 4,
                    state: viewModel.slotPickerState,
                    slots: viewModel.daySlots,
                    timeZoneIdentifier: viewModel.timezoneId,
                    timeZoneLabel: viewModel.timezoneLabel,
                    accent: viewModel.accent,
                    monthAnchor: viewModel.monthAnchor,
                    selectedDate: viewModel.selectedDate,
                    availableDays: viewModel.availableDays,
                    selectedSlotStart: viewModel.oneOffToken == nil ? viewModel.selectedSlotStart : nil,
                    dstHint: viewModel.dstHint,
                    opensDaysWithNoTimes: true,
                    showsFinishTimes: viewModel.oneOffToken != nil,
                    onSelectDate: { viewModel.selectDate($0) },
                    onSelectSlot: { viewModel.selectSlot($0) },
                    onChangeMonth: { delta in Task { await viewModel.changeMonth(delta) } },
                    onTapTimeZone: { showTimezoneSheet = true },
                    onJumpNextAvailable: { Task { await viewModel.jumpNextAvailable() } }
                )
                if viewModel.waitlistAvailable {
                    waitlistChoice.schedulingSection(.trailing, order: 10)
                }
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .wideColumnsScreen()
    }

    private var openingChoice: WaitlistOfferChoice.Choice? {
        guard viewModel.phase == .ready, let viewer = CustomerWaitlist.current,
              let asked = viewModel.linkedOpening, let minutes = asked.minutes,
              let provider = viewModel.host, provider.id == asked.hostID, viewModel.missingHost == nil,
              let service = viewModel.eventType, service.waitlistWithProvider == true, let revision = service.termsRevision,
              let zone = TimeZone(identifier: viewModel.timezoneId) else { return nil }
        let query = WaitlistOfferQuery(
            actorID: viewer.id,
            serviceID: service.id,
            providerID: provider.id,
            start: Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(asked.time),
            minutes: minutes,
            revision: revision
        )
        let available = viewModel.offeredSlots.contains { SchedulingTime.parseUTC($0.start) == asked.time }
        return .init(viewer: viewer, query: query, start: asked.time, zone: zone, provider: provider.name, available: available)
    }

    @ViewBuilder private var waitlistChoice: some View {
        if viewModel.host != nil, viewModel.eventType?.waitlistWithProvider != true {
            Text("To join the waitlist for any provider, choose Anyone. Your current choice keeps the search with this person.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        } else if let model = viewModel.makeWaitlist(requests: requests) {
            if model.provider != nil, !model.usesAccount {
                Text("Sign in to request an opening with this person. Their times are still available to browse.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else if model.currentSession {
                let title = model.showsResult ? "View waitlist request" : model.joinTitle
                ExtrasGhostButton(title: title, icon: .bell, foreground: viewModel.accent) {
                    if model.currentSession { waitlist = model }
                }
                .accessibilityIdentifier("scheduling.slotPicker.waitlist")
            } else {
                ExtrasInlineError(message: "Check your sign-in before joining the waitlist.")
            }
        } else if viewModel.host != nil {
            Text("A notice for this person isn’t available. Choose Anyone to check other providers.")
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private var openingChangedNote: some View {
        Text("This opening is no longer available: the person or the service changed. Nothing was booked. Check other times below.")
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.warning)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("scheduling.slotPicker.openingChanged")
    }

    private var placeTimesLine: some View {
        Text("These are the times where it takes place, not where you are now.")
            .pantopusTextStyle(.caption)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("scheduling.slotPicker.placeTimes")
    }

    /// "Who would you like?": anyone first, then each person who does this service.
    private var hostPicker: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Who would you like?")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let host = viewModel.missingHost {
                Text("\(host.name) is no longer listed. Choose who you’d like before picking a time.")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.warning)
            }
            if WideLayout.isBigScreen {
                // Everyone in sight, on as many lines as it takes: scrolled past the column's edge they would run over
                // the day's times beside it.
                ExtrasFlowLayout { hostChips }
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Spacing.s2) { hostChips }
                }
                .scrollClipDisabled()
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("scheduling.slotPicker.hosts")
    }

    @ViewBuilder
    private var hostChips: some View {
        hostChip("Anyone", isOn: viewModel.host == nil, id: "anyone") { viewModel.pickHost(nil) }
        ForEach(viewModel.hosts) { host in
            hostChip(host.name, isOn: viewModel.host == host, id: host.id) { viewModel.pickHost(host) }
        }
    }

    private func hostChip(_ name: String, isOn: Bool, id: String, pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            Text(name)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(isOn ? Theme.Color.appTextInverse : Theme.Color.appText)
                .padding(.horizontal, 14)
                .frame(minHeight: 40)
                .background(isOn ? viewModel.accent : Theme.Color.appSurface, in: Capsule())
                .overlay(Capsule().stroke(isOn ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Capsule())
                .pointerCardHover(cornerRadius: Radii.pill)
                .hitAreaOnBigScreens(vertical: 2)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("scheduling.slotPicker.host.\(id)")
    }

    private var pausedScroll: some View {
        ScrollView {
            // In the picker's columns: the service stays on the left, the note stands where the times would be.
            WideColumns {
                summaryHeader.schedulingSection(.leading, order: 0)
                DiscoveryNotice(
                    icon: .pause,
                    title: "This page isn't taking bookings right now",
                    message: "Check back later — the host can reopen it at any time."
                )
                .schedulingSection(.trailing, order: 1)
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s4)
        }
        .wideColumnsScreen()
    }

    // MARK: - Summary header

    private var summaryHeader: some View {
        HStack(spacing: Spacing.s3) {
            Icon(
                viewModel.eventType?.whereText == nil ? DiscoveryLocation.icon(mode: viewModel.eventType?.locationMode) : .mapPin,
                size: 16,
                color: viewModel.accent
            )
            .frame(width: 34, height: 34)
            .background(viewModel.accentBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                if let name = viewModel.eventType?.name {
                    Text(name)
                        .pantopusTextStyle(.small)
                        .fontWeight(.semibold)
                        .foregroundStyle(Theme.Color.appText)
                } else {
                    Shimmer(width: 140, height: 14)
                }
                if let detail = viewModel.summaryDetail {
                    Text(detail)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                } else if viewModel.eventType == nil {
                    Shimmer(width: 90, height: 11)
                }
            }
            Spacer(minLength: Spacing.s2)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .fill(Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
        )
    }

    private func errorState(_ message: String) -> some View {
        VStack {
            Spacer(minLength: Spacing.s0)
            EmptyState(
                icon: .link,
                headline: message,
                subcopy: "It may have been turned off or moved.",
                cta: .init(title: "Try again") { await viewModel.refresh() }
            )
            Spacer(minLength: Spacing.s0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

extension DiscoverySlotPickerViewModel {
    /// The times stand in the place's clock, and it isn't the one here.
    var showsPlaceTimes: Bool {
        guard let place = placeTimezoneId, place == timezoneId, let zone = TimeZone(identifier: place) else { return false }
        return zone.secondsFromGMT(for: selectedDate) != TimeZone.current.secondsFromGMT(for: selectedDate)
    }

    /// The host pillar accent (sky / green / violet) for today/selected.
    var accent: Color {
        DiscoveryTheme.accent(forOwnerType: ownerType)
    }

    /// The lightest pillar tint for the summary icon tile.
    var accentBg: Color {
        DiscoveryTheme.accentBg(forOwnerType: ownerType)
    }

    // MARK: - Derived

    var timezoneLabel: String {
        DiscoveryTimeZone.abbreviation(for: timezoneId)
    }

    var availableDays: Set<Date> {
        DiscoveryCalendar.availableDays(offeredSlots, tz: timezoneId)
    }

    var daySlots: [SlotDTO] {
        DiscoveryCalendar.slots(offeredSlots, on: selectedDate, tz: timezoneId)
    }

    /// The times of whoever is picked; everyone's for anyone.
    var offeredSlots: [SlotDTO] {
        guard let host else { return rangeSlots }
        guard missingHost == nil else { return [] }
        return rangeSlots.filter { $0.hostIds?.contains(host.id) == true }
    }

    var dstHint: String? {
        DiscoveryCalendar.dstHint(monthAnchor: monthAnchor, tz: timezoneId)
    }

    /// `true` while a slot-taken race condition is active (Frame 6 toast is visible).
    var slotJustTaken: Bool {
        takenSlotStart != nil
    }

    var slotPickerState: SlotPicker.LoadState {
        switch phase {
        case .loading:
            return .loading
        case .error, .paused, .otherWays, .expiredOpening:
            return .noAvailability
        case .ready:
            if availableDays.isEmpty { return .noAvailability }
            return daySlots.isEmpty ? .dayFull : .loaded
        }
    }

    var summaryDetail: String? {
        guard let eventType else { return nil }
        let minutes = oneOffToken == nil ? openingMinutes ?? eventType.defaultDuration ?? eventType.durations?.first : nil
        let duration = minutes.map(EdgeFormat.duration)
        let trailing = hostName.map { "with \($0)" }
            ?? DiscoveryLocation.label(mode: eventType.locationMode, detail: eventType.locationDetail)
        let details = [duration, trailing].compactMap { $0 }
        return details.isEmpty ? nil : details.joined(separator: " · ")
    }

    var missingHost: BookingHostDTO? {
        guard let host, !hosts.contains(where: { $0.id == host.id }) else { return nil }
        return host
    }
}

#if DEBUG
#Preview("Slot picker") {
    NavigationStack {
        DiscoverySlotPickerView(viewModel: .previewLoaded())
    }
}

#Preview("Slot picker · Slot just taken") {
    NavigationStack {
        DiscoverySlotPickerView(viewModel: .previewSlotTaken())
    }
}
#endif
