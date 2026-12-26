//
//  PlanGoingAndHosting.swift
//  Pantopus
//
//  Board J7 "You're in" (the exact place, the host's note, Directions,
//  Calendar, the group chat, who's going) and board H9 "Your plan" for its
//  host (requests, who's going, message guests, share, change, cancel).
//

import MapKit
import SwiftUI

// MARK: - J7

struct PlanGoingSection: View {
    let viewModel: PlanScreenViewModel
    let card: PlanCardDTO
    let onOpenChat: () -> Void
    let onConfirm: (PlanConfirmation) -> Void
    /// A person's profile, from their photo in who's going.
    let onOpenProfile: (String) -> Void
    /// Plans for the holidays (board 20): "Change" on the banner opens board 18's sheet.
    var onAnswer: () -> Void = {}

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var bannerShift: CGFloat = 0
    @State private var bannerOpacity: Double = 1
    @State private var justNow = false
    @State private var showsCalendar = false

    var body: some View {
        Group {
            if card.answersWithNumbers {
                PlanAnswerBanner(kind: .isIn, line: card.myNumbers(viewModel.plan?.myRequest), bring: card.bringOpen, onChange: onAnswer)
            } else if let unlocked = card.dealUnlockedBanner {
                PlanDealUnlockedBanner(text: unlocked)
            } else {
                PlanBanner(tone: .success, icon: .check, title: "You're in", message: yesLine, bring: card.bringOpen)
            }
        }
        .offset(y: bannerShift)
        .opacity(bannerOpacity)
        .onChange(of: viewModel.revealToken) { _, _ in playBanner() }
        if viewModel.plan?.myRequest?.reconfirmNeeded == true {
            reconfirm
        }
        VStack(alignment: .leading, spacing: 6) {
            // Board Online: the kind and "Online" (and "Private" for a private one) over the title.
            if card.isOnline { PlanCardTag(card: card) } else if card.isPrivate { PlanPrivateChip() }
            Text(card.title)
                .planFont(.h2)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if card.isOnline {
                PlanFactRow(icon: .mapPin, text: PlanOnlineCopy.whereLine(card))
            } else if let place = viewModel.plan?.place {
                placeLine(place)
            }
            PlanFactRow(icon: .calendar, text: PlanScreenLines.when(card))
            if let line = PlanRepeatCopy.line(card) { PlanRepeatLine(text: line, spoken: PlanRepeatCopy.spoken(card)) }
        }
        if card.isOnline, let place = viewModel.plan?.place { PlanOnlineLinkCard(card: card, place: place) } // board Online
        PlanGoingExtraCards(viewModel: viewModel, card: card) // deals and paid (B1, B2), then the extras (chip in)
        if let note = viewModel.plan?.place?.note, !note.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                HStack(spacing: Spacing.s2) {
                    Icon(.lock, size: 14, color: Theme.Color.appTextSecondary)
                    Text("From \(hostFirst), only for people who are in")
                        .planFont(.footnote)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Text(note).planFont(.body).foregroundStyle(Theme.Color.appText).fixedSize(horizontal: false, vertical: true)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous).fill(card.kind.tint))
            .accessibilityElement(children: .combine)
        }
        // Board 20: the bring list for someone who is in.
        if let bring = card.bring { PlanBringGuestCard(viewModel: viewModel, bring: bring).id(PlanBringScroll<EmptyView>.anchor) }
        HStack(spacing: Spacing.s2) {
            if !card.isOnline { // nowhere to go for an online plan
                Button(action: openDirections) { PlanButtonLabel(title: "Directions", icon: .locationArrow, kind: .tonal, stacked: true) }
                    .planButton(.tonal, size: .stack)
                    .disabled(viewModel.plan?.place?.coordinate == nil)
                    .accessibilityIdentifier("planDirections")
            }
            Button { showsCalendar = true } label: {
                PlanButtonLabel(title: "Calendar", icon: .calendar, kind: .tonal, stacked: true)
            }
            .planButton(.tonal, size: .stack)
            .disabled(card.startsAtDate == nil)
            .accessibilityLabel("Add to calendar")
            .accessibilityIdentifier("planCalendar")
            Button(action: onOpenChat) { PlanButtonLabel(title: "Group chat", icon: .messageCircle, kind: .tonal, stacked: true) }
                .planButton(.tonal, size: .stack)
                .disabled(viewModel.plan?.chatRoomId == nil)
                .accessibilityIdentifier("planGroupChat")
        }
        PlanMyWords(note: viewModel.plan?.myRequest?.note, host: hostFirst)
        PlanBringFriendRow(viewModel: viewModel, card: card)
        if let people = viewModel.plan?.people, !people.isEmpty {
            PlanPeopleLine(
                people: people,
                myPartySize: viewModel.plan?.myRequest?.partySize ?? 1,
                onOpenPerson: onOpenProfile,
                business: card.business,
                kidsWelcome: card.answersWithNumbers && card.kidsWelcome,
                kidsTotal: true
            )
        }
        Color.clear.frame(height: 1)
            .sheet(isPresented: $showsCalendar) {
                PlanCalendarEditor(card: card, place: viewModel.plan?.place) { showsCalendar = false }
                    .ignoresSafeArea()
            }
    }

    private var hostFirst: String {
        PlanCardLines.hostName(card)
    }

    /// "Sam said yes · just now" (board J7), then "· 12 min ago" and later times
    /// (as on Android); "You got in right away" when a rule let them in.
    private var yesLine: String {
        let request = viewModel.plan?.myRequest
        let said = request?.decidedBy == "rule" ? "You got in right away" : "\(hostFirst) said yes"
        if let decided = PlanTime.parse(request?.decidedAt) { return "\(said) · \(PlanFormat.ago(decided))" }
        return justNow ? "\(said) · just now" : said
    }

    private func placeLine(_ place: PlanPlaceDTO) -> some View {
        let name = place.name ?? (card.placeKind == .home ? "\(hostFirst)'s place" : "The place")
        return HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(card.placeKind == .home ? .home : .mapPin, size: 16, color: Theme.Color.appTextSecondary)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
            (Text(name).fontWeight(.semibold) + Text(place.address.map { " · \($0)" } ?? ""))
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
        .accessibilityElement(children: .combine)
    }

    private var reconfirm: some View {
        let words = stillComingWords
        return VStack(alignment: .leading, spacing: 10) {
            PlanBanner(tone: .warning, icon: .alertTriangle, title: words.title, message: words.message)
            HStack(spacing: 10) {
                Button("Can't make it") { onConfirm(.notComing(host: PlanCardLines.hostName(card), online: card.isOnline)) }
                    .planButton(.secondary, size: .small)
                Button("Still coming") { Task { _ = await viewModel.stillComing(true) } }
                    .planButton(.primary, size: .small)
                    .accessibilityIdentifier("planStillComing")
            }
        }
    }

    /// The "Still coming?" push's words for what the host changed (board H11; H11's preview and Android say the same).
    private var stillComingWords: (title: String, message: String) {
        let noun = PlanCardLines.noun(card)
        // An online plan's new place is a new link (the server's "Still coming?" words).
        switch viewModel.plan?.myRequest?.reconfirmReason {
        case .place where card.isOnline: return ("\(hostFirst) changed the link", "It has a new link now. Still coming?")
        case .both where card.isOnline: return ("\(hostFirst) changed the \(noun)", "Now \(movedTo), with a new link. Still coming?")
        case .place: return ("\(hostFirst) changed the place", "It's at a new place now. Still coming?")
        case .both: return ("\(hostFirst) changed the \(noun)", "Now \(movedTo), at a new place. Still coming?")
        case .time, nil: return ("\(hostFirst) moved the \(noun)", "Now \(movedTo). Still coming?")
        }
    }

    /// "Sunday at 2:00 PM", "tomorrow at 7:30 PM" (board H11, as the push and Android say it).
    private var movedTo: String {
        let calendar = PlanFormat.calendar(for: card.timezone)
        guard let start = card.startsAtDate else { return PlanScreenLines.when(card) }
        return "\(PlanFormat.dayPhrase(start, calendar: calendar)) at \(PlanFormat.time(start, calendar: calendar))"
    }

    /// "You're in" slides up 8 pt and fades in (300–450 ms of the reveal).
    private func playBanner() {
        justNow = true
        guard !reduceMotion else { return }
        bannerShift = 8
        bannerOpacity = 0
        withAnimation(.easeOut(duration: 0.15).delay(0.3)) {
            bannerShift = 0
            bannerOpacity = 1
        }
    }

    private func openDirections() {
        guard let place = viewModel.plan?.place, let point = place.coordinate else { return }
        let item = MKMapItem(placemark: MKPlacemark(coordinate: point))
        item.name = place.name ?? card.title
        item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault])
    }
}

// MARK: - H9

struct PlanHostingSection: View {
    let viewModel: PlanScreenViewModel
    let card: PlanCardDTO
    let onOpenRequests: () -> Void
    let onInvite: () -> Void
    let onOpenChat: () -> Void
    let onChange: () -> Void
    let onCancel: () -> Void
    let onConfirm: (PlanConfirmation) -> Void
    /// A guest's profile, from their row.
    let onOpenProfile: (String) -> Void
    /// Plans for the holidays (board 4): the counts and the people line open "Who's coming"; the bring card its list.
    var onOpenGuests: () -> Void = {}
    var onOpenBring: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            // "Cancelled" once it is (board P2's status chip, as on Android).
            let chip = card.state == .cancelled ? "Cancelled" : "You're hosting"
            HStack(spacing: Spacing.s2) {
                StatusChip(chip, variant: .neutral, icon: .flag).accessibilityLabel(chip)
                if card.isPrivate { PlanPrivateChip() }
                if card.isOnline { PlanOnlineChip() }
            }
            Text(card.title)
                .planFont(.h2)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text("\(PlanScreenLines.when(card)) · \(placeName)")
                .planFont(.small)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
            if let line = PlanRepeatCopy.line(card) { PlanRepeatLine(text: line, spoken: PlanRepeatCopy.spoken(card)) }
        }
        if card.state == .cancelled || card.state == .ended {
            PlanClosedSection(
                card: card,
                cancelNote: viewModel.plan?.cancelNote,
                showsTitle: false,
                onOpenChat: viewModel.plan?.chatRoomId == nil ? nil : onOpenChat
            )
        } else {
            if card.isOnline, let place = viewModel.plan?.place { PlanOnlineLinkCard(card: card, place: place) }
            // Board Regulars (Plans step 2): skip this date, change it, or stop repeating.
            if PlanSeriesHostCard.shows(card) {
                let skip = PlanRepeatCopy.skipQuestion(card)
                PlanSeriesHostCard(
                    card: card,
                    isWorking: viewModel.isWorking,
                    onSkip: { onConfirm(.skipDate(title: skip.title, message: skip.message, label: PlanRepeatCopy.skipTitle(card))) },
                    onStop: { onConfirm(.stopRepeating) },
                    onChange: onChange
                )
            }
            requests
            if let row = viewModel.plan?.tableRow { PlanTableRow(row: row) { viewModel.askingTable = $0 } }
            invite
            if card.payHere != nil { PlanChecksEntryCard(card: card) }
            if let answers = card.answerCounts {
                PlanHostAnswers(card: card, answers: answers, people: viewModel.plan?.people ?? [], onOpenGuests: onOpenGuests)
            } else {
                going
            }
            PlanHostExtraCards(viewModel: viewModel, card: card, onOpenBring: onOpenBring) // the bring list, the extras
            // Side by side; one under another when the words don't fit beside each other (the largest text).
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) { hostButtons }
                VStack(spacing: 10) { hostButtons }
            }
            VStack(spacing: 0) {
                Button(changeTitle(card), action: onChange)
                    .planButton(.text, size: .small)
                    .accessibilityIdentifier("planChange")
                Button("Cancel plan", action: onCancel)
                    .planButton(.textDanger, size: .small)
                    .accessibilityIdentifier("planCancel")
            }
        }
    }

    /// Names what the page behind it changes: a plan at the host's home stays there.
    private func changeTitle(_ card: PlanCardDTO) -> String {
        if card.isOnline { return "Change the time or link" }
        return card.placeKind == .home ? "Change the time" : "Change the time or place"
    }

    /// "Share link" (board 4), "Message guests" and, on a public plan, "Share".
    @ViewBuilder private var hostButtons: some View {
        // Board 4: "Share link" first, opening one link for everyone.
        if card.takesOpenLink {
            Button(action: onInvite) { PlanButtonLabel(title: "Share link", icon: .share, kind: .secondary) }
                .planButton(.secondary, size: .small)
                .accessibilityIdentifier("planShareLink")
        }
        // A business's team isn't in its plan's chat yet (contract B7): no chat, no button.
        if !(card.isBusiness && viewModel.plan?.chatRoomId == nil) {
            Button(action: onOpenChat) { PlanButtonLabel(title: "Message guests", icon: .messageCircle, kind: .secondary) }
                .planButton(.secondary, size: .small)
                .disabled(viewModel.plan?.chatRoomId == nil)
                .accessibilityIdentifier("planMessageGuests")
        }
        // A private plan is shared by invitation only: "Invite friends" above (Plans step 1).
        if !card.isPrivate, let url = card.shareUrl.flatMap(URL.init(string:)) {
            ThingShareMenu(ref: ChatItemRef(kind: "plan", id: card.id), url: url, message: card.title) {
                PlanButtonLabel(title: "Share", icon: .share, kind: .secondary)
            }
            .planButton(.secondary, size: .small)
        }
    }

    private var placeName: String {
        if card.placeKind == .home { return "Your place" }
        if card.isOnline { return PlanOnlineCopy.word }
        return viewModel.plan?.place?.name ?? card.area.label
    }

    @ViewBuilder private var requests: some View {
        let count = card.requestsCount ?? viewModel.hostRequests?.pending.count ?? 0
        if count > 0 {
            Button(action: onOpenRequests) {
                HStack(spacing: Spacing.s3) {
                    RoundedRectangle(cornerRadius: 13, style: .continuous)
                        .fill(Theme.Color.primary100)
                        .frame(width: 44, height: 44)
                        .overlay(Icon(.bell, size: 22, color: Theme.Color.primary700))
                    VStack(alignment: .leading, spacing: 0) {
                        Text("\(count) request\(count == 1 ? "" : "s")").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                        // Whole in the narrower column a plan has beside a page of its own; the invitations' line too.
                        Text(requestNames(count))
                            .planFont(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(WideLayout.isBigScreen ? nil : 2)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
                .padding(14)
                .background(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).fill(Theme.Color.appSurface))
                .overlay(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerCardHover(cornerRadius: Radii.xl2)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("planRequestsCard")
        }
    }

    /// "Invite friends": people they know, by email or by text (PlanInviteSheet), with how it stands.
    @ViewBuilder private var invite: some View {
        if let invites = card.invites, invites.canInvite {
            Button(action: onInvite) {
                HStack(spacing: Spacing.s3) {
                    RoundedRectangle(cornerRadius: 13, style: .continuous)
                        .fill(Theme.Color.primary100)
                        .frame(width: 44, height: 44)
                        .overlay(Icon(.userPlus, size: 22, color: Theme.Color.primary700))
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Invite friends").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                        Text(PlanInviteHostLines.summary(invites, atHome: card.placeKind == .home))
                            .planFont(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(WideLayout.isBigScreen ? nil : 2)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                }
                .padding(14)
                .background(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).fill(Theme.Color.appSurface))
                .overlay(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
                .contentShape(Rectangle())
                .pointerCardHover(cornerRadius: Radii.xl2)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isButton)
            .accessibilityIdentifier("planInviteCard")
        }
    }

    /// "Priya K. and Jordan T. asked to join".
    private func requestNames(_ count: Int) -> String {
        let names = (viewModel.hostRequests?.pending ?? []).map(\.user.displayName)
        guard !names.isEmpty else { return count == 1 ? "Someone asked to join" : "\(count) people asked to join" }
        if names.count == 1 { return "\(names[0]) asked to join" }
        if names.count == 2 { return "\(names[0]) and \(names[1]) asked to join" }
        return "\(names[0]), \(names[1]) and \(names.count - 2) more asked to join"
    }

    private var going: some View {
        let guests = (viewModel.plan?.people ?? []).filter { !$0.isHost }
        let filled = card.goingCount
        return VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text.planOverline("Going · \(filled) of \(card.spots)")
                Spacer()
                Text(card.isFull ? "Full" : "\(card.spotsLeft) spot\(card.spotsLeft == 1 ? "" : "s") left")
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            .padding(.bottom, Spacing.s1)
            PlanSlotMeter(spots: card.spots, filled: filled).padding(.bottom, 6)
            if guests.isEmpty, filled > 0 {
                Text(viewModel.isLoadingDetails ? "Loading guest details…" : "Pull down to load guest details.")
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.vertical, Spacing.s2)
            } else if guests.isEmpty {
                Text((card.requestsCount ?? 0) > 0 ? "Nobody's in yet." : PlanPrivateCopy.nobodyYet(isPrivate: card.isPrivate))
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .padding(.vertical, Spacing.s2)
            }
            ForEach(Array(guests.enumerated()), id: \.element.id) { index, person in
                guestRow(person, divider: index > 0)
            }
        }
    }

    private func guestRow(_ person: PlanPersonDTO, divider: Bool) -> some View {
        VStack(spacing: 0) {
            if divider { Divider().overlay(Theme.Color.appBorder) }
            HStack(spacing: Spacing.s3) {
                // The guest's photo and name open their profile; the options stay on the menu beside them. A business's
                // team sees a guest's first name only, so nothing opens there.
                Button { if !card.isBusiness { onOpenProfile(person.userId) } } label: {
                    HStack(spacing: Spacing.s3) {
                        PlanAvatar(name: person.displayName, url: person.avatarUrl, userId: card.isBusiness ? nil : person.userId)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(person.partySize > 1 ? "\(person.displayName) + \(person.partySize - 1)" : person.displayName)
                                .planFont(.rowTitle)
                                .foregroundStyle(Theme.Color.appText)
                                .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                            Text(PlanPersonMoney.facts(person, guestFacts(person)))
                                .planFont(.footnote)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .lineLimit(WideLayout.isBigScreen ? nil : 1)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .contentShape(Rectangle())
                    .placeCardHover(opens: !card.isBusiness, isCard: false)
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens their profile")
                .accessibilityIdentifier("planGuest_\(person.userId)")
                PlanMarkUsedControl(card: card, person: person, onConfirm: onConfirm)
                Menu {
                    if let requestId = viewModel.requestId(for: person) {
                        Button("Remove from plan", role: .destructive) {
                            onConfirm(.removeGuest(
                                name: person.displayName,
                                requestId: requestId,
                                atHome: card.placeKind == .home,
                                online: card.isOnline
                            ))
                        }
                    }
                } label: {
                    Icon(.moreHorizontal, size: 20, color: Theme.Color.appTextSecondary)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .accessibilityLabel("Options for \(PlanCardLines.firstName(person.displayName))")
            }
            .padding(.vertical, 11)
            if person.note?.isEmpty == false { PlanGuestWords(note: person.note).padding(.bottom, 11).padding(.leading, 40 + Spacing.s3) }
        }
    }

    /// "Verified · about 1 mi · you hosted Alex before", "About 1 mi · new to Pantopus".
    private func guestFacts(_ person: PlanPersonDTO) -> String {
        var parts: [String] = []
        if person.onMyWay { parts.append("On the way") }
        if person.verifiedAddress { parts.append("Verified") }
        if let distance = PlanFormat.distance(person.distanceBand) { parts.append(distance) }
        if let count = person.kidsCount {
            // A playdate's guest (as on Android): "2 kids, ages 2–5".
            let kids = "\(count) \(count == 1 ? "kid" : "kids")"
            parts.append([kids, PlanRowModel.ages(person.kidsAgeBands)].compactMap { $0 }.joined(separator: ", "))
        }
        if person.hostedBefore {
            parts.append("you hosted \(PlanCardLines.firstName(person.displayName)) before")
        } else if person.newToPantopus {
            parts.append("new to Pantopus")
        }
        if person.reconfirmNeeded {
            // Someone who answered without an account isn't told: their page asks them.
            parts.append(person.isGuest ? "hasn\u{2019}t answered since the change" : "asked \u{201C}Still coming?\u{201D}")
        }
        guard let first = parts.first else { return "Going" }
        parts[0] = first.prefix(1).uppercased() + first.dropFirst()
        return parts.joined(separator: " · ")
    }
}
