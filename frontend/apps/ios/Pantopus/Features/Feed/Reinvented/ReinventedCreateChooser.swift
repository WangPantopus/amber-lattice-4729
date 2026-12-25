//
//  ReinventedCreateChooser.swift
//  Pantopus
//
//  The new Pulse's + asks first (the founder, 2026-11-29): a Moment, which disappears in 24 hours, or a Post, which
//  stays until its author deletes it. Each choice says how long it lasts before anything opens. Moment opens the Studio
//  and Post opens today's Pulse composer, exactly as the Studio's "Moment · 24h | Post · stays" switch does
//  (`ReinventedCreateSwitch`). The web's + asks the same, in the same words (`CreateChooser.tsx`).
//
//  What was picked opens only once the sheet has gone (`onDismiss`): the Studio is a full-screen cover on the Pulse
//  tab's root and the composer a push on its stack, and neither may start while the sheet is still on its way down.
//
//  On a big screen it hangs from the button it was asked at, the + or "Post here", with the list and the map in view
//  round it. With ⌘N, or half folded (the system keeps a sheet to one half of the Duo, off its fold), it is the sheet.
//
//  Navigation & UX Simplification (lead's ruling, 2026-12-20, BRIEF 9): below Moment and Post, kept exactly, the
//  chooser also offers "Start a Plan" (while `plans` is on), "Send a card" (founder, 2026-12-23), "Find help or quotes"
//  and, for a person with a business, "Posting for <Business>? Switch to Business →": what "Create or ask" offers on
//  Today, so the new Pulse needs no second +. Those open as Create or ask's tiles do (`RootTabModel.createRequest`).
//

import SwiftUI

/// The two things the new Pulse's + makes, in the words the chooser shows.
enum ReinventedCreateKind: String, CaseIterable, Identifiable {
    case moment
    case post

    var id: String {
        rawValue
    }

    var icon: PantopusIcon {
        self == .moment ? .hourglass : .pin
    }

    var title: String {
        self == .moment ? "Moment" : "Post"
    }

    /// How long it lasts: the line that tells the two apart.
    var lasts: String {
        self == .moment ? "Disappears in 24 hours" : "Stays until you delete it"
    }

    var detail: String {
        switch self {
        case .moment:
            "A quick photo, video or note. You can make it 1, 6 or 48 hours instead. "
                + "Afterwards it's kept in My Atlas, just for you."
        case .post:
            "Up to 9 photos and videos, a title and room to write. "
                + "A Question, Heads-up, Event, Deal or Lost and found closes once it's done."
        }
    }
}

/// The chooser's sheet, on the new Pulse (`ReinventedPulseView`), where its + is.
struct ReinventedCreateChoiceSheet: ViewModifier {
    private let create = ReinventedCreateSwitch.shared
    /// The Duo's fold while it is half folded.
    @State private var fold: CGRect?

    func body(content: Content) -> some View {
        let hangs = WideLayout.isBigScreen && fold == nil
        content
            .environment(\.createQuestionHangs, hangs)
            .modifier(ReinventedCreateQuestion(place: .sheet) { $0.button == nil || !hangs })
            .readsActiveFold($fold)
            // ⌘N asks what + asks. ⌘F stays with Filters (`ReinventedPulseFilters`).
            .offersKeys(create: AppCommandAction(title: "New Moment or Post") { create.ask() })
    }
}

private extension EnvironmentValues {
    /// What + asks hangs from the button it was asked at.
    @Entry var createQuestionHangs = false
}

extension View {
    /// Goes on a button of the new Pulse that asks what + asks (`ReinventedCreateSwitch.ask(at:)`): on a big screen the
    /// question hangs from it.
    func holdsCreateQuestion(askedAt button: UUID) -> some View {
        background {
            if WideLayout.mayBeBigScreen { ReinventedCreateQuestionHook(button: button) }
        }
    }
}

private struct ReinventedCreateQuestionHook: View {
    let button: UUID
    @Environment(\.createQuestionHangs) private var hangs

    var body: some View {
        Color.clear
            .modifier(ReinventedCreateQuestion(place: .button) { hangs && $0.button == button })
            // The list was put away, or the window changed its layout: the question goes on as the sheet.
            .onDisappear {
                let create = ReinventedCreateSwitch.shared
                if create.choosing?.button == button { create.choosing?.button = nil }
            }
    }
}

/// The question in one of its two places, and what was picked in it.
private struct ReinventedCreateQuestion: ViewModifier {
    enum Place {
        case button
        case sheet
    }

    let place: Place
    /// It is this place's to show.
    let isHere: (ReinventedCreateSwitch.Asking) -> Bool
    @State private var create = ReinventedCreateSwitch.shared
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?
    @Environment(\.appSceneID) private var sceneID

    func body(content: Content) -> some View {
        switch place {
        case .button:
            content.popover(item: asked) { _ in
                chooser
                    .frame(idealWidth: 400)
                    .presentationBackground(Theme.Color.appBg)
                    // Gone, as the sheet's `onDismiss`.
                    .onDisappear(perform: openPicked)
            }
        case .sheet:
            content.sheet(item: asked, onDismiss: openPicked) { _ in chooser }
        }
    }

    private var asked: Binding<ReinventedCreateSwitch.Asking?> {
        let asked = AppScenes.shared.oneWindow($create.choosing, "pulse.create", in: sceneID)
        return Binding(
            get: { asked.wrappedValue.flatMap { isHere($0) ? $0 : nil } },
            set: { now in if now == nil, let shown = asked.wrappedValue, isHere(shown) { asked.wrappedValue = nil } }
        )
    }

    private var chooser: some View {
        ReinventedCreateChooser(more: moreRows, onMore: { create.choose($0) }, onChoose: { create.choose($0) })
    }

    /// Start a Plan (plans on), Send a card (while there are any), Post a task (Open Gigs on), Find help or quotes, and the owner line.
    private var moreRows: [CreateOrAskTile] {
        var rows: [CreateOrAskTile] = PlansFlags.shared.plans ? [.plan] : []
        if HolidayCardDoors.shared.sheet != nil { rows.append(.card) }
        if LaunchFeatures.openGigs { rows.append(.task) }
        rows.append(.help)
        if let business = rootTabs?.ownerBusiness { rows.append(.business(id: business.id, name: business.title)) }
        return rows
    }

    private func openPicked() {
        if let tile = create.openChosen() { rootTabs?.createRequest = tile }
    }
}

/// "What would you like to share?": Moment or Post, each with how long it lasts and what it holds.
struct ReinventedCreateChooser: View {
    /// The rows below Moment and Post (lead, BRIEF 9); none leaves the chooser as it was.
    var more: [CreateOrAskTile] = []
    var onMore: (CreateOrAskTile) -> Void = { _ in }
    let onChoose: (ReinventedCreateKind) -> Void

    /// The sheet is as tall as what it says.
    @State private var height: CGFloat = 400

    var body: some View {
        Group {
            if WideLayout.isBigScreen {
                // On one half of the Duo, or at the largest text sizes, there can be less room than it needs.
                ViewThatFits(in: .vertical) {
                    choices
                    ScrollView { choices }
                }
                .frame(maxHeight: .infinity, alignment: .top)
            } else {
                ScrollView { choices }
                    .scrollBounceBehavior(.basedOnSize)
            }
        }
        .background(Theme.Color.appBg)
        .presentationDetentsFittingContentOnIPad([.height(height)], dragIndicator: .visible)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reinventedCreate.chooser")
    }

    /// Everything it offers; it scrolls where a phone is shorter than that.
    private var choices: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            Text("What would you like to share?")
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            ForEach(ReinventedCreateKind.allCases) { kind in
                choice(kind)
            }
            ForEach(more, id: \.self) { tile in
                moreRow(tile)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s6)
        .padding(.bottom, Spacing.s4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }

    /// A row below Moment and Post, in the same style: Start a Plan, Send a card, Post a task, Find help or quotes, or
    /// the owner line.
    /// What a row below Moment and Post says.
    private struct MoreWords {
        let icon: PantopusIcon
        let title: String
        let line: String
        let identifier: String
    }

    private static func words(_ tile: CreateOrAskTile) -> MoreWords {
        switch tile {
        case .plan:
            MoreWords(icon: .calendarPlus, title: "Start a Plan", line: "Invite people to a dinner, game or event", identifier: "plan")
        case .card:
            MoreWords(icon: .mail, title: "Send a card", line: "A birthday, a thank-you, or your own words", identifier: "card")
        case .task:
            MoreWords(icon: .briefcase, title: "Post a task", line: "Say what you need and get offers", identifier: "task")
        case .help:
            MoreWords(
                icon: .sparkles,
                title: "Find help or quotes",
                line: DispatchFlags.shared.isOn ? "Ask Pantopus to match local pros or helpers" : "Find a local pro or business",
                identifier: "help"
            )
        case let .business(_, name):
            MoreWords(icon: .store, title: "Posting for \(name)?", line: "Switch to Business \u{2192}", identifier: "business")
        case .post, .moment:
            MoreWords(icon: .plus, title: "", line: "", identifier: "")
        }
    }

    private func moreRow(_ tile: CreateOrAskTile) -> some View {
        let words = Self.words(tile)
        let (icon, title, line, identifier) = (words.icon, words.title, words.line, words.identifier)
        return Button { onMore(tile) } label: {
            HStack(alignment: .center, spacing: Spacing.s3) {
                Icon(icon, size: 20, color: tile.isBusiness ? Theme.Color.business : Theme.Color.primaryInk)
                    .frame(width: 44, height: 44)
                    .background(tile.isBusiness ? Theme.Color.businessBg : Theme.Color.primary50)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 3) {
                    Text(title)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(line)
                        .font(.system(size: 13))
                        .foregroundStyle(tile.isBusiness ? Theme.Color.business : Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
            }
            .padding(Spacing.s3)
            .background(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).fill(Theme.Color.appSurface))
            .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorder, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("reinventedCreate.more.\(identifier)")
    }

    private func choice(_ kind: ReinventedCreateKind) -> some View {
        let moment = kind == .moment
        return Button { onChoose(kind) } label: {
            HStack(alignment: .top, spacing: Spacing.s3) {
                Icon(kind.icon, size: 22, color: moment ? Theme.Color.warning : Theme.Color.primaryInk)
                    .frame(width: 44, height: 44)
                    .background(moment ? Theme.Color.warningBg : Theme.Color.primary50)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
                VStack(alignment: .leading, spacing: 3) {
                    Text(kind.title)
                        .font(.system(size: 17, weight: .bold))
                        .foregroundStyle(Theme.Color.appText)
                    Text(kind.lasts)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(moment ? Theme.Color.warning : Theme.Color.primaryInk)
                    Text(kind.detail)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
                Icon(.chevronRight, size: 16, color: Theme.Color.appTextMuted)
                    .frame(height: 44)
            }
            .padding(Spacing.s3)
            .background(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .fill(Theme.Color.appSurface)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.appBorder, lineWidth: 1)
            )
            .contentShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .pointerCardHover(cornerRadius: Radii.lg)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(kind.title). \(kind.lasts).")
        .accessibilityHint(kind.detail)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("reinventedCreate.choose.\(kind.rawValue)")
    }
}
