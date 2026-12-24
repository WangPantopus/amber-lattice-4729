//
//  PlaceLaunchView.swift
//  Pantopus
//
//  A1 / A2 / C0 / A6 — the signed-out acquisition funnel and the app's
//  front door (per the product model: lead with the address payoff,
//  defer the wall, keep Sign in one tap away). Ported from
//  place-launch.jsx / place-preview.jsx / place-region.jsx.
//

import SwiftUI

// swiftlint:disable file_length

/// The signed-out front door: the Place launch funnel, with the existing
/// auth screen presented over it for sign-in / account creation. Once the
/// session flips to signed-in, `RootView` swaps in `RootTabView` and the
/// stashed place is offered for a private save by `HubTabRoot`.
struct PlaceLaunchHost: View {
    /// Continue after the preview opens Create account; Sign in opens Log in.
    /// The cover gets it as its item: a separate flag read only inside the
    /// cover's content was still false on the first open.
    private enum AuthEntry: Identifiable {
        case logIn, signUp
        var id: Self {
            self
        }
    }

    @State private var authEntry: AuthEntry?
    @State private var deepLink = DeepLinkRouter.shared
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        PlaceLaunchView(
            onSignIn: { openAuth(.logIn) },
            onCreateAccount: { openAuth(.signUp) }
        )
        .fullScreenCover(item: $authEntry) { entry in
            // Log in's own X closes back to the address preview; screens pushed
            // from Log in keep only theirs.
            LoginView(startsOnSignUp: entry == .signUp) { authEntry = nil }
        }
        // Workstream 1.4 — RN AuthGate parity: a deferred protected (or
        // auth-owned) deep link auto-presents the existing Sign-in cover
        // without replacing the Place funnel underneath.
        //
        // The trigger is `DeepLinkRouter.prefersLoginPresentation`, NOT the
        // presence of a stashed link. The stash survives process death for
        // 24h, so keying off it would force Sign-in over the Place funnel on
        // every launch after a link the user chose not to sign in for. A link
        // that arrives during this process — including the one that
        // cold-started the app — always sets the flag before this host
        // appears, and the stash is still replayed by the sign-in transition
        // in `RootView`. Identical on Android (`PantopusNavHost`'s
        // `PlaceLaunchHost`).
        .onAppear {
            _ = PlacePendingStore.read()
            presentLoginIfRequested()
        }
        .onChange(of: loginIsAskedHere) { _, _ in
            presentLoginIfRequested()
        }
        // A link opened on the web before the install, copied there, is offered back here.
        .refreshesInstallLinkPaste(true)
    }

    /// With two windows, a link opens Sign in in the one in use.
    private var loginIsAskedHere: Bool {
        deepLink.prefersLoginPresentation && AppScenes.shared.takesLinks(in: sceneID)
    }

    private func presentLoginIfRequested() {
        guard loginIsAskedHere else { return }
        openAuth(.logIn)
        deepLink.acknowledgeLoginPresentation()
    }

    /// An open cover stays as it is.
    private func openAuth(_ entry: AuthEntry) {
        if authEntry == nil { authEntry = entry }
    }
}

/// The launch screen as the Place tab's first-run root: the tab's bell and
/// menu replace the brand row and Sign in / Cancel.
struct PlaceLaunchEmbedding {
    var unreadCount: Int
    var onOpenNotifications: () -> Void
    var onOpenMenu: () -> Void
}

struct PlaceLaunchView: View {
    /// Present the existing sign-in screen.
    var onSignIn: () -> Void
    /// Begin account creation after keeping the chosen preview.
    var onCreateAccount: () -> Void
    /// The signed-in "Save a place" entry (Saved Places): Continue keeps the
    /// previewed address for a private save instead of sign-in, and the
    /// leading action is Cancel. Mirrors Android's `onSavePreview`.
    var onSavePreview: (() -> Void)?
    /// Signed in: Add Home at this address (the record page's steps, before the address is a Home).
    var onAddHome: ((String) -> Void)?
    /// Set when this is the Place tab's root for someone with no Home and no
    /// saved address (signed in, so `onSavePreview` is set too).
    var embedded: PlaceLaunchEmbedding?

    @State private var viewModel = PlaceLaunchViewModel()
    /// "This home's record" over the lookup result.
    @State private var record: HomeRecordLookup?
    @FocusState private var addressFocused: Bool
    @Environment(\.readableColumnWidth) private var columnWidth
    /// The page's room on a big screen; a phone's isn't read.
    @State private var width: CGFloat = 0

    /// The narrowest screen that holds the form and its example side by side inside the page's margins.
    private static let twoColumns = PlaceColumnsSplit.minimumWidth + 2 * margin
    private static let margin: CGFloat = 24

    /// Place's narrower margins where only they leave room for both: an iPad mini held upright (744 pt).
    private var margin: CGFloat {
        width >= PlaceColumnsSplit.minimumScreenWidth && width < Self.twoColumns ? Spacing.s4 : Self.margin
    }

    var body: some View {
        ZStack {
            Theme.Color.appBg.ignoresSafeArea()
            switch viewModel.step {
            case .hero:
                hero
                    // An iPad's reading column holds both; the open iPhone Duo's is too narrow, so there they ask for the
                    // screen's width, one each side of its fold.
                    .readableColumnWidens(from: columnWidth < Self.twoColumns ? Self.twoColumns : .infinity)
            case let .preview(preview):
                PlacePreviewBody(
                    preview: preview,
                    signedInEntry: signedInEntry,
                    onSignIn: {
                        // Embedded, Cancel returns to the address field (there is nothing under it).
                        if embedded != nil {
                            viewModel.backToHero()
                        } else if signedInEntry || viewModel.prepareForAuth() {
                            onSignIn()
                        }
                    },
                    onCreateAccount: continuePreview,
                    onBack: viewModel.backToHero,
                    onRetry: viewModel.retryPreview,
                    retrying: viewModel.isLoadingPreview,
                    onOpenRecord: viewModel.lookedUpAddress.map { address in { record = HomeRecordLookup(address: address) } },
                    readingAddress: viewModel.lookedUpAddress
                )
                // The first step has a line of its own for it.
                .refreshFailureToast($viewModel.errorMessage)
            case let .region(message):
                // Embedded there is nothing to go back to: the button looks up another address.
                PlaceComingRegionBody(
                    message: message,
                    signedInEntry: signedInEntry,
                    primaryTitle: embedded == nil ? nil : "Look up another address",
                    onBrowse: embedded == nil ? browseBeacons : viewModel.backToHero
                ) {
                    viewModel.backToHero()
                }
                // One column: half folded like a book it keeps to one page, not across the crease.
                .readableColumnBesideFold()
            }
        }
        // Half folded like a book, the form and its example, and the facts, have a side of the fold each.
        .placeKeepsBesideFoldInOneColumn()
        .homeRecordCover($record, onLink: openRecordLink)
        // The guidance reminder "Add your address" (Place's first-run root): its button puts the cursor in the box.
        .guidanceAction(.nextAddAddress, active: embedded != nil) {
            if case .hero = viewModel.step {
                addressFocused = true
            } else {
                // A looked-up address shows: back to the box first, then the cursor once it is there.
                viewModel.backToHero()
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(300))
                    addressFocused = true
                }
            }
        }
    }

    private var signedInEntry: Bool {
        onSavePreview != nil
    }

    private func continuePreview() {
        if let onSavePreview {
            if viewModel.prepareForSave() { onSavePreview() }
        } else if viewModel.prepareForAuth() {
            onCreateAccount()
        }
    }

    /// A record page link, once it has closed: the lookup's own steps (Add Home, sign-up, sign-in, save) keep the address.
    private func openRecordLink(_ link: String, address: String) {
        switch HomeRecordLinkTarget.resolve(link) {
        case .addLookedUpHome: if signedInEntry { onAddHome?(address) } else { continuePreview() }
        case .savePlace, .signUp: continuePreview()
        case .signIn: if !signedInEntry, viewModel.prepareForAuth() { onSignIn() }
        default: DeepLinkRouter.shared.handle(path: link)
        }
    }

    private func browseBeacons() {
        PlacePendingStore.clear()
        // Launch cut #1 (Beacon): no Beacons link to land on after sign-up.
        if LaunchFeatures.beacon, let url = URL(string: "pantopus://beacons") { DeepLinkRouter.shared.handle(url: url) }
        onCreateAccount()
    }

    // MARK: - A1 hero

    /// One job: get a stranger from a postcard or a share card to type their
    /// address. The field is the hero, the proof line answers the privacy
    /// objection, and the example card shows what comes back. Scrolls only
    /// when the keyboard or a small screen makes it.
    private var hero: some View {
        VStack(spacing: 0) {
            if let embedded {
                // ☰ at the top left, the bell and the chat button at the top
                // right (founder decision 2026-11-08).
                HStack(spacing: 0) {
                    Button(action: embedded.onOpenMenu) {
                        Icon(.menu, size: 20, color: Theme.Color.appText)
                            .frame(width: Spacing.s12, height: Spacing.s12)
                            .contentShape(Rectangle())
                            .pointerHighlight()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Menu")
                    .menuButtonHint()
                    .accessibilityIdentifier("place.menu")
                    .guidanceAnchor(.tipMenu)
                    Spacer()
                    PlaceBellButton(unreadCount: embedded.unreadCount, action: embedded.onOpenNotifications)
                    MessagesButton(accessibilityIdentifier: "place.chat")
                }
                .padding(.horizontal, Spacing.s1)
                // On an iPad the row runs the window's width: the menu in its top-left corner.
                .topBarSpansWindow()
            } else {
                HStack(spacing: 10) {
                    brandLockup
                    regionPill
                    Spacer()
                    Button(signedInEntry ? "Cancel" : "Sign in", action: onSignIn)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                        .accessibilityIdentifier("placeLaunchSignIn")
                }
                .padding(.horizontal, 20)
                .padding(.top, Spacing.s2)
                // On an iPad the row runs the window's width: the brand in its top-left corner, Sign in in its top-right.
                .topBarSpansWindow()
            }

            ScrollView(showsIndicators: false) {
                heroBody
                    .padding(.horizontal, margin)
                    .padding(.top, embedded == nil ? Spacing.s8 : Spacing.s4)
                    .padding(.bottom, Spacing.s6)
            }
            .onGeometryChange(for: CGFloat.self) { [isBig = WideLayout.isBigScreen] room in
                isBig ? room.size.width : 0
            } action: { width = $0 }
            .scrollDismissesKeyboard(.interactively)
        }
    }

    private var heroForm: some View {
        VStack(alignment: .leading, spacing: 16) {
            installLinkCard
            if let message = viewModel.errorMessage {
                Text(message).foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityIdentifier("place.launch.error")
            }
            Text("Know what matters for your home, and stay on top of it.")
                .font(.system(size: 31, weight: .bold))
                .kerning(-0.87)
                .lineSpacing(4)
                .foregroundStyle(Theme.Color.appText)
            Text(heroSentence)
                .font(.system(size: 15))
                .lineSpacing(3)
                .foregroundStyle(Theme.Color.appTextSecondary)

            addressField

            if viewModel.isTyping && !viewModel.suggestions.isEmpty {
                suggestionList
            } else {
                seePlaceButton
                if signedInEntry {
                    Text("Only you will see this.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                } else {
                    privacyProof
                }
            }
        }
    }

    /// The privacy answer where the decision is made: what a neighbor sees,
    /// and what they never see.
    private var privacyProof: some View {
        HStack(alignment: .top, spacing: 8) {
            Icon(.shieldCheck, size: 15, strokeWidth: 2.1, color: Theme.Color.home)
                .padding(.top, 2)
            (Text("Others see a first name and a street. ")
                + Text("Never your house number.").fontWeight(.semibold).foregroundColor(Theme.Color.appText))
                .font(.system(size: 13))
                .lineSpacing(3)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .padding(.horizontal, 4)
        .accessibilityIdentifier("startPrivacyProof")
    }

    /// A glimpse of the answer in the dashboard's own row grammar. Static
    /// and labeled as an example; nothing here pretends to be the reader's.
    private var exampleCard: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("EXAMPLE")
                    .font(.system(size: 11, weight: .bold))
                    .kerning(0.9)
                    .foregroundStyle(Theme.Color.appTextMuted)
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.top, 14)
            .padding(.bottom, 8)

            ForEach(Array(Self.exampleReadings.enumerated()), id: \.offset) { index, reading in
                if index > 0 {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, 60)
                }
                HStack(spacing: 12) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Theme.Color.appBg)
                        Icon(reading.icon, size: 16, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                    }
                    .frame(width: 32, height: 32)
                    Text(reading.label)
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(1)
                        // On an iPhone 17 the longest row is a few points too wide and read "Next pick…":
                        // both sides shrink a little before either is cut.
                        .minimumScaleFactor(0.85)
                    Spacer(minLength: 8)
                    HStack(spacing: 6) {
                        Circle().fill(reading.tone).frame(width: 6, height: 6)
                        Text(reading.value)
                            .font(.system(size: 13.5))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.9)
                    }
                    // The reading wins the width; the short label yields first.
                    .layoutPriority(1)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .accessibilityElement(children: .combine)
                .accessibilityLabel("\(reading.label): \(reading.value)")
            }

            Text("Yours takes about three seconds and stays on this screen until you save it.")
                .font(.system(size: 12))
                .lineSpacing(2)
                .foregroundStyle(Theme.Color.appTextMuted)
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 14)
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Example of what an address shows")
        .accessibilityIdentifier("startExampleCard")
    }

    private struct ExampleReading {
        let icon: PantopusIcon
        let label: String
        let value: String
        let tone: Color
    }

    private static let exampleReadings: [ExampleReading] = [
        ExampleReading(icon: .wind, label: "Air today", value: "Good · AQI 24", tone: Theme.Color.home),
        ExampleReading(icon: .waves, label: "Flood zone", value: "X · minimal", tone: Theme.Color.home),
        ExampleReading(icon: .testTube, label: "Radon", value: "Zone 1 · test it", tone: Theme.Color.warning),
        ExampleReading(icon: .trash2, label: "Next pickup", value: "Tue · garbage + recycling", tone: Theme.Color.appTextMuted)
    ]

    /// Demoted to the top bar so the address field is the first control.
    private var regionPill: some View {
        HStack(spacing: 4) {
            Text("🇺🇸").font(.system(size: 11))
            Text("United States")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.appTextMuted)
        }
    }

    private var suggestionList: some View {
        VStack(spacing: 0) {
            ForEach(viewModel.suggestions) { s in
                Button { viewModel.select(s) } label: {
                    HStack(spacing: 11) {
                        Icon(.mapPin, size: 16, strokeWidth: 2, color: Theme.Color.appTextMuted)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(s.primaryText).font(.system(size: 14.5, weight: .semibold)).foregroundStyle(Theme.Color.appText)
                            if let secondary = s.secondaryText {
                                Text(secondary).font(.system(size: 12.5)).foregroundStyle(Theme.Color.appTextMuted)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.vertical, 11)
                    .padding(.horizontal, 14)
                    .contentShape(Rectangle())
                    .pointerRowHover()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("place.launch.suggestion.\(s.id)")
                if s.id != viewModel.suggestions.last?.id {
                    Rectangle().fill(Theme.Color.appBorderSubtle).frame(height: 1).padding(.leading, 41)
                }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
    }

    private var seePlaceButton: some View {
        PrimaryButton(
            title: "See your place",
            isLoading: viewModel.isLoadingPreview,
            isEnabled: !viewModel.query.trimmingCharacters(in: .whitespaces).isEmpty
        ) {
            viewModel.loadPreview(address: viewModel.query)
        }
    }
}

private extension PlaceLaunchView {
    var brandLockup: some View {
        PantopusLockup(size: 22)
    }

    var addressField: some View {
        HStack(spacing: 10) {
            Icon(.mapPin, size: 18, strokeWidth: 2, color: addressFocused ? Theme.Color.primary600 : Theme.Color.appTextMuted)
                .allowsHitTesting(false)
            TextField("Type your home address", text: $viewModel.query)
                .accessibilityLabel("Home address")
                .accessibilityIdentifier("place.launch.address")
                .focused($addressFocused)
                .font(Theme.Font.body)
                .autocorrectionDisabled()
                .submitLabel(.search)
                // Weakly: the keyboard's AutoFill can keep this field, and the action with it, after the screen closes.
                .onSubmit { [weak viewModel] in
                    if let viewModel, !viewModel.query.isEmpty { viewModel.loadPreview(address: viewModel.query) }
                }
            if !viewModel.query.isEmpty {
                Button { viewModel.query = "" } label: {
                    Icon(.x, size: 16, strokeWidth: 2, color: Theme.Color.appTextMuted)
                        .hitArea(horizontal: 8, vertical: 8)
                        // Around the glyph, as wide as what is tapped.
                        .padding(Spacing.s2)
                        .pointerHighlight(cornerRadius: Radii.pill)
                        .padding(-Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear address")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 14)
        .typesInFieldOnTap($addressFocused)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(addressFocused ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: addressFocused ? 1.5 : 1)
        )
    }

    /// Under the headline. The Place tab's first-run root (signed in) says what an address shows (TABCARD 4b).
    var heroSentence: String {
        let shows = "Your flood risk, today's air, home values and taxes where you live, and the verified homes near you."
        if embedded != nil { return shows }
        return signedInEntry
            ? "Look up an address, preview its public information, and choose whether to save it privately."
            : shows + " Free, no account."
    }

    /// The Place tab's first-run root with a city kept on this phone (TABCARD
    /// 4b): that city's Sun card in place of the example, once its Today comes.
    @ViewBuilder var exampleOrSunCard: some View {
        if embedded != nil, let area = TodayAreaStore.shared.area {
            PlaceAreaSunCard(area: area) { exampleCard }
        } else {
            exampleCard
        }
    }

    /// On the signed-out front door only: a link copied on the web before
    /// the install, offered back with a Paste button (`InstallLinkPasteCard`).
    @ViewBuilder var installLinkCard: some View {
        if embedded == nil, !signedInEntry, InstallLinkPaste.shared.isOffered {
            InstallLinkPasteCard()
        }
    }
}

extension PlaceLaunchView {
    /// One column on a phone; where two fit (an iPad's column), the address form on the left and the example of what
    /// comes back on the right, kept in view while suggestions show under the field.
    var heroBody: some View {
        PlaceColumns {
            heroForm
                .placeColumn(.leading, order: 0)
            PlaceLaunchExample(hidesInOneColumn: viewModel.isTyping && !viewModel.suggestions.isEmpty) {
                VStack(alignment: .leading, spacing: 16) {
                    exampleOrSunCard
                    // Launch cut #1 (Beacon): hidden for the first launch.
                    if LaunchFeatures.beacon {
                        Button(action: browseBeacons) {
                            Text("Explore Beacon without an address")
                                .font(.system(size: 13.5, weight: .medium))
                                .foregroundStyle(Theme.Color.appTextMuted)
                                .pointerHighlight(outset: Spacing.s2)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.top, 4)
                    }
                }
            }
            .placeColumn(.trailing, order: 1)
        }
    }
}

/// The front door's example beside the address form. In one column (a phone) it shows only when no suggestions are
/// listed under the field, as before; beside the form it stays.
private struct PlaceLaunchExample<Content: View>: View {
    let hidesInOneColumn: Bool
    @ViewBuilder let content: () -> Content
    @Environment(\.placeColumnsSplit) private var split

    var body: some View {
        if split || !hidesInOneColumn {
            content()
                // Under the privacy line in one column, as before; level with the form's top beside it. Hidden with the
                // example, so the suggestions keep the end they had.
                .padding(.top, split ? 0 : 16 + Spacing.s2)
        }
    }
}
