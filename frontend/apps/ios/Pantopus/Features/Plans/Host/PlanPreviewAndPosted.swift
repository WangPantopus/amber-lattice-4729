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
                    PlanPreviewPanel(model: model)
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
            .readableColumnWidens(from: PlaceColumnsSplit.minimumScreenWidth)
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

    var body: some View {
        // One column in a phone's width and beside the details form; the two halves side by side where both fit (the
        // preview step on a wide screen).
        PlaceColumns {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                Text.planOverline(model.isBusiness ? "What guests see" : "What others see")
                if model.isBusiness { PlanBusinessPreviewCard(model: model) } else { neighborsCard }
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
        .accessibilityElement(children: .contain)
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

/// The plan's preview beside the details form on a big screen, following what is typed: what others see and what
/// people who are in also see (board H7's panel), or, for a private plan, what the people the host invites see, as the
/// Preview step shows it.
struct PlanDetailsPreviewColumn: View {
    let model: PlanComposerModel

    /// A plan card as the list shows it.
    static let width: CGFloat = 400
    /// The form's width beside it: a phone's form, a little roomier.
    static let formWidth: CGFloat = 600

    var body: some View {
        ScrollView {
            Group {
                if model.isPrivate {
                    VStack(alignment: .leading, spacing: Spacing.s4) {
                        Text.planOverline("What the people you invite see")
                        PlanPrivatePreviewCard(model: model)
                    }
                } else {
                    PlanPreviewPanel(model: model)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s3)
            .padding(.bottom, Spacing.s6)
        }
        .frame(width: Self.width)
        .background(Theme.Color.appSurfaceSunken)
        .overlay(alignment: .leading) { Divider().overlay(Theme.Color.appBorder) }
        // The area's name ("Near Camas") for the picked place, as the preview step reads it.
        .task(id: model.placePoint.map { "\($0.latitude),\($0.longitude)" }) { await model.loadPreviewArea() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planDetailsPreview")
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
            ZStack(alignment: .bottom) {
                if plan.card.isOnline || (plan.place?.coordinate == nil && plan.card.area.coordinate == nil) {
                    // An online plan has no pin: the kind's tile with the video glyph above the sheet (board Online).
                    // Nor does a plan with no point at all: nothing is drawn at 0, 0.
                    PlanOnlineHero(kind: plan.card.kind, height: geo.size.height * 0.47)
                        .frame(maxHeight: .infinity, alignment: .top)
                        .background(plan.card.kind.tint.ignoresSafeArea())
                } else {
                    map
                }
                sheet
                    .frame(height: max(geo.size.height * 0.53, 420))
                    // In the reading column on a big screen, over the whole map; a phone's screen is narrower. Half
                    // folded like a book, the iPhone Duo's larger side beside the fold, so its buttons keep off it.
                    .readableWidth()
                    .besideFold()
            }
            .ignoresSafeArea(edges: .bottom)
        }
        .sensoryFeedback(.success, trigger: landed)
        .onAppear(perform: drop)
        // The guidance card "Your plan is posted" follows on Plans once this closes, after the first plan.
        .onAppear { GuidanceCenter.shared.pend(.doneFirstPlan) }
        .task { if opensInvite || samePeopleFrom != nil, plan.card.invites?.canInvite == true { showsInvite = true } }
        .sheet(isPresented: $showsInvite) { PlanInviteSheet(card: plan.card, samePeopleFrom: samePeopleFrom) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planPosted")
    }

    private var point: CLLocationCoordinate2D {
        plan.place?.coordinate ?? plan.card.area.coordinate ?? CLLocationCoordinate2D(latitude: 0, longitude: 0)
    }

    private var map: some View {
        Map(
            initialPosition: .region(MKCoordinateRegion(
                center: CLLocationCoordinate2D(latitude: point.latitude - 0.006, longitude: point.longitude),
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

    private var sheet: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            Capsule().fill(Theme.Color.appBorderStrong).frame(width: 36, height: 5).frame(maxWidth: .infinity).padding(.top, Spacing.s2)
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
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s6)
        .background(
            UnevenRoundedRectangle(topLeadingRadius: Radii.xl3, topTrailingRadius: Radii.xl3, style: .continuous)
                .fill(Theme.Color.appSurface)
                .shadow(color: .black.opacity(0.12), radius: 12, x: 0, y: -6)
                .ignoresSafeArea(edges: .bottom)
        )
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
