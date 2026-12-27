//
//  PlanInviteSheet.swift
//  Pantopus
//
//  "Invite friends" for a plan's host (founder decision, October 31). One
//  search box finds people the host knows on Pantopus or takes an email
//  address; "Text an invite" makes a one-person link for the phone's share
//  sheet. Below, the invitations already sent and where each stands. The
//  same screen on Android (PlanInviteSheet.kt), with the same test tags.
//

import SwiftUI

struct PlanInviteSheet: View {
    let card: PlanCardDTO

    @State private var viewModel: PlanInviteViewModel
    /// Plans for the holidays (board 16): one link for everyone, where the plan takes it.
    @State private var openLink: PlanOpenLinkModel?
    /// The same people again (board 30): the row shows only when the host has a past plan to offer.
    @State private var pastPeople: PlanPastPeopleModel
    private let samePeopleFrom: String?
    @State private var toast: String?
    @Environment(\.dismiss) private var dismiss
    @FocusState private var searchFocused: Bool

    init(card: PlanCardDTO, samePeopleFrom: String? = nil) {
        self.card = card
        self.samePeopleFrom = samePeopleFrom
        _viewModel = State(initialValue: PlanInviteViewModel(planId: card.id, atHome: card.placeKind == .home))
        _openLink = State(initialValue: card.takesOpenLink ? PlanOpenLinkModel(planId: card.id, atHome: card.placeKind == .home) : nil)
        _pastPeople = State(initialValue: PlanPastPeopleModel(planId: card.id))
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                // The people to pick; where two columns fit, the other ways to invite and who was invited beside them.
                PlaceColumns {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        Text(subtitle)
                            .planFont(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                        searchField
                        if let email = viewModel.emailInQuery { emailRow(email) }
                        if viewModel.chosenCount > 0 { chosen }
                        people
                    }
                    .placeColumn(.leading, order: 0)
                    if viewModel.phase == .loaded {
                        otherWays
                            .modifier(PlaceColumnGap(oneColumn: Spacing.s4, twoColumns: 0))
                            .placeColumn(.trailing, order: 1)
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s6)
            }
            .scrollDismissesKeyboard(.interactively)
            sendBar
        }
        .background(Theme.Color.appSurface)
        .presentationDragIndicator(.visible)
        // People to pick and the open link: page-sized on an iPad, not a tall narrow form.
        .presentationSizingPageOnIPad()
        .presentationCornerRadius(26)
        .presentationBackground(Theme.Color.appSurface)
        // While invitations are on their way it stays, on a phone too: only it says who wasn't invited.
        .keepsTypedWords(holdsChoice, isBusy: viewModel.isSending)
        .task { await viewModel.load() }
        .task { await pastPeople.loadPlans(opening: samePeopleFrom) }
        .task(id: viewModel.searchText) {
            // A short pause while typing, then the people list for the name.
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            await viewModel.search()
        }
        .alert("Share your address?", isPresented: $viewModel.asksAboutAddress) {
            Button("Invite") { Task { await viewModel.agreeToShareAddress() } }
            Button("Not now", role: .cancel) {}
        } message: {
            Text("This plan is at your place. People you invite see your address once they say they're in.")
        }
        .overlay(alignment: .bottom) { toastView }
        .onChange(of: viewModel.list?.openLink, initial: true) { _, state in openLink?.seed(state) }
        .onChange(of: viewModel.notice) { _, notice in
            guard let notice else { return }
            toast = notice
            viewModel.notice = nil
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planInviteSheet")
    }

    // MARK: - Header

    /// People are chosen, a name or an address is typed, or an invitation is on its way: Esc doesn't drop those, nor does a
    /// tap beside the sheet.
    private var holdsChoice: Bool {
        viewModel.chosenCount > 0 || !viewModel.query.isEmpty || viewModel.isSending
    }

    private var header: some View {
        HStack {
            Text("Invite friends")
                .planFont(.h3)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Button { dismiss() } label: {
                Icon(.x, size: 16, color: Theme.Color.appText)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Theme.Color.appSurfaceSunken))
                    .pointerLift(cornerRadius: Radii.pill)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .disabled(viewModel.isSending)
            .accessibilityLabel("Close")
            .accessibilityIdentifier("planInviteClose")
            .closesOnEscape(enabled: !holdsChoice) { dismiss() }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s5)
    }

    private var subtitle: String {
        // Playdates too: no verified address is needed since November 7 (founder decision), as on Android.
        let start = "\(card.title). They're in as soon as they say yes"
        return viewModel.atHome ? "\(start), and see your address then." : "\(start)."
    }

    // MARK: - Search

    private var searchField: some View {
        HStack(spacing: 10) {
            Icon(.search, size: 18, color: Theme.Color.appTextMuted)
                .allowsHitTesting(false)
            TextField("Name or email", text: $viewModel.query)
                .planFont(.body)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.emailAddress)
                .submitLabel(.done)
                .focused($searchFocused)
                .onSubmit { viewModel.addEmailFromQuery() }
                .accessibilityLabel("Name or email")
                .accessibilityIdentifier("planInviteSearch")
            if !viewModel.query.isEmpty {
                Button { viewModel.query = "" } label: {
                    Icon(.xCircle, size: 18, color: Theme.Color.appTextMuted)
                        .hitArea(horizontal: 8, vertical: 8)
                        // Around the glyph, as wide as what is tapped.
                        .padding(Spacing.s2)
                        .pointerHighlight(cornerRadius: Radii.pill)
                        .padding(-Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear")
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 48)
        .typesInFieldOnTap($searchFocused)
        .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
    }

    /// "Invite alex@example.com by email".
    private func emailRow(_ email: String) -> some View {
        Button { viewModel.addEmailFromQuery() } label: {
            HStack(spacing: Spacing.s3) {
                iconSquare(.mail)
                VStack(alignment: .leading, spacing: 0) {
                    Text("Invite \(email)")
                        .planFont(.bodyStrong)
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Text("By email. Pantopus sends it, with the plan's card.")
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(.plusCircle, size: 22, color: Theme.Color.primary600)
            }
            .contentShape(Rectangle())
            .planRowInCard()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("planInviteAddEmail")
    }

    /// The people and addresses chosen, each with an X.
    private var chosen: some View {
        ScrollView(.horizontal) {
            HStack(spacing: Spacing.s2) {
                ForEach(viewModel.chosenPeople) { person in
                    chip(person.displayName, icon: .user) { viewModel.removePerson(person.userId) }
                }
                ForEach(viewModel.chosenEmails, id: \.self) { email in
                    chip(email, icon: .mail) { viewModel.removeEmail(email) }
                }
            }
        }
        .scrollIndicators(.hidden)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planInviteChosen")
    }

    private func chip(_ text: String, icon: PantopusIcon, onRemove: @escaping () -> Void) -> some View {
        HStack(spacing: 6) {
            Icon(icon, size: 14, color: Theme.Color.primary700)
            Text(text)
                .planFont(.smallStrong)
                .foregroundStyle(Theme.Color.primary700)
                .lineLimit(1)
            Button(action: onRemove) {
                Icon(.x, size: 12, strokeWidth: 2.5, color: Theme.Color.primary700)
                    .frame(width: 24, height: 24)
                    .pointerHighlight(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove \(text)")
        }
        .padding(.leading, 10)
        .padding(.trailing, Spacing.s1)
        .frame(minHeight: 36)
        .background(Capsule().fill(Theme.Color.primary100))
    }
}

// MARK: - People, text invite and the invitations sent

extension PlanInviteSheet {
    @ViewBuilder private var people: some View {
        switch viewModel.phase {
        case .loading:
            VStack(alignment: .leading, spacing: Spacing.s3) {
                ForEach(0..<3, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .fill(Theme.Color.appSurfaceSunken)
                        .frame(height: 52)
                }
            }
            .accessibilityLabel("Loading")
        case let .error(message):
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text("Couldn't load your people").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                Text(message).planFont(.small).foregroundStyle(Theme.Color.appTextSecondary)
                Button("Try again") { Task { await viewModel.load() } }
                    .planButton(.secondary, size: .small)
                    .accessibilityIdentifier("planInviteRetry")
            }
        case .loaded:
            peopleSection
        }
    }

    /// A text, a past plan's people, the open link and the invitations sent.
    private var otherWays: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            textInviteCard
            PlanPastPeopleEntry(model: pastPeople) { sent in Task { await viewModel.invitedFromPlan(sent) } }
            if let openLink { PlanOpenLinkCard(model: openLink) { toast = $0 } }
            sentSection
            Text("Each invitation is for one person. Emails and texts show the plan's card and area, never your address.")
                .planFont(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var peopleSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text.planOverline(viewModel.searchText.isEmpty ? "People you know" : "People")
                .padding(.bottom, Spacing.s1)
            if let problem = viewModel.peopleProblem {
                RefreshNotice(text: problem) { Task { await viewModel.search() } }
            } else if viewModel.people.isEmpty {
                Text(viewModel.searchText.isEmpty
                    ? "Your connections and people who came to your plans show here. Anyone else: type their email."
                    : "No one you know by that name. Type their email to invite them.")
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.vertical, Spacing.s2)
            }
            ForEach(Array(viewModel.people.enumerated()), id: \.element.id) { index, person in
                if index > 0 { Divider().overlay(Theme.Color.appBorder) }
                personRow(person)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planInvitePeople")
    }

    private func personRow(_ person: PlanInviteCandidateDTO) -> some View {
        Button { viewModel.toggle(person) } label: {
            HStack(spacing: Spacing.s3) {
                PlanAvatar(name: person.displayName, url: person.avatarUrl)
                VStack(alignment: .leading, spacing: 0) {
                    Text(person.displayName).planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                    Text(PlanInviteLines.reason(person.reason))
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let state = person.state {
                    Text(PlanInviteLines.candidateState(state))
                        .planFont(.smallStrong)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                } else {
                    PlanCheckbox(isOn: viewModel.isChosen(person))
                }
            }
            .padding(.vertical, 10)
            .contentShape(Rectangle())
            .planRowInCard()
        }
        .buttonStyle(.plain)
        .disabled(person.state != nil)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(viewModel.isChosen(person) ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("planInvitePerson")
    }

    private var textInviteCard: some View {
        PlanCardBox(padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: Spacing.s3) {
                    iconSquare(.messageCircle)
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Text an invite").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                        Text("Send a link from your \(DeviceWords.plainName). It works for one person, so make one for each friend.")
                            .planFont(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Button { Task { await viewModel.makeTextInvite() } } label: {
                    PlanButtonLabel(title: "Text an invite", icon: .send, kind: .secondary, isLoading: viewModel.isMakingLink)
                }
                .planButton(.secondary, size: .small)
                .disabled(viewModel.isMakingLink)
                .systemShareSheet(
                    isPresented: Binding(get: { viewModel.textInvite != nil }, set: { if !$0 { viewModel.textInvite = nil } }),
                    detents: [.medium, .large],
                    onCompleted: { Task { await viewModel.textInviteShared() } },
                    items: { viewModel.textInvite?.items ?? [] }
                )
                .accessibilityIdentifier("planInviteText")
            }
        }
    }

    @ViewBuilder private var sentSection: some View {
        let rows = viewModel.list?.invites ?? []
        let unopened = viewModel.list?.unopenedLinks ?? 0
        if !rows.isEmpty || unopened > 0 {
            VStack(alignment: .leading, spacing: 0) {
                Text.planOverline(PlanInviteLines.sentTitle(viewModel.list?.counts))
                    .padding(.bottom, Spacing.s1)
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                    if index > 0 { Divider().overlay(Theme.Color.appBorder) }
                    sentRow(row)
                }
                if unopened > 0 {
                    if !rows.isEmpty { Divider().overlay(Theme.Color.appBorder) }
                    HStack(spacing: Spacing.s3) {
                        iconSquare(.messageCircle)
                        Text(unopened == 1 ? "1 text invite not opened yet" : "\(unopened) text invites not opened yet")
                            .planFont(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .padding(.vertical, 10)
                    .accessibilityIdentifier("planInviteUnopened")
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("planInviteSent")
        }
    }

    private func sentRow(_ row: PlanInviteRowDTO) -> some View {
        HStack(spacing: Spacing.s3) {
            if let person = row.person {
                PlanAvatar(name: person.displayName, url: person.avatarUrl)
            } else {
                iconSquare(row.channel == .email ? .mail : .messageCircle)
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(row.title)
                    .planFont(.bodyStrong)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text(PlanInviteLines.state(row))
                    .planFont(.small)
                    .foregroundStyle(row.emailFailed || row.state == .asked ? Theme.Color.warning : Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if row.canCancel {
                Menu {
                    Button(row.isGuestIn ? "Remove guest" : "Take back invitation", role: .destructive) {
                        Task { await viewModel.cancel(row) }
                    }
                } label: {
                    Icon(.moreHorizontal, size: 18, color: Theme.Color.appTextSecondary)
                        .frame(width: 44, height: 44)
                        .pointerHighlight()
                }
                .accessibilityLabel("More for \(row.title)")
                .accessibilityIdentifier("planInviteRowMenu")
            }
        }
        .padding(.vertical, Spacing.s1)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planInviteRow")
    }

    private func iconSquare(_ icon: PantopusIcon) -> some View {
        RoundedRectangle(cornerRadius: 12, style: .continuous)
            .fill(Theme.Color.primary100)
            .frame(width: 40, height: 40)
            .overlay(Icon(icon, size: 20, color: Theme.Color.primary700))
            .accessibilityHidden(true)
    }

    // MARK: - Send

    private var sendBar: some View {
        VStack(spacing: Spacing.s2) {
            if let error = viewModel.error {
                Text(error)
                    .planFont(.footnote)
                    .foregroundStyle(Theme.Color.error)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("planInviteError")
            }
            Button { Task { await viewModel.send() } } label: {
                PlanButtonLabel(title: sendTitle, kind: .primary, isLoading: viewModel.isSending)
            }
            .planButton(.primary)
            .disabled(viewModel.chosenCount == 0 || viewModel.isSending)
            .accessibilityIdentifier("planInviteSend")
            .sendsOnCommandReturn(enabled: viewModel.chosenCount > 0, isSending: viewModel.isSending) { Task { await viewModel.send() } }
        }
        // On a big screen a phone's button, on one page of the Duo while it is half folded, not on the fold.
        .padBottomActionWidth()
        .besideFold()
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s3)
        .padding(.bottom, Spacing.s2)
        .background(Theme.Color.appSurface)
        .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
    }

    private var sendTitle: String {
        switch viewModel.chosenCount {
        case 0: "Choose people to invite"
        case 1: "Send invite"
        default: "Send \(viewModel.chosenCount) invites"
        }
    }

    @ViewBuilder private var toastView: some View {
        if let toast {
            ToastView(message: ToastMessage(text: toast))
                .padding(.bottom, 96)
                .dismissToast(after: toast, minimum: 2.5) {
                    self.toast = nil
                }
        }
    }
}
