//
//  PlanComposerRoot.swift
//  Pantopus
//
//  Hosting, start to finish: H1 pick a type, H2 to H5 the details, H6 the
//  place, H7 the preview, H8 posted. Presented over Nearby; it ends on the
//  plan ("See your plan") or back on the map ("Done").
//

import SwiftUI

enum PlanComposerStep: Hashable {
    case details
    case preview
    /// Plans step 2: how it repeats, from the Details form's Repeats row.
    case repeats
    /// Plans for the holidays H2: the bring list, from "Add to this plan".
    case bringList
    /// Plans for the holidays B1: a business's deal, after the details (board 09).
    case deal
}

struct PlanComposerRoot: View {
    @State private var model: PlanComposerModel
    @State private var path: [PlanComposerStep] = []
    /// A kind was picked, so there may be a filled-in details page behind "What are you planning?".
    @State private var hasPicked = false
    /// "Discard this plan?" is up: the form was closed with something of the host's own in it.
    @State private var asksToDiscard = false
    @State private var flags = PlansFlags.shared
    /// The posted plan's id to open, or nil to go back to the map.
    let onFinish: (String?) -> Void

    /// `isPrivate`: the empty state's "Plan with people you know" opens on "Only people I invite" (board Main).
    init(start: PlansHostStart?, isPrivate: Bool = false, onFinish: @escaping (String?) -> Void) {
        let model = PlanComposerModel(start: start)
        if isPrivate { model.privacy.audience = .invited }
        _model = State(initialValue: model)
        // "Host again" (A5) opens on the preview of the same plan next week.
        _path = State(initialValue: start?.again != nil ? [.preview] : [])
        self.onFinish = onFinish
        startsAtDetails = start != nil && start?.fromMoment == nil && start?.agreed == nil
        samePeopleFrom = start?.samePeopleFrom
    }

    private let startsAtDetails: Bool
    /// Board 29: the past plan whose people the posted plan's invite sheet opens on.
    private let samePeopleFrom: String?

    var body: some View {
        Group {
            if let posted = model.posted, posted.card.isBusiness {
                // Posted as a business (board B3): bring your regulars.
                PlanBusinessPostedScreen(plan: posted, onSeePlan: { onFinish(posted.id) }, onDone: { onFinish(nil) })
                    .readableColumn()
            } else if let posted = model.posted {
                PlanPostedScreen(
                    plan: posted,
                    opensInvite: model.privacy.opensInviteSheet,
                    samePeopleFrom: samePeopleFrom,
                    inviteProblem: model.privacy.inviteProblem,
                    onSeePlan: { onFinish(posted.id) },
                    onDone: { onFinish(nil) }
                )
            } else {
                NavigationStack(path: $path) {
                    Group {
                        if startsAtDetails {
                            // The type is already chosen (F4, "Host again"): still step 2 of 3, as the boards and Android count.
                            PlanDetailsForm(
                                model: model,
                                step: "2 of \(model.stepCount)",
                                onBack: { close() },
                                onPreview: { afterDetails() },
                                onRepeats: { path.append(.repeats) },
                                onBringList: { path.append(.bringList) }
                            )
                        } else {
                            PlanTypePicker(
                                showsPlaydates: flags.playdates,
                                showsNewer: flags.kinds,
                                model: model,
                                escapeCloses: !hasPicked,
                                onClose: { close() },
                                onPick: { kind in
                                    hasPicked = true
                                    // Anyone on Pantopus may host a playdate (founder decision, November 7).
                                    model.privacy.occasion = nil
                                    model.startingAfresh { model.choose(kind) }
                                    path.append(.details)
                                },
                                onPickOccasion: { occasion in
                                    hasPicked = true
                                    // The one already being filled in opens as it was left.
                                    if !model.hasOwnInput || model.privacy.occasion?.key != occasion.key {
                                        model.startingAfresh { model.start(from: occasion) }
                                    }
                                    path.append(.details)
                                }
                            )
                        }
                    }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .swipesBackFromEdge()
                    .navigationDestination(for: PlanComposerStep.self) { step in
                        switch step {
                        case .details:
                            PlanDetailsForm(
                                model: model,
                                step: "2 of \(model.stepCount)",
                                onBack: { path.removeLast() },
                                onPreview: { afterDetails() },
                                onRepeats: { path.append(.repeats) },
                                onBringList: { path.append(.bringList) }
                            )
                            .readableColumn()
                            .toolbar(.hidden, for: .navigationBar)
                        case .bringList:
                            if let bring = model.privacy.bring {
                                PlanBringListScreen(editor: bring, onDone: { path.removeLast() }, onBack: { path.removeLast() })
                                    .readableColumn()
                            }
                        case .deal:
                            PlanDealStepScreen(model: model, step: "3 of 4", onBack: { path.removeLast() }, onPreview: { openPreview() })
                                .readableColumn()
                                .toolbar(.hidden, for: .navigationBar)
                        case .repeats:
                            PlanRepeatsScreen(
                                draft: model.repeating,
                                start: model.effectiveStart,
                                end: model.end,
                                noun: PlanRepeatCopy.noun(kind: model.kind, walkKind: model.walkKind, details: model.details)
                            ) { path.removeLast() }
                                .readableColumn()
                        case .preview:
                            Group {
                                if model.isPrivate {
                                    PlanPrivatePreviewScreen(model: model, step: "3 of 3") { path.removeLast() }
                                } else {
                                    PlanPreviewScreen(model: model, step: "\(model.stepCount) of \(model.stepCount)") { path.removeLast() }
                                }
                            }
                            .readableColumn()
                            .toolbar(.hidden, for: .navigationBar)
                        }
                    }
                }
            }
        }
        .task {
            await model.load()
            // The places around the host start loading now, so H6 usually opens on a full list.
            await PlanPlacesWarmup.start(home: model.home)
        }
        .asksBeforeDiscardingPlan(isPresented: $asksToDiscard) { onFinish(nil) }
    }

    /// Leaves the form; asks first when something the host filled in would be lost.
    private func close() {
        if model.hasOwnInput { asksToDiscard = true } else { onFinish(nil) }
    }

    /// A business that may carry a deal goes to "A deal for this plan" first (board 09); everyone else to H7.
    private func afterDetails() {
        if model.offersDeal { path.append(.deal) } else { openPreview() }
    }

    /// H7 opens without the last attempt's refusal (as on Android): the host may have fixed it.
    private func openPreview() {
        model.postError = nil
        path.append(.preview)
    }
}

// MARK: - H1

struct PlanTypePicker: View {
    let showsPlaydates: Bool
    /// Plans step 4: the four newer kinds (board Type), with `plans_kinds` on.
    var showsNewer = false
    /// The draft: "Host as" (Plans with businesses, board B1) reads and sets its business.
    var model: PlanComposerModel?
    /// False once a kind was picked: closing drops what was typed on the page after this one, so Esc doesn't.
    var escapeCloses = true
    let onClose: () -> Void
    let onPick: (PlanKind) -> Void
    /// Plans for the holidays (board 2): an occasion from "Coming up".
    var onPickOccasion: ((PlanOccasionDTO) -> Void)?

    @Environment(\.dynamicTypeSize) private var typeSize
    /// "Coming up": the server's occasions in season; empty when there are none or the call failed.
    @State private var occasions: [PlanOccasionDTO] = []
    /// The kinds grid's width, for how many cards go across, and the open Duo's fold where it runs down the grid.
    @State private var gridWidth: CGFloat = 0
    @State private var gridHinge: PlaceHinge?

    var body: some View {
        VStack(spacing: 0) {
            PlanNavBar(
                title: "Host a plan",
                leading: .close,
                trailing: "1 of \(model?.stepCount ?? 3)",
                escapeCloses: escapeCloses,
                onLeading: onClose
            )
            ScrollView {
                // On a big screen the two shorter ways to start (who hosts, what is coming up) stand beside the kinds.
                PlanPageSections(onlyGrid: !hasOtherStarts) {
                    Group {
                        if let model, asksWhoHosts { PlanHostAsSection(model: model) }
                        question
                        if !shownOccasions.isEmpty, let onPickOccasion {
                            PlanComingUpSection(occasions: shownOccasions, onPick: onPickOccasion)
                        }
                    }
                    .planPageSection(.leading, order: 0, spacing: Spacing.s5)
                    everyKind
                        .planPageSection(hasOtherStarts ? .trailing : .leading, order: 1, spacing: Spacing.s5)
                }
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s3)
                .padding(.bottom, Spacing.s6)
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planTypePicker")
        .task(id: business?.id) {
            // A business posts its own kinds; occasions are for a person's plans.
            guard business == nil, onPickOccasion != nil else { return occasions = [] }
            let reply: PlanOccasionsResponse? = try? await APIClient.shared.request(PlansEndpoints.occasions())
            occasions = reply?.occasions ?? []
        }
    }

    private var question: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("What are you planning?")
                .planFont(.h1)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Text("Pick one. You can change the details next.")
                .planFont(.body)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .besideFold()
    }

    @ViewBuilder private var everyKind: some View {
        if !shownOccasions.isEmpty { Text.planOverline("Or any kind of plan").padding(.bottom, -Spacing.s3) }
        LazyVGrid(columns: columns, spacing: Spacing.s3) {
            ForEach(kinds.filter { $0 != .somethingElse }) { kind in card(kind) }
        }
        // Beside the fold its columns are fixed: the page's room is measured, not theirs.
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { gridWidth = $0 }
        .readsPlaceHinge($gridHinge)
        if kinds.contains(.somethingElse) { PlanSomethingElseRow { onPick(.somethingElse) }.besideFold() }
        Text(business == nil
            ? "Plans are free and for adults. Kids come with a parent."
            : "These are the five kinds of plan people host. Yours keeps the same color and pin.")
            .planFont(.small)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .besideFold()
    }

    private var asksWhoHosts: Bool {
        model.map { !$0.hostAsOptions.isEmpty && $0.fromMoment == nil && $0.fromAgreed == nil } ?? false
    }

    private var hasOtherStarts: Bool {
        asksWhoHosts || !shownOccasions.isEmpty
    }

    /// The occasions whose kind this host can post.
    private var shownOccasions: [PlanOccasionDTO] {
        guard business == nil else { return [] }
        return occasions.filter { kinds.contains($0.kind) }
    }

    private var kinds: [PlanKind] {
        // A business posts only the kinds the server lists for it (kids' plans have their own switch).
        if let business { return PlanKind.displayOrder.filter { business.kind($0) != nil } }
        return PlanKind.typeOrder(withNewer: showsNewer).filter { $0 != .playdate || showsPlaydates }
    }

    private var business: PlanHostAsBusinessDTO? {
        model?.hostAs
    }

    /// As many as fit at 160 pt but never fewer than two, so every phone keeps its two (a 320 pt screen with Display
    /// Zoom included); three or four on the open iPhone Duo and an iPad. One at the largest text sizes.
    private var columns: [GridItem] {
        guard !typeSize.isAccessibilitySize else { return [GridItem(.flexible())] }
        if let fold = gridHinge, gridWidth > fold.maxX {
            // Across the open Duo: as many cards each side of the fold as fit, none on it. The sides aren't equally wide.
            var across = cards(in: fold.minX)
            across[across.count - 1].spacing = fold.maxX - fold.minX
            return across + cards(in: gridWidth - fold.maxX)
        }
        let across = max(2, fits(in: gridWidth))
        return Array(repeating: GridItem(.flexible(), spacing: Spacing.s3), count: across)
    }

    /// The columns that fill one side of the fold.
    private func cards(in side: CGFloat) -> [GridItem] {
        let count = max(1, fits(in: side))
        let width = (side - Spacing.s3 * CGFloat(count - 1)) / CGFloat(count)
        return Array(repeating: GridItem(.fixed(max(0, width)), spacing: Spacing.s3), count: count)
    }

    private func fits(in width: CGFloat) -> Int {
        Int((width + Spacing.s3) / (160 + Spacing.s3))
    }

    private func card(_ kind: PlanKind) -> some View {
        Button { onPick(kind) } label: {
            VStack(alignment: .leading, spacing: 10) {
                // A newer kind's "New" sits on the tile's row, so it never shares a line with the name.
                HStack(alignment: .top) {
                    PlanTile(kind: kind, size: 52, glyph: 28)
                    Spacer(minLength: 0)
                    if kind.isNewer { PlanNewTag() }
                }
                Text(business?.kind(kind)?.name ?? kind.title).planFont(.h4).foregroundStyle(Theme.Color.appText)
                Text(business == nil ? Self.blurb(kind) : Self.businessBlurb(kind))
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                if kind == .playdate, business == nil {
                    HStack(spacing: Spacing.s2) {
                        Icon(.shieldCheck, size: 14, color: Theme.Color.appTextSecondary)
                        Text("You approve each family")
                            .planFont(.footnote)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(Spacing.s4)
            .frame(maxWidth: .infinity, minHeight: 168, alignment: .topLeading)
            .background(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).fill(Theme.Color.appSurface))
            .overlay(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.xl2)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("planType.\(kind.rawValue)")
    }

    /// What each kind is for a business (board B1).
    static func businessBlurb(_ kind: PlanKind) -> String {
        switch kind {
        case .watchParty: "A game on your screens"
        case .playdate: "A class, open play, story time"
        case .pickupGame: "A clinic, open play, league night"
        case .walkCoffee: "A meetup, a tasting, a group walk"
        case .studyGroup: "Tutoring, test prep, a workshop"
        case .foodDrinks, .gameNight, .outdoors, .somethingElse: PlanKindsMore.blurb(kind)
        }
    }

    static func blurb(_ kind: PlanKind) -> String {
        switch kind {
        case .watchParty: "Watch a game together, at home or out"
        case .playdate: "Kids play, parents meet"
        case .pickupGame: "Need players, now or later"
        case .walkCoffee: "Walks, dog walks, coffee"
        case .studyGroup: "Study together at a library or café"
        case .foodDrinks, .gameNight, .outdoors, .somethingElse: PlanKindsMore.blurb(kind)
        }
    }
}
