//  WaitlistJoinSheet.swift
//  Pantopus

import SwiftUI

struct WaitlistJoinSheet: View {
    @State private var viewModel: WaitlistJoinViewModel
    var accent: Color
    let onClose: () -> Void

    init(viewModel: WaitlistJoinViewModel, accent: Color, onClose: @escaping () -> Void) {
        _viewModel = State(wrappedValue: viewModel)
        self.accent = accent
        self.onClose = onClose
    }

    var body: some View {
        VStack(spacing: 0) {
            ExtrasSheetGrabber()
            if viewModel.showsResult {
                result
            } else {
                TimelineView(.everyMinute) { context in
                    form(now: context.date)
                        .disabled(viewModel.isJoining)
                        .safeAreaInset(edge: .bottom) { footer }
                }
            }
        }
        .background(Theme.Color.appSurface)
        .presentationDetentsFittingContentOnIPad([.large], dragIndicator: .hidden)
        .dismissesOnEscape(enabled: !holdsWords && !viewModel.isJoining)
        .keepsTypedWords(holdsWords, isBusy: viewModel.isJoining)
        .onChange(of: viewModel.currentSession, initial: true) { _, current in if !current { onClose() } }
        .accessibilityIdentifier("scheduling.waitlistJoin")
    }

    private var holdsWords: Bool {
        !viewModel.showsResult
            && (!viewModel.name.isEmpty || viewModel.email != viewModel.initialEmail)
    }

    private func form(now: Date) -> some View {
        ScrollView {
            WideColumns {
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    Text("Join the waitlist")
                        .scaledFont(19, weight: .bold)
                        .closesSheetAtCorner(waits: viewModel.isJoining)
                    Text(viewModel.visit).scaledFont(17, weight: .semibold)
                    Text(viewModel.business)
                    LabeledContent("Current full price") { Text(viewModel.price).wholePrice() }
                }
                .schedulingSection(.leading, order: 0)
                times(now: now).schedulingSection(.leading, order: 1)
                contact.schedulingSection(.trailing, order: 2)
            }
            .wideColumnsMargins()
            .padding(.vertical, Spacing.s3)
        }
        .wideColumnsScreen()
    }

    private func times(now: Date) -> some View {
        @Bindable var viewModel = viewModel
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Which times would work?").scaledFont(16, weight: .semibold)
            Text("Times in \(viewModel.window.zone.identifier)")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Group {
                DatePicker("Day", selection: $viewModel.window.day, displayedComponents: .date)
                DatePicker("Earliest start", selection: $viewModel.window.start, displayedComponents: .hourAndMinute)
                DatePicker("Done by", selection: $viewModel.window.finish, displayedComponents: .hourAndMinute)
            }
            .environment(\.calendar, WaitlistWindow.clock)
            .environment(\.timeZone, .gmt)
            switch viewModel.window.check(at: now) {
            case let .invalid(message):
                ExtrasInlineError(message: message)
            case let .valid(bounds):
                Text(bounds.label(zone: viewModel.window.zone))
                    .scaledFont(14, weight: .semibold)
            }
            Text(viewModel.provider == nil
                ? "Anyone offering this service can fill the opening. The whole visit must fit. The request ends at your deadline."
                : "Only this provider can fill your request. The whole visit must fit before your deadline.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
    }

    private var contact: some View {
        @Bindable var viewModel = viewModel
        return VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("If a time opens").scaledFont(16, weight: .semibold)
            Text("Others may be notified too. You decide whether to book. Check the price and terms again then.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
            if viewModel.provider == nil {
                field(label: "Your name (optional)", icon: .user, placeholder: "Your name", text: $viewModel.name)
                if viewModel.name.count > 200 { ExtrasInlineError(message: "Use up to 200 characters.") }
                if viewModel.usesAccount {
                    LabeledContent("Account email", value: viewModel.initialEmail)
                    if !viewModel.validEmail { ExtrasInlineError(message: "Check the email on your account before joining.") }
                } else {
                    field(label: "Your email", icon: .mail, placeholder: "Email address", text: $viewModel.email, isEmail: true)
                    if !viewModel.email.isEmpty, !viewModel.validEmail {
                        ExtrasInlineError(message: "Enter a valid email address.")
                    }
                }
            }
            Toggle(viewModel.consent, isOn: $viewModel.acceptsNotice)
                .scaledFont(14)
                .tint(accent)
                .frame(minHeight: 44)
            if let message = viewModel.errorMessage { ExtrasInlineError(message: message) }
        }
    }

    private func field(
        label: String,
        icon: PantopusIcon?,
        placeholder: String,
        text: Binding<String>,
        isEmail: Bool = false
    ) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2 - 2) {
            ExtrasOverline(text: label)
            HStack(spacing: Spacing.s2 + 1) {
                if let icon { Icon(icon, size: 16, color: Theme.Color.appTextMuted).allowsHitTesting(false) }
                TextField(placeholder, text: text)
                    .font(.system(size: 13))
                    .foregroundStyle(Theme.Color.appText)
                    .keyboardType(isEmail ? .emailAddress : .default)
                    .textInputAutocapitalization(isEmail ? .never : .words)
                    .autocorrectionDisabled(isEmail)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(height: 44)
            .typesInFieldOnTap()
            .background(Theme.Color.appSurfaceSunken)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .strokeBorder(Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        }
    }

    private var footer: some View {
        ConfirmFooter(underTrailingColumn: true) {
            ExtrasSolidButton(
                title: "Join the waitlist",
                icon: .userPlus,
                accent: accent,
                isEnabled: LaunchFeatures.publicScheduling && viewModel.canJoin,
                isBusy: viewModel.isJoining
            ) {
                Task { if LaunchFeatures.publicScheduling { await viewModel.join() } }
            }
        }
    }

    private var result: some View {
        ScrollView {
            VStack(spacing: Spacing.s4) {
                ExtrasIconDisc(
                    icon: viewModel.didJoin ? .check : .clock,
                    background: viewModel.didJoin ? Theme.Color.successBg : accent.opacity(0.12),
                    foreground: viewModel.didJoin ? Theme.Color.success : accent,
                    diameter: 74
                )
                if let window = viewModel.joinedWindow {
                    Text("Waitlist request received").scaledFont(18, weight: .bold)
                    Text("\(viewModel.visit) · \(viewModel.business)")
                    Text(window)
                    Text("You asked for a notice if a time opens. This request didn’t book or hold a time.")
                    if viewModel.usesAccount { Text("To leave the list, open Waiting in My bookings.") }
                } else if viewModel.serviceChanged {
                    Text("The service changed").scaledFont(18, weight: .bold)
                    Text("Reopen the booking page to check the service, price and terms before joining.")
                } else if viewModel.requestChanged {
                    Text("This request changed").scaledFont(18, weight: .bold)
                    Text(viewModel.usesAccount
                        ? "Check My bookings before joining again."
                        : "Check your email for an opening notice before joining again.")
                } else if viewModel.accountChanged {
                    Text("Request not saved").scaledFont(18, weight: .bold)
                    Text("Check your sign-in and use the email on your account.")
                } else if viewModel.alreadyJoined {
                    Text("Earlier request found").scaledFont(18, weight: .bold)
                    Text("This didn’t change your earlier request or book an appointment.")
                } else {
                    Text("We couldn’t confirm your request").scaledFont(18, weight: .bold)
                    Text("You might already be on the list. Nothing was booked or charged.")
                }
            }
            .foregroundStyle(Theme.Color.appText)
            .multilineTextAlignment(.center)
            .padding(Spacing.s5)
            .centeredClearOfFold()
        }
        .safeAreaInset(edge: .bottom) {
            ConfirmFooter { ExtrasGhostButton(title: "Done") { onClose() } }
        }
    }
}

#if DEBUG
#Preview {
    Color.black.sheet(isPresented: .constant(true)) {
        WaitlistJoinSheet(
            viewModel: WaitlistJoinViewModel(
                slug: "acme-studio",
                eventTypeSlug: "group-class",
                service: "Group class",
                business: "Studio",
                price: "$35",
                window: WaitlistWindow(date: Date().addingTimeInterval(86400), zone: .current, minimumMinutes: 45),
                client: .shared
            ),
            accent: Theme.Color.business
        ) {}
            .disabled(true)
    }
}
#endif

/// The original request supplies the account and deadline. A link alone can only show the public calendar.
struct WaitlistOfferChoice: View {
    struct Choice: Hashable {
        let viewer: CustomerWaitlist.Account
        let query: WaitlistOfferQuery
        let start: Date
        let zone: TimeZone
        let provider: String
        let available: Bool
    }

    let choice: Choice
    let accent: Color
    @Binding var saving: Bool
    @State private var receipt: WaitlistOfferReceipt?
    @State private var uncertain = false
    @State private var visible = false

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if choice.viewer == CustomerWaitlist.current {
                if uncertain {
                    Text("We couldn’t confirm your request. Check Waiting in My bookings before trying again.")
                        .scaledFont(14)
                } else if let receipt, let end = SchedulingTime.parseUTC(receipt.desiredTo) {
                    TimelineView(.periodic(from: .now, by: 60)) { tick in
                        details(receipt, end: end, now: tick.date)
                    }
                }
            }
        }
        .task {
            visible = true
            await answer(stay: false)
        }
        .onDisappear {
            visible = false
            saving = false
            receipt = nil
        }
    }

    @ViewBuilder private func details(_ receipt: WaitlistOfferReceipt, end: Date, now: Date) -> some View {
        let length = TimeInterval(choice.query.minutes * 60)
        if end.timeIntervalSince(now) < length {
            Text("Your waitlist window ended. Nothing was booked.").scaledFont(14)
        } else if receipt.waiting {
            Text("You’re still on the list for \(choice.provider) until \(label(end)).").scaledFont(15, weight: .semibold)
        } else {
            let offered = choice.available && choice.start > now
            let text = offered ? "An opening with \(choice.provider)" : "This opening is no longer available"
            Text(text).scaledFont(16, weight: .semibold)
            Text("\(label(choice.start)) · \(choice.query.minutes) min").scaledFont(14)
            Text("You can keep waiting for \(choice.provider) until \(label(end)). Nothing is held or booked.")
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
            ExtrasGhostButton(title: offered ? "No, stay on the list" : "Stay on the list", icon: .bell, foreground: accent) {
                guard !saving else { return }
                saving = true
                Task { await answer(stay: true) }
            }
            .accessibilityIdentifier("scheduling.opening.stay")
        }
    }

    private func label(_ instant: Date) -> String {
        let formatter = DateFormatter()
        formatter.timeZone = choice.zone
        formatter.setLocalizedDateFormatFromTemplate("EEE MMM d y jm z")
        return formatter.string(from: instant)
    }

    private func answer(stay: Bool) async {
        defer { if stay { saving = false } }
        let prior = receipt
        guard visible, choice.viewer == CustomerWaitlist.current else { return }
        do {
            let endpoint = SchedulingEndpoints.waitlistOffer(choice.query, stay: stay) {
                try choice.viewer.check()
                guard visible, !Task.isCancelled else { throw CancellationError() }
            }
            let next: WaitlistOfferReceipt = try await SchedulingClient.shared.request(endpoint)
            guard visible, !Task.isCancelled, choice.viewer == CustomerWaitlist.current else { return }
            guard let start = SchedulingTime.parseUTC(next.desiredFrom), start <= choice.start,
                  let end = SchedulingTime.parseUTC(next.desiredTo),
                  end.timeIntervalSince(choice.start) >= TimeInterval(choice.query.minutes * 60),
                  !stay || (next.waiting && next.desiredFrom == prior?.desiredFrom && next.desiredTo == prior?.desiredTo)
            else {
                uncertain = stay
                return
            }
            receipt = next
            uncertain = false
        } catch {
            if visible, choice.viewer == CustomerWaitlist.current { uncertain = stay }
        }
    }
}
