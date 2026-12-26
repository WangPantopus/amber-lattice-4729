//
//  CrewDayHomeView.swift
//  Pantopus
//
//  One home for its crew, beside its day on a big screen and on its own on a phone. On the day one next step is large and
//  the rest wait behind More.
//

import SwiftUI

struct CrewDayHomeView: View {
    @State private var model: CrewDayHomeModel
    @State private var showsMore = false
    @Environment(\.besideList) private var besideList
    @Environment(\.openURL) private var openURL
    private let onBack: @MainActor () -> Void

    init(homeId: String, reports: Bool = false, onBack: @escaping @MainActor () -> Void) {
        _model = State(initialValue: CrewDayHomeModel(homeId: homeId, reports: reports))
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: model.page?.home.label ?? "Home", onBack: onBack, action: nil, scalesType: true)
            if let page = model.page {
                CrewDayColumns(onRefresh: model.load) { sections(page) }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "This home isn't available") { await model.load() }
            }
        }
        .background(Theme.Color.appBg)
        .readsAgain { if model.step == nil { await model.load() } }
        .onReceive(NotificationCenter.default.publisher(for: .crewDaysChanged)) { _ in Task { await model.load() } }
        .crewDayToast($model.toast)
        .sheet(item: $model.step) { step in
            if let page = model.page { CrewDayHomeSheet(step: step, page: page, model: model) }
        }
        // Back to the day, which shows the next stop.
        .onChange(of: model.reported) { _, reported in
            guard reported else { return }
            if let besideList { besideList.close() } else { onBack() }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.home")
    }

    // MARK: The sections

    @ViewBuilder
    private func sections(_ page: CrewDayHomePageDTO) -> some View {
        let home = page.home
        header(home).crewDaySection(.leading, 0)
        steps(home).crewDaySection(.leading, 1)
        if home.note?.isEmpty == false || !page.requestPhotos.isEmpty {
            CrewDayPanel(title: "What they told you") {
                if let note = home.note, !note.isEmpty { CrewDayWords(text: note) }
                CrewDayPhotoGrid(photos: page.requestPhotos, label: "Photo from the household")
            }
            .crewDaySection(.leading, 2)
        }
        if let price = home.priceCents {
            // A home that left or was released earns nothing.
            self.price(home, price, net: home.state.group == "ended" ? nil : page.netCents).crewDaySection(.leading, 3)
        }
        if let problem = home.problem {
            CrewDayPanel(title: "What they reported") {
                Text(problem.kindLabel).scaledFont(14.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                if let note = problem.note { CrewDayWords(text: note) }
                CrewDayPhotoGrid(photos: page.problemPhotos, label: "Photo from the report")
                CrewDayWords(text: "Pantopus support has this. Message the household if you can put it right.", isQuiet: true)
            }
            .crewDaySection(.leading, 4)
        }
        if !page.photos.isEmpty {
            CrewDayPanel(title: "Your report", identifier: "crewDay.home.report") {
                CrewDayPhotoGrid(photos: page.photos, label: "Photo of the finished work", leads: true)
                if let summary = page.summary { CrewDayWords(text: summary) }
            }
            .crewDaySection(.leading, 5)
        }
        CrewDayPanel(title: "Messages with \(home.label)", identifier: "crewDay.home.thread") {
            CrewDayThread(items: page.thread, side: .crew, other: "the household", canWrite: page.canMessage) { await model.send($0) }
        }
        .crewDaySection(.trailing, 6)
    }

    private func header(_ home: CrewDayHomeDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChip(text: home.state.label, tone: home.state.tone)
            Text(home.shownName)
                .scaledFont(22, weight: .bold)
                .foregroundStyle(Theme.Color.appText)
                .textSelection(.enabled)
                .accessibilityAddTraits(.isHeader)
            CrewDayWords(text: [home.details, home.visitText].compactMap { $0 }.joined(separator: ", "), isQuiet: true)
            if let line = home.state.line { CrewDayWords(text: line) }
            if let address = home.address {
                CrewDayIconButton(title: "Directions", icon: .navigation) { directions(address) }
                    .accessibilityIdentifier("crewDay.home.directions")
            } else if ["reserved", "ready", "waiting"].contains(home.state.group), home.priceCents != nil {
                CrewDaySecretLine(icon: .mapPin, text: "The address opens to the people on the route at 5 PM the evening before.")
            }
            if let note = home.accessNote, !note.isEmpty {
                CrewDayAccessNote(text: note)
            } else if home.hasAccessNote {
                CrewDaySecretLine(icon: .lock, text: "Access instructions added. They open with the address.")
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func directions(_ address: CrewDayAddressDTO) {
        if let url = CrewDayDirections.url(address) { openURL(url) }
    }

    /// On the day, one next step is large and the rest wait behind More.
    private func steps(_ home: CrewDayHomeDTO) -> some View {
        let actions = home.actions.filter { model.perform($0.key) != nil }
        let isVisit = actions.contains { ["on_the_way", "start", "done"].contains($0.key) }
        let main = actions.filter { $0.style == "primary" }
        // More opens under the large step, which stays where it is.
        let shown = !isVisit ? actions : showsMore ? main + actions.filter { $0.style != "primary" } : main
        return VStack(spacing: Spacing.s3) {
            if model.step == nil { CrewDayProblemNote(text: model.problem) }
            ForEach(shown) { action in
                CrewDayActionButton(action: action, busy: model.busy) { model.perform(action.key)?() }
            }
            if shown.count < actions.count {
                CrewDayQuietButton(title: "More", icon: .moreHorizontal) { showsMore = true }
                    .accessibilityIdentifier("crewDay.home.more")
            }
        }
    }

    private func price(_ home: CrewDayHomeDTO, _ cents: Int, net: Int?) -> some View {
        var rows: [CrewDayRows.Row] = [.init(label: home.scope ?? home.details ?? "Total", value: CrewDayMoney.text(cents))]
        if let net { rows.append(.init(label: "You keep", value: CrewDayMoney.text(net), isStrong: true)) }
        return CrewDayPanel(title: "Price", identifier: "crewDay.home.price") { CrewDayRows(rows: rows) }
    }
}

enum CrewDayDirections {
    /// Apple Maps, driving there.
    static func url(_ address: CrewDayAddressDTO) -> URL? {
        var link = URLComponents(string: "https://maps.apple.com/")
        link?.queryItems = [URLQueryItem(name: "daddr", value: address.whole), URLQueryItem(name: "dirflg", value: "d")]
        return link?.url
    }
}

/// How to get in, as the household wrote it.
struct CrewDayAccessNote: View {
    let text: String

    var body: some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(.lock, size: 16, color: Theme.Color.info).padding(.top, 2).accessibilityHidden(true)
            CrewDayWords(text: text).textSelection(.enabled)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.infoBg, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Access instructions: \(text)")
        .accessibilityIdentifier("crewDay.home.access")
    }
}

/// Something that isn't open yet.
struct CrewDaySecretLine: View {
    let icon: PantopusIcon
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            Icon(icon, size: 14, color: Theme.Color.appTextSecondary).accessibilityHidden(true)
            CrewDayWords(text: text, isQuiet: true)
        }
        .accessibilityElement(children: .combine)
    }
}
