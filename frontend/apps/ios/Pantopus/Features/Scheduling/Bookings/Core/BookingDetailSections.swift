//
//  BookingDetailSections.swift
//  Pantopus
//
//  E2 Booking Detail (Stream I8) — the section cards, status banners, status
//  timeline, location presentation, and card chrome, split out of
//  `BookingDetailView.swift` as an extension. View-model access is read-only.
//

import SwiftUI

/// One node in the booking status timeline.
struct BookingTimelineStep: Identifiable, Hashable {
    var id: String {
        label
    }

    let label: String
    let time: String?
    let done: Bool
}

extension BookingDetailView {
    // MARK: - Status banners

    @ViewBuilder
    func statusBanner(_ booking: BookingDTO) -> some View {
        switch viewModel.status {
        case .cancelled, .declined:
            VStack(spacing: Spacing.s2) {
                // Design frame 4: "Cancelled on Jun 11 · '<reason>'"
                // (circle-slash, neutral sunken chip).
                banner(viewModel.cancelledBannerText, icon: .circleSlash, tone: .neutral)
                if let words = viewModel.refundWords {
                    refundWordsCard(words)
                } else if booking.refundIssued == true {
                    refundLine
                }
            }
        case .noShow:
            // Design frame 5: "Marked no-show · <name> didn't attend" (user-x).
            banner(noShowBannerText, icon: .userX, tone: .error)
        default:
            EmptyView()
        }
    }

    /// "Marked no-show · <first name> didn't attend" — design no-show banner.
    var noShowBannerText: String {
        let first = (viewModel.booking?.inviteeName ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .split(separator: " ")
            .first
            .map(String.init)
        if let first, !first.isEmpty {
            return "Marked no-show · \(first) didn't attend"
        }
        return "Marked no-show · the invitee didn't attend"
    }

    /// What came of the money, as the server tells the business; Try again while it is still on its way back.
    func refundWordsCard(_ words: String) -> some View {
        detailCard(overline: "Refund", icon: .receipt) {
            VStack(alignment: .leading, spacing: Spacing.s3) {
                Text(RefundSupport.linking(words, url: viewModel.refundSupportUrl))
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("scheduling.bookingDetail.refundWords")
                if viewModel.canRetryRefund {
                    GhostButton(title: "Try again", isEnabled: !viewModel.retryingRefund) { await viewModel.retryRefund() }
                        .accessibilityIdentifier("scheduling.bookingDetail.retryRefund")
                }
            }
        }
        .opensSupportMail()
    }

    var refundLine: some View {
        detailCard(overline: "Refund", icon: .receipt) {
            HStack {
                Text("Refunded to card")
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer()
                Text("Issued")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Color.success)
            }
        }
    }

    // MARK: - Section cards

    /// Design uses "Requester" while a booking is live (confirmed/pending) and
    /// "Attendee" once it's in a terminal/past state (frames 3/4/5).
    var requesterOverline: String {
        switch viewModel.status {
        case .completed, .past, .noShow, .cancelled, .declined: "Attendee"
        default: "Requester"
        }
    }

    func requesterCard(_ booking: BookingDTO) -> some View {
        detailCard(overline: requesterOverline, icon: .user) {
            HStack(spacing: Spacing.s3) {
                BookingAvatar(ownerType: booking.ownerType, name: booking.inviteeName, size: 40)
                VStack(alignment: .leading, spacing: 2) {
                    Text(booking.inviteeName ?? "Guest")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    if let email = booking.inviteeEmail {
                        Text(email)
                            .font(.system(size: 11.5))
                            .foregroundStyle(Theme.Color.appTextMuted)
                            .lineLimit(1)
                    }
                    if let phone = booking.inviteePhone { phoneLink(phone) }
                }
                Spacer(minLength: Spacing.s0)
                if cardOffersMessage { messageButton }
            }
        }
    }

    /// On a big screen the bar's own Message is in view with this card, so the card doesn't offer it a second time.
    private var cardOffersMessage: Bool {
        guard viewModel.canMessage else { return false }
        guard WideLayout.isBigScreen else { return true }
        return switch viewModel.status {
        case .confirmed, .active, .noShow: false
        default: true
        }
    }

    /// The number they booked with: a tap calls it. One that can't be dialled as it is written is only shown.
    @ViewBuilder
    private func phoneLink(_ phone: String) -> some View {
        if let number = BookingPhone.dialled(phone), let url = URL(string: "tel:\(number)") {
            Link(destination: url) {
                Text(phone)
                    .scaledFont(13, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                    .lineLimit(1)
                    .hitArea(vertical: 6)
                    .pointerHighlightsWords()
            }
            .accessibilityLabel("Call \(phone)")
            .accessibilityIdentifier("scheduling.bookingDetail.phone")
        } else {
            Text(phone)
                .font(.system(size: 11.5))
                .foregroundStyle(Theme.Color.appTextMuted)
                .lineLimit(1)
        }
    }

    /// Design `AttendeeRow`: trailing 36×36 outlined `message-circle` icon button in the brand blue.
    private var messageButton: some View {
        Button(action: openChat) {
            Icon(.messageCircle, size: 17, color: Theme.Color.primaryInk)
                .frame(width: 36, height: 36)
                .background(Theme.Color.appSurface)
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .hitArea(horizontal: 4, vertical: 4)
                .pointerLift(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Message")
        .accessibilityIdentifier("scheduling.bookingDetail.message")
    }

    @ViewBuilder
    var locationCard: some View {
        if let place = viewModel.detail?.whereText {
            detailCard(overline: "Location", icon: .mapPin) {
                infoRow(icon: .mapPin, value: place, sub: nil)
            }
        } else if let label = locationLabel, viewModel.makesOwnPlace {
            detailCard(overline: "Location", icon: locationIcon) {
                infoRow(icon: locationIcon, value: label.title, sub: label.detail)
            }
        }
    }

    @ViewBuilder
    func assignedMemberCard(_ booking: BookingDTO) -> some View {
        if viewModel.canReassign, booking.hostUserId != nil, let name = viewModel.assignedName {
            detailCard(overline: "Assigned member", icon: .userRound) {
                HStack(spacing: Spacing.s3) {
                    ZStack {
                        Circle().fill(viewModel.owner.theme.accentBg).frame(width: 30, height: 30)
                        Icon(.userRound, size: 15, color: viewModel.accent)
                    }
                    Text(name)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    Spacer()
                    if viewModel.may(\.reassign) {
                        Button { viewModel.presentReassign() } label: {
                            Text("Reassign")
                                .font(.system(size: 12, weight: .bold))
                                .foregroundStyle(viewModel.accent)
                                .pointerHighlightsWords()
                                .hitAreaOnBigScreens(horizontal: Spacing.s2, vertical: 15)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("scheduling.bookingDetail.reassign")
                    }
                }
            }
        }
    }

    /// What of the business's this visit holds. The customer's booking never says.
    @ViewBuilder
    var reservedCard: some View {
        if let reserved = viewModel.detail?.reservedText, !reserved.isEmpty, viewModel.businessId != nil {
            detailCard(overline: "Reserved", icon: .doorOpen) {
                infoRow(icon: .doorOpen, value: reserved, sub: "Held for this visit")
            }
            .accessibilityIdentifier("scheduling.bookingDetail.reserved")
        }
    }

    @ViewBuilder
    func intakeCard(_ booking: BookingDTO) -> some View {
        if booking.intakeAnswers?.dictValue?.isEmpty == false {
            detailCardPlain {
                IntakeAnswersDisclosure(answers: booking.intakeAnswers, startsOpen: WideLayout.isBigScreen)
            }
        }
    }

    var timelineCard: some View {
        detailCard(overline: "Status", icon: .activity) {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                ForEach(Array(viewModel.timelineSteps.enumerated()), id: \.element.id) { index, step in
                    HStack(alignment: .top, spacing: Spacing.s3) {
                        VStack(spacing: 0) {
                            ZStack {
                                Circle()
                                    .fill(step.done ? Theme.Color.successSolid : Theme.Color.appSurface)
                                    .frame(width: 18, height: 18)
                                if step.done {
                                    Icon(.check, size: 11, strokeWidth: 3, color: Theme.Color.appTextInverse)
                                } else {
                                    Circle().strokeBorder(Theme.Color.appBorderStrong, lineWidth: 2).frame(width: 18, height: 18)
                                }
                            }
                            if index < viewModel.timelineSteps.count - 1 {
                                Rectangle()
                                    .fill(step.done ? Theme.Color.successLight : Theme.Color.appBorder)
                                    .frame(width: 2, height: 22)
                            }
                        }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(step.label)
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(step.done ? Theme.Color.appText : Theme.Color.appTextMuted)
                            if let time = step.time {
                                Text(time)
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(Theme.Color.appTextMuted)
                            }
                        }
                        .padding(.bottom, index < viewModel.timelineSteps.count - 1 ? Spacing.s2 : 0)
                        Spacer(minLength: Spacing.s0)
                    }
                }
            }
        }
    }

    // MARK: - Card helpers

    func detailCard(overline: String, icon: PantopusIcon, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            BookingOverline(icon: icon, text: overline, accent: viewModel.accent)
            content()
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(cardBackground)
    }

    func detailCardPlain(@ViewBuilder content: () -> some View) -> some View {
        content()
            .padding(Spacing.s3)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(cardBackground)
    }

    var cardBackground: some View {
        RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
            .fill(Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
    }

    func infoRow(icon: PantopusIcon, value: String, sub: String?) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(icon, size: 16, color: viewModel.accent)
                .frame(width: 34, height: 34)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                Text(value)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                if let sub {
                    Text(sub)
                        .font(.system(size: 11))
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            Spacer(minLength: Spacing.s0)
        }
    }

    // MARK: - Banner / states

    enum BannerTone { case error, neutral, success, info }

    func banner(_ message: String, icon: PantopusIcon = .alertCircle, tone: BannerTone) -> some View {
        let fg: Color
        let bg: Color
        switch tone {
        case .error: fg = Theme.Color.error
            bg = Theme.Color.errorBg
        case .neutral: fg = Theme.Color.appTextSecondary
            bg = Theme.Color.appSurfaceSunken
        case .success: fg = Theme.Color.success
            bg = Theme.Color.successBg
        case .info: fg = Theme.Color.primary600
            bg = Theme.Color.primary50
        }
        return HStack(spacing: Spacing.s2) {
            Icon(icon, size: 16, color: fg)
            Text(message)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(fg)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(bg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
    }

    // MARK: - Location presentation

    var locationLabel: (title: String, detail: String?)? {
        switch (viewModel.locationMode ?? "").lowercased() {
        case "video", "google_meet", "zoom", "meet", "teams":
            ("Pantopus Video", "Video call · link sent on confirm")
        case "in_person", "in-person", "inperson":
            ("In person", "Location shared with the invitee")
        case "phone", "phone_call":
            ("Phone call", "We'll connect you at the scheduled time")
        case "":
            nil
        default:
            ("Custom", nil)
        }
    }

    var locationIcon: PantopusIcon {
        switch (viewModel.locationMode ?? "").lowercased() {
        case "video", "google_meet", "zoom", "meet", "teams": .video
        case "in_person", "in-person", "inperson": .mapPin
        case "phone", "phone_call": .phone
        default: .calendar
        }
    }
}

/// The number a booking's phone dials.
enum BookingPhone {
    /// Its digits, with a "+" only in front. What follows "ext" or "x" is an extension, which isn't dialled. Nil for
    /// one that can't be dialled as it is written: letters in it, a "+" inside it, no digits.
    static func dialled(_ phone: String) -> String? {
        var head = phone.lowercased()
        if let letter = head.firstIndex(where: \.isLetter) {
            let rest = head[letter...]
            let word = rest.prefix(while: \.isLetter)
            guard ["x", "ext", "extension"].contains(String(word)),
                  !rest.dropFirst(word.count).contains(where: \.isLetter) else { return nil }
            head = String(head[..<letter])
        }
        if let mark = head.firstIndex(where: { "#,;".contains($0) }) { head = String(head[..<mark]) }
        let kept = head.filter { $0.isASCII && ($0.isNumber || $0 == "+") }
        let digits = kept.filter { $0 != "+" }
        guard !digits.isEmpty, kept == digits || kept == "+" + digits else { return nil }
        return kept
    }
}
