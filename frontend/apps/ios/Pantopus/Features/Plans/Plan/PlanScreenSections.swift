//
//  PlanScreenSections.swift
//  Pantopus
//
//  The panel under a plan's map, by the viewer's standing: J1/J2 before
//  you're in, J5 requested, J6 on the waitlist, J7 you're in, H9 hosting,
//  and a cancelled or ended plan.
//

import SwiftUI

struct PlanScreenSections: View {
    let viewModel: PlanScreenViewModel
    let onOpenHost: (String) -> Void
    let onOpenRequests: () -> Void
    let onInvite: () -> Void
    let onOpenChat: () -> Void
    let onChange: () -> Void
    let onCancel: () -> Void
    let onConfirm: (PlanConfirmation) -> Void
    /// Plans for the holidays: "Change" on board 20's banners opens board 18's sheet; the host's counts open board 17.
    var onAnswer: () -> Void = {}
    var onOpenGuests: () -> Void = {}
    /// Plans for the holidays H2: the host's bring list (board 19).
    var onOpenBring: () -> Void = {}

    var body: some View {
        if let card = viewModel.card {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                switch viewModel.mode {
                case .browsing:
                    if card.extrasPart.dates != nil, card.viewer?.isHost != true {
                        PlanPickingBanner(card: card) // find a date (board 24): ticking is the answer for now
                    } else if let invite = viewModel.openInvite, invite.status == .maybe, card.answersWithNumbers {
                        PlanAnswerBanner(kind: .maybe, line: "\(PlanCardLines.hostName(card)) sees your answer", onChange: onAnswer)
                    } else if viewModel.openInvite != nil, card.isPrivate {
                        // Board Invited: only the people the host invites can see a private plan.
                        PlanInvitedBanner(card: card)
                    } else if let invite = viewModel.openInvite {
                        let words = PlanInviteCopy.banner(card: card, invite: invite)
                        PlanBanner(tone: .success, icon: .partyPopper, title: words.title, message: words.message)
                            .accessibilityIdentifier("planInviteBanner")
                    }
                    if let offer = viewModel.spot?.offer, offer.open { PlanSpotOfferCard(offer: offer) }
                    PlanBrowsingSection(card: card, onOpenHost: onOpenHost)
                    if let dates = card.extrasPart.dates, card.viewer?.isHost != true {
                        PlanDatesGuestCard(card: card, dates: dates, draft: PlanDatesDraft.of(card.id))
                    }
                case .requested:
                    PlanRequestedSection(card: card, myRequest: viewModel.plan?.myRequest)
                case .waitlisted:
                    PlanWaitlistSection(card: card, onOpenHost: onOpenHost)
                case .going:
                    PlanGoingSection(
                        viewModel: viewModel,
                        card: card,
                        onOpenChat: onOpenChat,
                        onConfirm: onConfirm,
                        onOpenProfile: onOpenHost,
                        onAnswer: onAnswer
                    )
                case .hosting:
                    PlanHostingSection(
                        viewModel: viewModel,
                        card: card,
                        onOpenRequests: onOpenRequests,
                        onInvite: onInvite,
                        onOpenChat: onOpenChat,
                        onChange: onChange,
                        onCancel: onCancel,
                        onConfirm: onConfirm,
                        onOpenProfile: onOpenHost,
                        onOpenGuests: onOpenGuests,
                        onOpenBring: onOpenBring
                    )
                case .closed:
                    PlanClosedSection(
                        card: card,
                        cancelNote: viewModel.plan?.cancelNote,
                        onOpenChat: viewModel.plan?.chatRoomId == nil ? nil : onOpenChat
                    )
                case .notThisTime:
                    EmptyView()
                }
            }
        }
    }
}

// MARK: - Shared rows

/// A small glyph and a line ("Sunday, Oct 18 · 1:25–4:45 PM").
struct PlanFactRow: View {
    let icon: PantopusIcon
    let text: String
    var strong = true

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(icon, size: 16, color: Theme.Color.appTextSecondary)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
            Text(text)
                .planFont(.small)
                .monospacedDigit()
                .foregroundStyle(strong ? Theme.Color.appTextStrong : Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The type tag, the title and the when and where lines.
struct PlanTitleBlock: View {
    let card: PlanCardDTO
    var showsTag = true

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if showsTag { PlanCardTag(card: card) }
            Text(card.title)
                .planFont(.h2)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: Spacing.s1) {
                PlanFactRow(icon: .calendar, text: PlanScreenLines.when(card))
                if let line = PlanRepeatCopy.line(card) { PlanRepeatLine(text: line, spoken: PlanRepeatCopy.spoken(card)) }
                PlanFactRow(icon: .mapPin, text: PlanScreenLines.whereLine(card))
                if card.kind == .playdate, let ages = PlanRowModel.ages(card.details?.kidsAgeBands) {
                    PlanFactRow(icon: .planPlaydate, text: "Kids \(ages)")
                }
            }
        }
    }
}

/// A bordered card.
struct PlanCardBox<Content: View>: View {
    var padding: CGFloat = 14
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).fill(Theme.Color.appSurface))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
    }
}

/// Lines the plan screens share.
enum PlanScreenLines {
    /// "Sunday, Oct 18 · 1:25–4:45 PM", "Saturday morning", "Happening now · until 10:30".
    static func when(_ card: PlanCardDTO) -> String {
        if let picking = card.pickingText { return picking } // find a date, until the host picks
        let calendar = PlanFormat.calendar(for: card.timezone)
        if card.state == .live {
            return PlanFormat.rowWhen(state: .live, start: card.startsAtDate, end: card.endsAtDate, calendar: calendar) ?? "Happening now"
        }
        guard let start = card.startsAtDate else {
            return PlanFormat.dayPartPhrase(card.dayPart, day: card.startsOnDate, calendar: calendar)
        }
        return PlanFormat.when(start: start, end: card.endsAtDate, long: true, calendar: calendar)
    }

    /// "Sun 1:25 PM", "Tomorrow 6:00 PM", "Happening now · until 10:30"; a
    /// playdate before you're in: "Saturday morning".
    static func shortWhen(_ card: PlanCardDTO) -> String {
        if let picking = card.pickingText { return picking }
        let calendar = PlanFormat.calendar(for: card.timezone)
        return PlanFormat.rowWhen(state: card.state, start: card.startsAtDate, end: card.endsAtDate, calendar: calendar)
            ?? PlanFormat.dayPartPhrase(card.dayPart, day: card.startsOnDate, calendar: calendar)
    }

    /// "Near Prune Hill · about 1 mi · at Sam's place" / "· a public place".
    static func whereLine(_ card: PlanCardDTO) -> String {
        if card.isBusiness { return PlanCardLines.businessWhere(card) }
        if card.isOnline { return PlanOnlineCopy.whereLine(card) } // "Online · hosted from Camas" (board Online)
        if let place = card.invitedPlace { return PlanPrivateCopy.whereLine(card, place: place) }
        var parts = [card.area.label]
        if let distance = PlanFormat.distance(card.distanceBand) { parts.append(distance) }
        switch card.placeKind {
        case .home: parts.append("at \(PlanCardLines.hostName(card))'s place")
        case .publicPlace: parts.append("a public place")
        case .online, nil: break
        }
        return parts.joined(separator: " · ")
    }

    /// "Casual · extra paddles", "Easy pace · dogs welcome", "Spanish · Quiet study".
    static func details(_ card: PlanCardDTO) -> String? {
        guard let details = card.details else { return nil }
        var parts: [String] = []
        switch card.kind {
        case .pickupGame:
            if let level = details.level { parts.append(PlanComposerOptions.levelLabel(level)) }
            if details.extraGear == true { parts.append("extra \(PlanComposerOptions.gearNoun(details.sport))") }
        case .walkCoffee:
            if let pace = details.pace { parts.append("\(pace.capitalized) pace") }
            if details.dogsWelcome == true { parts.append("dogs welcome") }
        case .studyGroup:
            parts.append(contentsOf: PlanCardLines.study(details))
        case .foodDrinks, .gameNight, .outdoors, .somethingElse: parts.append(contentsOf: PlanKindsMore.details(card.kind, details))
        case .watchParty, .playdate:
            break
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

// MARK: - J1 / J2

struct PlanBrowsingSection: View {
    let card: PlanCardDTO
    let onOpenHost: (String) -> Void

    var body: some View {
        PlanTitleBlock(card: card)
        PlanHostCard(card: card, onOpenHost: onOpenHost)
        // Plans for the holidays B1 (D1): the deal under the business's name.
        if let deal = card.deal { PlanDealCard(card: card, deal: deal) }
        PlanSpotsBlock(card: card, trailing: card.kind == .playdate ? nil : "Names show once you're in")
        if card.kind == .playdate {
            PlanNote(
                icon: .shieldCheck,
                text: "Parents stay with their kids. Only ages are shared, never names, photos or schools. "
                    + "The host approves each family."
            )
        } else {
            if let about = card.about, !about.isEmpty {
                Text(about).planFont(.body).foregroundStyle(Theme.Color.appText).fixedSize(horizontal: false, vertical: true)
            }
            if let details = PlanScreenLines.details(card) {
                Text(details).planFont(.small).foregroundStyle(Theme.Color.appTextSecondary)
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                PlanFactRow(icon: .users, text: PlanCardLines.approval(card))
                if !card.isBusiness {
                    PlanFactRow(icon: .shieldCheck, text: card.kidsWelcome ? "Free, and kids are welcome" : "Free, and for adults")
                }
            }
        }
        if card.isRepeating, card.myInvite?.isOpen == true { PlanFactRow(icon: .check, text: PlanRepeatCopy.invitedLine) }
    }
}

/// The sky note with a glyph (J2's promise, H3's rules).
struct PlanNote: View {
    let icon: PantopusIcon
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Icon(icon, size: 18, color: Theme.Color.primary700).padding(.top, 1)
            Text(text)
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.Color.infoBg))
        .accessibilityElement(children: .combine)
    }
}

// MARK: - J5

struct PlanRequestedSection: View {
    let card: PlanCardDTO
    let myRequest: PlanMyRequestDTO?

    var body: some View {
        PlanBanner(
            tone: .neutral,
            icon: .clock,
            title: "Requested",
            message: PlanCardLines.answersWithin(card).map { "\($0) We'll tell you." }
                ?? "We'll tell you when \(PlanCardLines.hostName(card)) answers."
        )
        VStack(alignment: .leading, spacing: Spacing.s2) {
            PlanCardTag(card: card)
            Text(card.title).planFont(.h2).foregroundStyle(Theme.Color.appText).fixedSize(horizontal: false, vertical: true)
            Text(PlanCardLines.whenWhere(card, long: true))
                .planFont(.small)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
            if let line = PlanRepeatCopy.line(card) { PlanRepeatLine(text: line, spoken: PlanRepeatCopy.spoken(card)) }
        }
        if let partySize = myRequest?.partySize {
            PlanCardBox {
                VStack(alignment: .leading, spacing: 6) {
                    Text.planOverline("Your request").padding(.bottom, 2)
                    if card.kind == .playdate {
                        let kids = myRequest?.kidsCount ?? 1
                        let ages = PlanRowModel.ages(myRequest?.kidsAgeBands).map { " · \($0)" } ?? ""
                        keyValue("Coming", "You + \(kids) kid\(kids == 1 ? "" : "s")\(ages)")
                    } else {
                        keyValue("Coming", partySize <= 1 ? "Just you" : "You + \(partySize - 1)")
                    }
                    // The last ask, with the day when it isn't today.
                    if let sentAt = PlanTime.parse(myRequest?.createdAt) {
                        keyValue("Sent", PlanFormat.past(sentAt))
                    }
                    if let note = myRequest?.note, !note.isEmpty {
                        Text("\u{201C}\(note)\u{201D}")
                            .planFont(.small)
                            .italic()
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        PlanSpotsBlock(card: card)
    }

    private func keyValue(_ key: String, _ value: String) -> some View {
        HStack {
            Text(key).foregroundStyle(Theme.Color.appTextSecondary)
            Spacer()
            Text(value).fontWeight(.semibold).foregroundStyle(Theme.Color.appText)
        }
        .planFont(.small)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - J6

struct PlanWaitlistSection: View {
    let card: PlanCardDTO
    /// The host's profile, from their card.
    let onOpenHost: (String) -> Void

    var body: some View {
        PlanBanner(
            tone: .neutral,
            icon: .list,
            title: "You're \(PlanRowModel.ordinal(card.viewer?.waitlistPosition ?? 1)) on the waitlist",
            // Only an automatic plan lets the next person in by itself; otherwise the host decides.
            message: card.howPeopleGetIn == "automatic"
                ? "If someone can't make it, you're in. We'll tell you right away."
                : "If someone can't make it, \(PlanCardLines.hostName(card)) can let you in. We'll tell you right away."
        )
        VStack(alignment: .leading, spacing: Spacing.s2) {
            PlanCardTag(card: card)
            Text(card.title).planFont(.h2).foregroundStyle(Theme.Color.appText).fixedSize(horizontal: false, vertical: true)
            Text(PlanCardLines.whenWhere(card, long: true))
                .planFont(.small)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appTextStrong)
                .fixedSize(horizontal: false, vertical: true)
            if let line = PlanRepeatCopy.line(card) { PlanRepeatLine(text: line, spoken: PlanRepeatCopy.spoken(card)) }
            if let details = PlanScreenLines.details(card) {
                Text(details).planFont(.small).foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        if card.isFull {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    (Text("Full").fontWeight(.semibold) + Text(" · \(card.goingCount) of \(card.spots) \(noun)")
                        .foregroundColor(Theme.Color.appTextSecondary))
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appText)
                    Spacer()
                    if let waiting = card.waitlistCount, waiting > 0 {
                        Text("\(waiting) waiting").planFont(.small).foregroundStyle(Theme.Color.appTextMuted)
                    }
                }
                PlanSlotMeter(spots: card.spots, filled: card.goingCount)
            }
            .accessibilityElement(children: .combine)
        } else {
            // A spot opened while you wait (the host hasn't let the next person in yet): say so, as Android does.
            PlanSpotsBlock(card: card, trailing: (card.waitlistCount ?? 0) > 0 ? "\(card.waitlistCount ?? 0) waiting" : nil)
        }
        PlanCardBox {
            Button {
                if let id = card.host.userId { onOpenHost(id) }
            } label: {
                HStack(spacing: Spacing.s3) {
                    PlanAvatar(name: card.host.displayName, url: card.host.avatarUrl)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(card.host.displayName).planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                        // The rule that applies (anyone nearby, verified neighbors, people hosted before), never a guess.
                        Text(PlanCardLines.approval(card))
                            .planFont(.small)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
                .placeCardHover(opens: card.host.userId != nil, isCard: false)
            }
            .buttonStyle(.plain)
            .disabled(card.host.userId == nil)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens their profile")
        }
    }

    private var noun: String {
        switch card.kind {
        case .pickupGame: "players"
        case .playdate: "families"
        default: "people"
        }
    }
}

// MARK: - Cancelled or ended

struct PlanClosedSection: View {
    let card: PlanCardDTO
    /// The host's note when they cancelled (H12).
    var cancelNote: String?
    var showsTitle = true
    /// The plan's chat, read-only now, for people who were in.
    var onOpenChat: (() -> Void)?

    var body: some View {
        // Board 29: a plan that is over with photos reads "This was Saturday, Nov 21" / "12 people came".
        let photos = card.state == .ended ? card.extrasPart.photos : nil
        PlanBanner(
            tone: .neutral,
            icon: card.state == .cancelled ? .calendarX : photos != nil ? .calendar : .checkCircle,
            title: photos?.banner ?? title,
            message: photos?.cameText ?? message
        )
        // The host's own note, as everyone was sent it (as on Android).
        if isHost, card.state == .cancelled, let note {
            Text("Your note: \u{201C}\(note)\u{201D}")
                .planFont(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        if showsTitle { PlanTitleBlock(card: card) }
        if let photos { PlanPhotosCard(planId: card.id, photos: photos) }
        // B6 (07-screens C4): a guest who paid, once, for 7 days after the end (the server sends it only then).
        if card.state == .ended, let tipLater = card.tipLater { PlanTipLaterCard(card: card, tipLater: tipLater) }
        if let onOpenChat {
            Button(action: onOpenChat) { PlanButtonLabel(title: "Read the group chat", icon: .messageCircle, kind: .secondary) }
                .planButton(.secondary, size: .small)
                .accessibilityIdentifier("planClosedChat")
        }
    }

    private var isHost: Bool {
        card.viewer?.isHost == true
    }

    private var note: String? {
        let note = cancelNote?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return note.isEmpty ? nil : note
    }

    private var title: String {
        guard card.state == .cancelled else { return "This plan has ended" }
        return isHost ? "You cancelled this plan" : "This plan was cancelled"
    }

    /// "Sam cancelled it: “Sorry, the courts are closed tonight.”"; the host
    /// reads who was told (as on Android).
    private var message: String? {
        guard card.state == .cancelled else { return nil }
        if isHost { return "Everyone who was in or waiting was told. The pin is off the map." }
        let host = PlanCardLines.hostName(card)
        if let note { return "\(host) cancelled it: \u{201C}\(note)\u{201D}" }
        return "\(host) cancelled it."
    }
}
