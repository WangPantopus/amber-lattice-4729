//
//  ReassignSheet.swift
//  Pantopus
//
//  Gives a business's booking to someone else on its team, at the time it has
//  (business Wave C). Moving it to another time is `RescheduleReassignSheet`.
//

import SwiftUI

@Observable
@MainActor
final class ReassignViewModel {
    enum Phase: Equatable { case loading, ready, error }

    let booking: BookingDTO
    let eventName: String?
    let accent: Color
    private let businessId: String
    private let actions: BookingActions

    private(set) var phase: Phase = .loading
    private(set) var team: [AssignmentMember] = []
    private(set) var isSaving = false
    private(set) var error: String?
    /// The booking changed before this was sent: it is for the one shown here only, so the sheet closes.
    private(set) var changed: String?
    var pickedId: String? {
        didSet { error = nil }
    }

    init(owner: SchedulingOwner, businessId: String, booking: BookingDTO, eventName: String?, actions: BookingActions) {
        self.businessId = businessId
        self.booking = booking
        self.eventName = eventName
        self.actions = actions
        accent = owner.theme.accent
    }

    var subtitle: String {
        [eventName, booking.inviteeName, BookingsTime.shortWhen(startUTC: booking.startAt)]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    func isCurrent(_ member: AssignmentMember) -> Bool {
        member.id == booking.hostUserId
    }

    var actionTitle: String {
        let name = team.first { $0.id == pickedId }?.name.split(separator: " ").first
        return name.map { "Reassign to \($0)" } ?? "Reassign"
    }

    /// Who could take it, as the server says (`reassign_candidates` on the booking, decision 4): the person who has it
    /// first, then the people it can be given to. A server that doesn't say gives the team's list, as before.
    func load() async {
        if phase == .error { phase = .loading }
        let detail = try? await actions.detail(id: booking.id)
        guard !Task.isCancelled else { return }
        if let detail, let candidates = detail.reassignCandidates {
            let current = detail.assignedMember.map { [Self.member($0)] } ?? []
            team = current + candidates.map(Self.member)
            phase = .ready
            return
        }
        let members = await AssignmentLoader.members(businessId: businessId, client: .shared)
        guard !Task.isCancelled else { return }
        // Whoever has it comes first.
        team = members.filter { isCurrent($0) } + members.filter { !isCurrent($0) }
        phase = members.isEmpty ? .error : .ready
    }

    /// Nobody else can take it.
    var nobodyElse: Bool {
        phase == .ready && !team.contains { !isCurrent($0) }
    }

    private static func member(_ person: BookingTeamPersonDTO) -> AssignmentMember {
        AssignmentMember(id: person.id, name: person.name ?? "Team member", avatarURL: person.avatarUrl, role: nil)
    }

    /// Whether it has someone else now.
    func save() async -> Bool {
        guard let pickedId, !isSaving else { return false }
        isSaving = true
        error = nil
        defer { isSaving = false }
        do {
            _ = try await actions.reassign(id: booking.id, hostUserId: pickedId, reviewed: ReviewedBooking(booking))
            return true
        } catch SchedulingError.conflict("HOST_BUSY", _) {
            error = "They already have something at that time."
        } catch {
            changed = (error as? SchedulingError)?.bookingChanged
            if changed == nil { self.error = (error as? SchedulingError)?.userMessage ?? "Couldn't reassign it. Try again." }
        }
        return false
    }
}

struct ReassignSheet: View {
    @State private var viewModel: ReassignViewModel
    private let onCompleted: () async -> Void
    private let onSaid: (String) async -> Void

    init(
        viewModel: ReassignViewModel,
        onCompleted: @escaping () async -> Void,
        onSaid: @escaping (String) async -> Void
    ) {
        _viewModel = State(wrappedValue: viewModel)
        self.onCompleted = onCompleted
        self.onSaid = onSaid
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    VStack(alignment: .leading, spacing: Spacing.s1) {
                        SheetTitle(text: "Who's doing it?")
                        Text(viewModel.subtitle)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .closesSheetAtCorner(waits: viewModel.isSaving)
                    people
                }
                .padding(Spacing.s4)
            }
            footer
        }
        .background(Theme.Color.appSurface)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
        .task { await viewModel.load() }
        .dismissesOnEscape(enabled: !viewModel.isSaving)
        // While it is being saved it stays, on a phone too: only it says when that failed.
        .keepsTypedWords(false, isBusy: viewModel.isSaving)
        .accessibilityIdentifier("scheduling.reassignSheet")
    }

    @ViewBuilder private var people: some View {
        switch viewModel.phase {
        case .loading:
            VStack(spacing: Spacing.s2) {
                ForEach(0..<3, id: \.self) { _ in Shimmer(height: 60, cornerRadius: Radii.lg) }
            }
            .accessibilityLabel("Loading your team")
        case .error:
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text("Couldn't load your team.")
                    .scaledFont(14)
                    .foregroundStyle(Theme.Color.appText)
                GhostButton(title: "Try again") { await viewModel.load() }
            }
        case .ready:
            VStack(alignment: .leading, spacing: Spacing.s2) {
                ForEach(viewModel.team) { person($0) }
                if viewModel.nobodyElse {
                    Text("Nobody else on the team does this service.")
                        .scaledFont(14)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .accessibilityIdentifier("scheduling.reassign.nobodyElse")
                }
            }
        }
    }

    private func person(_ member: AssignmentMember) -> some View {
        let isCurrent = viewModel.isCurrent(member)
        let isOn = viewModel.pickedId == member.id || (viewModel.pickedId == nil && isCurrent)
        return Button { viewModel.pickedId = isCurrent ? nil : member.id } label: {
            HStack(spacing: Spacing.s3) {
                BookingAvatar(ownerType: "business", name: member.name, size: 36)
                VStack(alignment: .leading, spacing: 2) {
                    Text(member.name)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Theme.Color.appText)
                    if isCurrent {
                        Text("Has it now")
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                Spacer(minLength: Spacing.s0)
                if isOn { Icon(.checkCircle, size: 20, color: viewModel.accent) }
            }
            .padding(.horizontal, Spacing.s3)
            .frame(maxWidth: .infinity, minHeight: 60)
            .contentShape(Rectangle())
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .strokeBorder(isOn ? viewModel.accent : Theme.Color.appBorder, lineWidth: 1.5)
            )
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isOn ? .isSelected : [])
        .accessibilityIdentifier("scheduling.reassign.\(member.id)")
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if let error = viewModel.error {
                Text(error)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("scheduling.reassign.error")
            }
            SheetCTAButton(
                title: viewModel.actionTitle,
                icon: .userRound,
                tone: .accent(viewModel.accent),
                isLoading: viewModel.isSaving,
                isEnabled: viewModel.pickedId != nil
            ) {
                if await viewModel.save() {
                    await onCompleted()
                } else if let changed = viewModel.changed {
                    await onSaid(changed)
                }
            }
            .accessibilityIdentifier("scheduling.reassign.save")
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s3)
        .overlay(alignment: .top) { Rectangle().fill(Theme.Color.appBorder).frame(height: 1) }
    }
}
