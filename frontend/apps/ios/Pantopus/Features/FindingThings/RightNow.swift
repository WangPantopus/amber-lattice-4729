//
//  RightNow.swift
//  Pantopus
//
//  An idea where it shows by itself (`docs/product/autopilot-v2/11-finding-things-contract.md`, sections 6 and 7): on
//  Today while nothing needs the person, until "Not today"; and one pick on Around you, where anything but an idea means
//  no card at all. A pick that comes while the news is being read goes below the first stories, so nothing moves under a
//  finger.
//

import SwiftUI

/// "Not today": ideas on Today stay away until midnight. Only the day is kept, per account, on this phone.
enum IdeaNotToday {
    static func wasSaid(by account: String?) -> Bool {
        guard let account else { return false }
        return UserDefaults.standard.string(forKey: key(account)) == day()
    }

    static func say(by account: String?) {
        guard let account else { return }
        UserDefaults.standard.set(day(), forKey: key(account))
    }

    private static func key(_ account: String) -> String {
        "pantopus.ideas.notToday.\(account)"
    }

    private static func day() -> String {
        SkyNote.dayKey(Date(), calendar: .autoupdatingCurrent)
    }
}

extension RightNowIdea {
    /// The server's idea as the card shows it. `no`: "Not today" or "Another idea".
    @MainActor
    init(_ idea: IdeaDTO, no: String?) {
        self.init(
            id: idea.id,
            look: .idea(idea.look),
            title: idea.title,
            lines: [idea.line].compactMap(\.self) + (idea.facts ?? []).prefix(3),
            yes: IdeaActs.shown(idea.actions).first?.label,
            no: no,
            source: idea.source,
            maps: IdeaActs.shown(idea.actions).first?.mapsPlace
        )
    }
}

/// On Today, in the place of "You're all set".
struct TodayIdeaCard: View {
    let idea: IdeaDTO
    let onNotToday: () -> Void
    @Environment(PagesOver.self) private var pages: PagesOver?
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(\.openURL) private var openURL

    var body: some View {
        let opener = IdeaOpener(tabs: tabs, openURL: openURL, pages: pages)
        RightNowCard(
            idea: RightNowIdea(idea, no: IdeaSentences.notToday),
            heading: IdeaSentences.rightNow,
            topSpace: 0,
            onOpen: idea.link.map { link in { PagesOver.open(link, over: pages, tabs: tabs) } },
            onYes: { if let action = IdeaActs.shown(idea.actions).first { opener.run(action) } },
            onNo: onNotToday
        )
    }
}

/// The one pick on Around you, and where it stands.
@Observable
@MainActor
final class AroundPick {
    enum Place {
        /// Over the news.
        case over
        /// Below the first stories: it came while someone was reading.
        case below
    }

    /// The news has been in sight this long: someone is reading.
    private static let reading: TimeInterval = 0.5

    let model = OneIdeaModel(isCard: true)
    private(set) var place: Place?
    @ObservationIgnored private var since: Date?

    /// Around you came into sight or left it. The answer is kept meanwhile; opened again, it leads.
    func shows(_ showing: Bool) {
        if showing {
            if since == nil { since = Date() }
            model.appear()
        } else {
            since = nil
            if place != nil { place = .over }
        }
    }

    /// Where it goes is settled when it comes, and once.
    func settle(hasIdea: Bool) {
        guard hasIdea else {
            place = nil
            return
        }
        guard place == nil else { return }
        place = since.map { Date().timeIntervalSince($0) > Self.reading } ?? false ? .below : .over
    }
}

struct AroundPickCard: View {
    let pick: AroundPick
    @Environment(PagesOver.self) private var pages: PagesOver?
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(\.openURL) private var openURL

    var body: some View {
        if let idea = pick.model.idea {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                RightNowCard(
                    idea: RightNowIdea(idea, no: pick.model.canAskAnother ? IdeaSentences.another : nil),
                    heading: IdeaSentences.rightNow,
                    topSpace: 0,
                    onOpen: idea.link.map { link in { PagesOver.open(link, over: pages, tabs: tabs) } },
                    onYes: {
                        guard let action = IdeaActs.shown(idea.actions).first else { return }
                        IdeaOpener(tabs: tabs, openURL: openURL, pages: pages).run(action)
                    },
                    onNo: { pick.model.another() }
                )
                if pick.model.isSlow {
                    IdeaLooking { pick.model.stop() }
                } else if let trouble = pick.model.trouble {
                    IdeaTroubleLine(trouble: trouble)
                }
            }
            .padding(.horizontal, Spacing.s4)
        }
    }
}

/// Keeps the pick: asked for when Around you comes into sight and the app comes back, never while either switch is off.
struct PicksAround: ViewModifier {
    let pick: AroundPick
    let showsAround: Bool
    let account: String?
    /// The home or place Today shows: another one needs another pick.
    let place: String?
    @Environment(\.scenePhase) private var scenePhase

    private var showing: Bool {
        showsAround && FindingThingsFlags.shared.isOn
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: showing, initial: true) { _, showing in pick.shows(showing) }
            .onChange(of: pick.model.idea != nil, initial: true) { _, has in pick.settle(hasIdea: has) }
            .onChange(of: scenePhase) { _, phase in
                guard phase == .active else { return }
                pick.model.watchTime()
                if showing { pick.model.appear() }
            }
            .onChange(of: "\(account ?? "")|\(place ?? "")") { _, _ in
                pick.model.close()
                if showing { pick.model.appear() }
            }
            .onChange(of: FindingThingsFlags.shared.isOn) { _, on in if !on { pick.model.close() } }
    }
}
