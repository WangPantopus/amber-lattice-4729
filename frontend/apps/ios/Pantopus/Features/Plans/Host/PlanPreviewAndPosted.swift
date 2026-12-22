//
//  PlanPreviewAndPosted.swift
//  Pantopus
//
//  Board H7 "Preview": what others see (area only), what people you
//  accept also see, and "Post plan". Board H8 "Posted": the new pin drops
//  onto the map (16 pt, 220 ms, a small bounce, then its area fades in, a
//  success haptic), with "Share link", "See your plan" and "Done".
//

import MapKit
import SwiftUI

struct PlanPreviewScreen: View {
    let model: PlanComposerModel
    let step: String
    let onBack: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            PlanNavBar(title: "Preview", leading: .back, trailing: step, onLeading: onBack)
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    // On a big screen the card had its deal's tag beside the form, and keeps it here.
                    PlanPreviewPanel(model: model, dealTag: WideLayout.isBigScreen ? model.deal.tag : nil)
                    if let error = model.postError {
                        Text(error)
                            .planFont(.small)
                            .foregroundStyle(Theme.Color.error)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("planPostError")
                    }
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s1)
                .padding(.bottom, Spacing.s6)
            }
            .placeColumnsWiden()
            Button { Task { _ = await model.post() } } label: {
                PlanButtonLabel(title: "Post plan", kind: .primary, isLoading: model.isPosting)
            }
            .planButton(.primary)
            .disabled(model.isPosting)
            .padBottomActionWidth()
            .besideFold()
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .background(Theme.Color.appSurface)
            .overlay(alignment: .top) { Divider().overlay(Theme.Color.appBorder) }
            .accessibilityIdentifier("planPost")
        }
        .background(Theme.Color.appBg)
        .task { await model.loadPreviewArea() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planPreview")
    }
}

/// What the preview shows (board H7): what others see, what people who are in also see, and that it can change. The
/// preview step draws it, and on a big screen it sits beside the details form, following what is typed.
struct PlanPreviewPanel: View {
    let model: PlanComposerModel
    /// On the card itself, beside the deal's form (the deal step on a big screen).
    var dealTag: String?

    var body: some View {
        // One column in a phone's width and beside the details form; the two halves side by side where both fit (the
        // preview step on a wide screen).
        PlaceColumns {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text.planOverline(model.isBusiness ? "What guests see" : "What others see")
                if model.isBusiness { PlanBusinessPreviewCard(model: model, dealTag: dealTag) } else { neighborsCard }
            }
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text.planOverline(
                    model.isBusiness ? "People who are in also see"
                        : model.kind == .playdate ? "Families you accept also see" : "People you accept also see"
                )
                // A business's place is public: guests see it before they're in, so its card starts with the note.
                if model.isBusiness { businessPrivate } else { PlanFormCard {
                    if model.isOnline {
                        privateRow(icon: .video, text: "The link: \(model.onlineLink?.host ?? "the link you added")")
                    } else {
                        privateRow(
                            icon: model.whereKind == .home ? .home : .mapPin,
                            text: model.whereKind == .home ? "Your address" : "The exact spot: \(model.place?.name ?? "your place")"
                        )
                    }
                    if !model.guestNote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Divider().overlay(Theme.Color.appBorder)
                        privateRow(
                            icon: .lock,
                            text: "Your note: \u{201C}\(model.guestNote.trimmingCharacters(in: .whitespacesAndNewlines))\u{201D}"
                        )
                    }
                    if model.kind == .playdate {
                        Divider().overlay(Theme.Color.appBorder)
                        privateRow(icon: .clock, text: "The exact time")
                    }
                    Divider().overlay(Theme.Color.appBorder)
                    privateRow(icon: .users, text: "Who's going, and the group chat")
                } }
                Text(
                    "You can change or cancel it any time. If you move the time or the \(model.isOnline ? "link" : "place"), "
                        + "everyone who's in is asked \u{201C}Still coming?\u{201D}"
                )
                .planFont(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            }
            .modifier(PlaceColumnGap(oneColumn: Spacing.s4 + Spacing.s1, twoColumns: 0))
            .placeColumn(.trailing, order: 1)
        }
        // The halves' reading order stays among themselves: what follows them (a failed post's words) is read after both.
        .modifier(PlaceSectionsReadTogether())
    }

    /// A business's plan: what only people who are in see (its note, who's going and the chat).
    private var businessPrivate: some View {
        PlanFormCard {
            let note = model.guestNote.trimmingCharacters(in: .whitespacesAndNewlines)
            if !note.isEmpty {
                privateRow(icon: .lock, text: "Your note: \u{201C}\(note)\u{201D}")
                Divider().overlay(Theme.Color.appBorder)
            }
            privateRow(icon: .users, text: "Who's going, and the group chat")
        }
    }

    private var neighborsCard: some View {
        VStack(alignment: .leading, spacing: 0) {
            areaMap
            VStack(alignment: .leading, spacing: Spacing.s2) {
                PlanTagRow {
                    PlanTypeTag(kind: model.kind, text: model.isBusiness ? nil : model.privacy.occasion?.text)
                    if model.isOnline { PlanOnlineChip() }
                }
                Text(model.effectiveTitle).planFont(.h3).foregroundStyle(Theme.Color.appText).fixedSize(horizontal: false, vertical: true)
                Text(whenLine)
                    .planFont(.small)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appTextSecondary)
                // A repeating plan (Plans step 2): "Every Tue and Thu until Feb 4".
                if let line = model.repeatLine { PlanRepeatLine(text: line, spoken: model.repeatSpoken) }
                HStack(spacing: 10) {
                    PlanAvatar(name: model.hostName, size: 30)
                    Text(model.hostName).fontWeight(.semibold).planFont(.small).foregroundStyle(Theme.Color.appText)
                    // As neighbors will see it on the card (board H7).
                    if model.verifiedAddress { PlanVerifiedLabel(text: "Verified") }
                    Text("· \(model.spots) \(model.kind == .playdate ? "families" : "spots")")
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appText)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, 14)
            .padding(.bottom, Spacing.s4)
        }
        .background(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).fill(Theme.Color.appSurface))
        .overlay(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var areaMap: some View {
        if let point = model.placePoint {
            let center = CLLocationCoordinate2D(latitude: point.latitude, longitude: point.longitude)
            Map(
                initialPosition: .region(MKCoordinateRegion(center: center, latitudinalMeters: 900, longitudinalMeters: 900)),
                interactionModes: []
            ) {
                // Neighbors see an area around the place, never the point.
                MapCircle(center: center, radius: model.kind == .playdate ? 500 : 250)
                    .foregroundStyle(model.kind.color.opacity(0.22))
            }
            .mapStyle(.standard(pointsOfInterest: .excludingAll))
            .frame(height: 120)
            .allowsHitTesting(false)
            // Beside the details form the place can change: the map opens on the new one.
            .id("\(point.latitude),\(point.longitude)")
        } else if model.isOnline {
            // No area to show for an online plan: the kind's tile with the video glyph (board Online).
            PlanOnlineHero(kind: model.kind, height: 120)
        }
    }

    /// "Sun, Oct 18 · 1:25–4:45 PM · Near Prune Hill"; a playdate shows its part of the day.
    private var whenLine: String {
        let when: String
        if model.kind == .playdate {
            let hour = Calendar.current.component(.hour, from: model.effectiveStart)
            let part: PlanDayPart = hour < 12 ? .morning : hour < 17 ? .afternoon : hour < 21 ? .evening : .night
            when = PlanFormat.dayPartPhrase(part, day: model.effectiveStart)
        } else {
            when = PlanFormat.when(start: model.effectiveStart, end: model.end)
        }
        return [when, model.isOnline ? PlanOnlineCopy.word : model.previewArea].compactMap { $0 }.joined(separator: " · ")
    }

    private func privateRow(icon: PantopusIcon, text: String) -> some View {
        HStack(spacing: Spacing.s3) {
            Icon(icon, size: 18, color: Theme.Color.appTextSecondary)
            Text(text)
                .planFont(.small)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 10)
        .frame(minHeight: 52)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - H8

struct PlanPostedScreen: View {
    let plan: PlanDetailDTO
    /// A private plan's preview asked for "Text a link" or "Email": the invite sheet opens over this screen.
    var opensInvite = false
    var samePeopleFrom: String?
    /// A private plan posted with people chosen: the invitations that didn't go (the server's words, or how many).
    var inviteProblem: String?
    let onSeePlan: () -> Void
    let onDone: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var dropped = false
    @State private var areaShown = false
    @State private var landed = 0
    @State private var showsInvite = false

    var body: some View {
        GeometryReader { geo in
            let stands = stands(in: geo.size)
            // One card however the page is held, over the map: a turn or a fold moves it, and what was opened from it (the
            // share window) stays open.
            ZStack(alignment: stands == .side ? .leading : .bottom) {
                backdrop(stands, in: geo.size)
                card(stands, in: geo.size)
            }
            .ignoresSafeArea(edges: stands == .sheet ? .bottom : [])
        }
        // The invite sheet's keyboard takes no room from the page under it: upright, the card would go to the side.
        .ignoresSafeArea(.keyboard, edges: WideLayout.isBigScreen ? .bottom : [])
        .sensoryFeedback(.success, trigger: landed)
        .onAppear(perform: drop)
        // The guidance card "Your plan is posted" follows on Plans once this closes, after the first plan.
        .onAppear { GuidanceCenter.shared.pend(.doneFirstPlan) }
        .task { if opensInvite || samePeopleFrom != nil, plan.card.invites?.canInvite == true { showsInvite = true } }
        .sheet(isPresented: $showsInvite) { PlanInviteSheet(card: plan.card, samePeopleFrom: samePeopleFrom) }
        .closesOnEscape("Done", enabled: !showsInvite, perform: onDone)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planPosted")
    }

    /// An online plan has no pin: the kind's tile with the video glyph instead (board Online). Nor does a plan with no
    /// point at all: nothing is drawn at 0, 0.
    private var hasNoPin: Bool {
        plan.card.isOnline || (plan.place?.coordinate == nil && plan.card.area.coordinate == nil)
    }

    /// Where the card stands over the map.
    private enum Stands {
        /// A phone's sheet, along the whole bottom edge.
        case sheet
        /// A big screen wider than tall: at the side where Plans has its list, clear of the iPhone Duo's fold.
        case side
        /// A big screen taller than wide: at the bottom, as wide as a bottom button makes it there.
        case bottom

        var width: CGFloat {
            switch self {
            case .sheet: .infinity
            case .side: SideBySideColumnWidth.nearby.ideal
            case .bottom: 592
            }
        }
    }

    private func stands(in size: CGSize) -> Stands {
        guard WideLayout.isBigScreen else { return .sheet }
        return size.width > size.height && SideBySideColumnWidth.nearby.fitsBeside(in: size.width) ? .side : .bottom
    }

    /// Behind the card. On a big screen it fills the page, and the pin drops in the middle of the map the card leaves free.
    @ViewBuilder private func backdrop(_ stands: Stands, in size: CGSize) -> some View {
        switch stands {
        case .sheet:
            if hasNoPin {
                PlanOnlineHero(kind: plan.card.kind, height: size.height * 0.47)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .background(plan.card.kind.tint.ignoresSafeArea())
            } else {
                // The middle of the map is under the sheet's edge: the pin drops above it.
                map(centeredSouthBy: 0.006)
            }
        case .side:
            ground.safeAreaPadding(.leading, Spacing.s5 + stands.width)
        case .bottom:
            // An unseen copy of the card keeps its room, so the pin is in its place from the start.
            ground.safeAreaInset(edge: .bottom, spacing: 0) { card(stands, in: size).hidden() }
        }
    }

    @ViewBuilder private var ground: some View {
        if hasNoPin {
            PlanOnlineHero(kind: plan.card.kind)
                .frame(maxHeight: .infinity)
                .background(plan.card.kind.tint.ignoresSafeArea())
        } else {
            map(centeredSouthBy: 0)
        }
    }

    /// A phone's sheet or, on a big screen, a card as tall as what it says.
    private func card(_ stands: Stands, in size: CGSize) -> some View {
        let isSheet = stands == .sheet
        let sheetHeight = isSheet ? max(size.height * 0.53, 420) : nil
        let low = isSheet ? 0 : Radii.xl3
        return Group {
            if WideLayout.mayBeBigScreen {
                // It scrolls only where the text is so large that the card is taller than the page.
                ScrollView { news(isSheet: isSheet).frame(minHeight: sheetHeight, alignment: .top) }
                    .scrollBounceBehavior(.basedOnSize)
                    .frame(maxHeight: isSheet ? nil : max(0, size.height - 2 * Spacing.s5))
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                news(isSheet: isSheet)
            }
        }
        .background(
            UnevenRoundedRectangle(
                topLeadingRadius: Radii.xl3,
                bottomLeadingRadius: low,
                bottomTrailingRadius: low,
                topTrailingRadius: Radii.xl3,
                style: .continuous
            )
            .fill(Theme.Color.appSurface)
            .shadow(color: .black.opacity(0.12), radius: 12, x: 0, y: isSheet ? -6 : 4)
            .ignoresSafeArea(edges: isSheet ? .bottom : [])
        )
        .frame(height: sheetHeight)
        .frame(maxWidth: stands.width)
        .padding(isSheet ? 0 : Spacing.s5)
    }

    private var point: CLLocationCoordinate2D {
        plan.place?.coordinate ?? plan.card.area.coordinate ?? CLLocationCoordinate2D(latitude: 0, longitude: 0)
    }

    private func map(centeredSouthBy south: Double) -> some View {
        Map(
            initialPosition: .region(MKCoordinateRegion(
                center: CLLocationCoordinate2D(latitude: point.latitude - south, longitude: point.longitude),
                latitudinalMeters: 2600,
                longitudinalMeters: 2600
            )),
            interactionModes: []
        ) {
            MapCircle(center: point, radius: plan.card.kind == .playdate ? 500 : 250)
                .foregroundStyle(plan.card.kind.color.opacity(areaShown ? 0.2 : 0))
            Annotation("", coordinate: point, anchor: .center) {
                PlanPinView(look: PlanPinLook(
                    kind: plan.card.kind,
                    // Find a date: "Your plan · Picking a date" until the host picks one.
                    tag: "Your plan · " + (plan.card.pickingText ?? PlanFormat.pinTag(
                        state: plan.card.state,
                        isFull: false,
                        startsAt: plan.card.startsAtDate,
                        dayPart: plan.card.dayPart
                    )),
                    isSelected: true,
                    badge: .hosting
                ))
                .offset(y: dropped ? 0 : -16)
                .opacity(dropped ? 1 : 0)
            }
            .annotationTitles(.hidden)
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        .accessibilityElement()
        .accessibilityLabel("Your plan's pin on the map")
    }

    /// That it is posted, inviting friends to it, and where to go from here.
    private func news(isSheet: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if isSheet {
                Capsule().fill(Theme.Color.appBorderStrong).frame(width: 36, height: 5).frame(maxWidth: .infinity).padding(.top, Spacing.s2)
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(plan.card.isPrivate || plan.card.isOnline ? "Your plan is posted" : "Your plan is on the map")
                    .planFont(.h2)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(plan.card.isPrivate
                    ? "Only the people you invite can see it. We'll tell you when they say they're in."
                    : plan.card.isOnline
                    ? "People nearby can see it in the list now. We'll tell you when someone asks to join."
                    : "People nearby can see it now. We'll tell you when someone asks to join.")
                    .planFont(.body)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                if let inviteProblem {
                    Text(inviteProblem)
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.warning)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("planInviteProblem")
                }
            }
            PlanCardBox(padding: Spacing.s4) {
                VStack(alignment: .leading, spacing: 10) {
                    let canInvite = plan.card.invites?.canInvite == true
                    HStack(spacing: Spacing.s3) {
                        RoundedRectangle(cornerRadius: 13, style: .continuous)
                            .fill(Theme.Color.primary100)
                            .frame(width: 44, height: 44)
                            .overlay(Icon(canInvite ? .userPlus : .link, size: 22, color: Theme.Color.primary700))
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Invite friends").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                            Text(inviteLine(canInvite: canInvite))
                                .planFont(.small)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    HStack(spacing: 10) {
                        if canInvite {
                            Button { showsInvite = true } label: {
                                PlanButtonLabel(title: "Invite", icon: .userPlus, kind: .secondary)
                            }
                            .planButton(.secondary, size: .small)
                            .accessibilityIdentifier("planPostedInvite")
                        }
                        // A private plan is shared by invitation only (Plans step 1).
                        if !plan.card.isPrivate, let url = plan.card.shareUrl.flatMap(URL.init(string:)) {
                            ShareLink(item: url, message: Text(plan.card.title)) {
                                PlanButtonLabel(title: "Share link", icon: .share, kind: .secondary)
                            }
                            .planButton(.secondary, size: .small)
                            .accessibilityIdentifier("planPostedShare")
                        }
                    }
                }
            }
            Button("See your plan", action: onSeePlan)
                .planButton(.primary)
                .accessibilityIdentifier("planPostedSee")
            Button("Done", action: onDone)
                .planButton(.text, size: .extraSmall)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("planPostedDone")
            if isSheet { Spacer(minLength: 0) }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, isSheet ? 0 : Spacing.s4)
        .padding(.bottom, isSheet ? Spacing.s6 : Spacing.s4)
    }

    /// What inviting does: people invited are in when they say yes; the open link shows the card and the area.
    private func inviteLine(canInvite: Bool) -> String {
        if canInvite {
            return plan.card.placeKind == .home
                ? "People you invite are in when they say yes, and see your address then."
                : "People you invite are in as soon as they say yes."
        }
        return plan.card.placeKind == .home
            ? "They see the plan's card, never your address."
            : "They see the plan's card and its area."
    }

    /// Board P3 "Post a plan": the pin drops 16 pt in 220 ms with a small
    /// bounce, then its area fades in; a crossfade under Reduce Motion.
    private func drop() {
        if reduceMotion {
            withAnimation(.easeInOut(duration: 0.15)) {
                dropped = true
                areaShown = true
            }
            landed += 1
            return
        }
        withAnimation(.spring(response: 0.22, dampingFraction: 0.6)) { dropped = true }
        withAnimation(.easeOut(duration: 0.2).delay(0.22)) { areaShown = true }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(220))
            landed += 1
        }
    }
}
