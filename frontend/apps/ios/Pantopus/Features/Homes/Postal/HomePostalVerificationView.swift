import SwiftUI
import UIKit

@MainActor
struct HomePostalVerificationView: View {
    @Environment(\.scenePhase) private var scenePhase
    /// Read by the one-tap views (`HomePostalOneTapViews.swift`).
    @State var viewModel: HomePostalViewModel
    @Environment(\.dynamicTypeSize) var dynamicTypeSize
    /// The page's width, which says whether it has two columns.
    @State var width: CGFloat = 0
    @State private var visible = false
    @State private var confirmsMail = false
    @State private var confirmsCancellation = false
    @State private var wasInBackground = false
    private let onClose: () -> Void
    let onNavigate: (HomePostalNavigation) -> Void

    init(viewModel: HomePostalViewModel, onClose: @escaping () -> Void, onNavigate: @escaping (HomePostalNavigation) -> Void) {
        _viewModel = State(initialValue: viewModel)
        self.onClose = onClose
        self.onNavigate = onNavigate
    }

    var body: some View {
        ScrollView {
            // Where the page holds two columns: what this is and where the card goes on the left, what to do now (the
            // code, the address, the steps) on the right. One column (phones, narrow windows) keeps this order.
            // A short page: on a wide window the pair stands in the middle, each side no wider than its card needs.
            WideColumns { columns }
                .frame(maxWidth: 2 * 480 + WideLayout.gap)
                .wideColumnsMargins(Spacing.s5)
                .padding(.vertical, Spacing.s5)
                .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .wideColumnsScreen()
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .submitLabel(.done)
        .onSubmit(dismissKeyboard)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if showsOneTapBar { oneTapDock }
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .navigationTitle(viewModel.fastOptions == nil ? "Mail verification" : "Mail check")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden()
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button("Back", action: onClose).accessibilityIdentifier("homePostalBack")
            }
        }
        .accessibilityIdentifier("homePostalVerification")
        .task { visible = true
            await viewModel.open()
        }
        .onDisappear { visible = false
            retire()
        }
        // Inactive (Control Center, a system prompt, the app switcher) still shows the page, so the code being typed
        // stays. Only the background clears it, and coming back from there reads it again.
        .onChange(of: scenePhase) { _, phase in
            guard visible else { return }
            switch phase {
            case .background:
                wasInBackground = true
                retire()
            case .active where wasInBackground:
                wasInBackground = false
                Task { await viewModel.open() }
            default:
                break
            }
        }
        // A card's link opened while this screen shows: it takes the code instead of a second screen.
        .onChange(of: PostcardLinkCode.shared.handed) { _, _ in viewModel.takeLinkCode() }
        .onChange(of: viewModel.isCurrent) { _, current in
            if !current { retire()
                Task { await viewModel.open() }
            }
        }
        .modifier(mailQuestion(.screen))
        .modifier(discardQuestion(.screen))
    }

    private func mailQuestion(_ place: DialogPlace) -> PostcardRequestQuestion {
        PostcardRequestQuestion(isAsked: $confirmsMail, place: place, address: addressLabel(viewModel.address.body)) {
            Task { await viewModel.requestMail() }
        }
    }

    private func discardQuestion(_ place: DialogPlace) -> PostcardDiscardQuestion {
        PostcardDiscardQuestion(isAsked: $confirmsCancellation, place: place) { Task { await viewModel.recover(.cancel) } }
    }

    @ViewBuilder private var columns: some View {
        intro
            .frame(maxWidth: .infinity, alignment: .leading)
            .placeColumn(.leading, order: 0)
        if let error = viewModel.error, !viewModel.asksAboutScannedCard {
            section(Text(error).scaledFont(16).accessibilityIdentifier("homePostalError"), .leading, order: 1)
        }
        if let draft = viewModel.pending {
            section(recovery(draft), .trailing, order: 2)
        } else if viewModel.isWorking {
            section(ProgressView("Checking…").accessibilityIdentifier("homePostalLoading"), .trailing, order: 2)
        } else if viewModel.asksAboutScannedCard {
            section(scannedCardQuestion, .trailing, order: 2)
        } else if viewModel.offersOneTapMail, let address = viewModel.status?.mailingAddress {
            section(oneTapAddress(address), .leading, order: 2)
            section(oneTapSteps, .trailing, order: 3, gap: Spacing.s4)
            // Two columns end well above a tall window's foot: "Mail my postcard" stands under the steps it starts.
            if hasTwoColumns { section(oneTapDock, .trailing, order: 4) }
        } else if let status = viewModel.status {
            section(VStack(alignment: .leading, spacing: Spacing.s5) { postcardStatus(status) }, .leading, order: 2)
            // Beside the code's box, where the code is on the card; beside the address's, the card as it will be addressed.
            if status.canVerify {
                BesideOnly { PostcardCodeSide(hasSquare: viewModel.fastOptions?.postcardScan == true).padding(.top, Spacing.s5) }
                    .placeColumn(.leading, order: 3)
            } else if status.canRequest {
                BesideOnly { writtenPostcard.padding(.top, Spacing.s5) }
                    .placeColumn(.leading, order: 3)
            }
            section(VStack(alignment: .leading, spacing: Spacing.s5) { currentActions(status) }, .trailing, order: 4)
        } else {
            section(
                wayOn("Try again", .primary, "homePostalRetry") { await viewModel.open() },
                .trailing,
                order: 2
            )
        }
    }

    /// A part after the first, `gap` below the one before it; the first on the right starts level with the heading.
    private func section(_ view: some View, _ column: PlaceColumn, order: Int, gap: CGFloat = Spacing.s5) -> some View {
        view
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, gap)
            .placeColumn(column, order: order, trimsTop: column == .trailing ? gap : 0)
    }

    /// "This address is wrong" on the one-tap screen: the Home's address, checked again in Add Home.
    func onAddressWrong() {
        onNavigate(.addressWrong)
    }

    @ViewBuilder
    private func recovery(_ draft: PendingHomePostalCommand) -> some View {
        let result = viewModel.outcome
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text(HomePostalMessages.headline(kind: draft.kind, outcome: result)).scaledFont(20, weight: .semibold)
                .accessibilityIdentifier("homePostalRecoveryHeading")
            if draft.kind == .mail, let address = draft.body.dictValue?["address"] {
                Text(addressLabel(address)).scaledFont(16).accessibilityIdentifier("homePostalSavedAddress")
            } else {
                Text("For your security, the code you entered isn't shown.").scaledFont(16)
            }
            Text(HomePostalMessages.explanation(kind: draft.kind, outcome: result)).scaledFont(16)
            if viewModel.isWorking { ProgressView("Checking…") }
            if viewModel.canAcknowledge {
                let isDone = result?.state == "completed" || HomePostalMessages.sentForReview(result)
                wayOn(isDone ? "Done" : "Start over", .primary, "homePostalAcknowledge") { await viewModel.acknowledge() }
            } else if result?.isTerminal == true {
                wayOn("Try again", .primary, "homePostalSaveProof") { await viewModel.recover(.check) }
                    .disabled(viewModel.isWorking)
            } else {
                wayOn("Check again", .primary, "homePostalCheckOriginal") { await viewModel.recover(.check) }
                    .disabled(viewModel.isWorking)
                wayOn("Try again", .secondary, "homePostalRetryOriginal") { await viewModel.recover(.submit) }
                    .disabled(viewModel.isWorking)
                wayOn("Discard attempt", .secondary, "homePostalCancel") { confirmsCancellation = true }
                    .disabled(viewModel.isWorking)
                    .dialogsOpenHere { $0.modifier(discardQuestion(.button("discard"))) }
            }
        }
        .padding(Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg))
    }

    /// Where the postcard is.
    @ViewBuilder
    private func postcardStatus(_ status: HomePostalStatus) -> some View {
        if let postcard = status.postcard {
            postcardSummary(postcard)
        } else {
            Text("You haven't requested a postcard yet.").scaledFont(16)
        }
        if let restriction = status.restriction {
            Text(HomePostalMessages.restriction(restriction)).scaledFont(16)
                .accessibilityIdentifier("homePostalRestriction")
        }
    }

    /// What there is to do about it: send it, another way, the address, the code.
    @ViewBuilder
    private func currentActions(_ status: HomePostalStatus) -> some View {
        if status.canResume, let original = status.originalRequest, let address = original["address"] {
            Text("Your postcard isn't sent yet").scaledFont(20, weight: .semibold)
            Text(addressLabel(address)).scaledFont(16).accessibilityIdentifier("homePostalResumeAddress")
            wayOn("Send the postcard", .primary, "homePostalResume") { await viewModel.resumeMail() }
                .disabled(!viewModel.canResumeMail)
        }
        mailNextSteps
        if status.canRequest { mailingForm }
        if status.canVerify { codeForm }
        if let progress = viewModel.progress {
            Text(progress.title).scaledFont(20, weight: .semibold).accessibilityIdentifier("homePostalResidencyHeading")
            Text(progress.explanation).scaledFont(16).foregroundStyle(Theme.Color.appTextSecondary)
            if viewModel.permits(.home) { navigation("Open Home", .home) }
            if viewModel.permits(.ownership) { navigation("Continue ownership verification", .ownership) }
            if viewModel.permits(.addHome) { navigation("Review address in Add Home", .addHome) }
            if viewModel.permits(.residency) { navigation("Check residency status", .residency) }
        }
        wayOn("Refresh", .secondary, "homePostalRefresh") { await viewModel.refresh() }
    }

    /// The ways on when mail can't prove the address. Each opens a screen that already exists.
    @ViewBuilder
    private var mailNextSteps: some View {
        if viewModel.permits(.document) { navigation("Verify another way", .document) }
        if viewModel.permits(.addressWrong) { navigation("This address is wrong", .addressWrong) }
    }

    @ViewBuilder
    private func postcardSummary(_ postcard: [String: JSONValue]) -> some View {
        let mail = HomePostalMessages.mailCopy(postcard["mail_state"]?.stringValue)
        Text(mail?.headline ?? HomePostalMessages.postcardHeadline(
            postcard["status"]?.stringValue,
            delivery: postcard["delivery"]?.stringValue,
            attemptsRemaining: postcard["attempts_remaining"]?.numberValue.map { Int($0) }
        ))
        .scaledFont(20, weight: .semibold)
        .accessibilityIdentifier("homePostalDelivery")
        if let mail {
            if viewModel.status?.restriction != "POSTCARD_RETURNED_LIMIT" {
                Text(mail.body).scaledFont(16).accessibilityIdentifier("homePostalMailState")
            }
        } else if !HomePostalMessages.postcardEnded(postcard["status"]?.stringValue) {
            Text(HomePostalMessages.postcardStatus(postcard["status"]?.stringValue)).scaledFont(16)
        }
        if postcard["status"]?.stringValue == "pending", let count = postcard["attempts_remaining"]?.numberValue {
            Text(HomePostalMessages.triesLeft(Int(count))).scaledFont(12)
                .accessibilityIdentifier("homePostalAttemptsRemaining")
        }
    }

    private var mailingForm: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Confirm your mailing address").scaledFont(20, weight: .semibold)
            PantopusTextField(
                "Street address",
                text: $viewModel.address.line1,
                isRequired: true,
                contentType: .streetAddressLine1,
                identifier: "homePostalLine1"
            )
            PantopusTextField(
                "Apartment or unit (optional)",
                text: $viewModel.address.line2,
                contentType: .streetAddressLine2,
                identifier: "homePostalLine2"
            )
            // As an address is written: the city, then the state beside its ZIP, in one row where they fit; under each other
            // on a phone.
            FittingColumns(minimum: 332, spacing: Spacing.s3) {
                PantopusTextField(
                    "City",
                    text: $viewModel.address.city,
                    isRequired: true,
                    contentType: .addressCity,
                    identifier: "homePostalCity"
                )
                FittingColumns(minimum: 160, spacing: Spacing.s3) {
                    PantopusTextField(
                        "State",
                        text: $viewModel.address.state,
                        isRequired: true,
                        contentType: .addressState,
                        identifier: "homePostalState"
                    )
                    PantopusTextField(
                        "ZIP or postal code",
                        text: $viewModel.address.postalCode,
                        isRequired: true,
                        contentType: .postalCode,
                        identifier: "homePostalZip"
                    )
                }
            }
            PantopusTextField(
                "Country",
                text: $viewModel.address.country,
                isRequired: true,
                contentType: .countryName,
                identifier: "homePostalCountry"
            )
            Text("Include your apartment or unit. The complete address is checked before mailing.").scaledFont(12)
            PrimaryButton(
                title: viewModel.mailEnded ? "Send another postcard" : "Request postcard",
                isEnabled: viewModel.canRequestMail
            ) { confirmsMail = true }
                .accessibilityIdentifier("homePostalRequestMail")
                .dialogsOpenHere { $0.modifier(mailQuestion(.button("mail"))) }
        }
        .autocorrectionDisabled()
    }

    private var codeForm: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("Enter the code from this postcard").scaledFont(20, weight: .semibold)
            PantopusTextField(
                "Postcard code",
                text: $viewModel.codeInput,
                isRequired: true,
                keyboardType: .asciiCapable,
                identifier: "homePostalCode"
            )
            .textInputAutocapitalization(.characters)
            .autocorrectionDisabled()
            PrimaryButton(title: "Verify this code", isEnabled: viewModel.canVerifyCode) { await viewModel.verifyCode() }
                .accessibilityIdentifier("homePostalVerifyCode")
        }
    }
}

extension HomePostalVerificationView {
    /// Addressed as the real one is, to whoever lives there.
    private var writtenPostcard: some View {
        let address = viewModel.address
        let street = [address.line1, address.line2].filter { !$0.isEmpty }.joined(separator: ", ")
        let cityZip = [address.city, [address.state, address.postalCode].filter { !$0.isEmpty }.joined(separator: " ")]
            .filter { !$0.isEmpty }.joined(separator: ", ")
        return PostcardFitting { width in
            Postcard(recipientName: "Current Resident", street: street, cityZip: cityZip, width: width)
        }
        .accessibilityIdentifier("homePostalWrittenCard")
    }

    private func dismissKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }

    private func navigation(_ title: String, _ destination: HomePostalNavigation) -> some View {
        Button(title) { if viewModel.permits(destination) { onNavigate(destination) } }
            .shortPageButton(destination == .home ? .primary : .secondary)
            .frame(minHeight: 44)
            .accessibilityIdentifier("homePostalCurrentAction")
    }

    /// One of the page's plain ways on: a line of tinted words on a phone, a button on a big screen.
    private func wayOn(
        _ title: String,
        _ kind: ShortPageButtonKind,
        _ identifier: String,
        action: @escaping @MainActor () async -> Void
    ) -> some View {
        Button(title) { Task { await action() } }
            .shortPageButton(kind)
            .frame(minHeight: 44)
            .accessibilityIdentifier(identifier)
    }

    private func addressLabel(_ value: JSONValue) -> String {
        guard let address = HomePostalValidation.address(value) else { return "The original address could not be checked." }
        return [address.line1, address.line2, address.city, address.state, address.postalCode, address.country]
            .filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// Shown only while the page has its two columns: in one column it would push what is typed below the screen.
private struct BesideOnly<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.wideColumnsSplit) private var isBeside

    var body: some View {
        if isBeside { content() }
    }
}

private extension HomePostalVerificationView {
    @ViewBuilder var intro: some View {
        if viewModel.offersOneTapMail {
            oneTapIntro
        } else {
            VStack(alignment: .leading, spacing: Spacing.s5) {
                Text("Verify your address by mail").scaledFont(24, weight: .semibold)
                Text(
                    "We'll mail a postcard with a code to this Home's address. "
                        + "Enter the code when it arrives to verify that you live here."
                )
                .scaledFont(16).foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
    }

    func retire() {
        confirmsMail = false
        confirmsCancellation = false
        dismissKeyboard()
        viewModel.suspend()
    }
}
