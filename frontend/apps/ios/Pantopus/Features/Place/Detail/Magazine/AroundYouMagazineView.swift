//
//  AroundYouMagazineView.swift
//  Pantopus
//
//  Today → Around you as a local magazine (founder, 2026-12-02; approved
//  design `around-you-designs.html`). Under Today's own title, side menu and
//  At home | Around you switch: the edition line with Topics, the topic
//  chips, then under All an alert for something happening now, the lead
//  story, "Around <Town> & <County>", "Coming up around <Town>", "Across
//  <State>", the edition's sources and every Earlier story by day for as long
//  as there are stories; a chip shows its own list. Each story opens in the
//  Story Reader: pushed on Today's stack on a phone, the closed iPhone Duo
//  and a narrow iPad window; on the page beside the magazine where two pages
//  fit (the open Duo held sideways, every iPad window wide enough), the
//  newspaper split. A fold, a turn or a resized window moves the open story
//  between the two with its place, its reply and its keyboard as they were.
//  Parity twin of Android's `AroundYouMagazineScreen` and the web's
//  `AroundYouMagazine`.
//

import SwiftUI

struct AroundYouMagazineView: View {
    let model: AroundYouMagazineModel
    /// The reader shows beside the magazine (two pages fit), where everywhere else it is pushed over it.
    var readerBeside = false
    /// One good idea for this moment (`finding_things`), over the news or below its first stories.
    var pick: AroundPick?
    let onRefresh: @MainActor () async -> Void
    /// The reader is pushed on Today's stack.
    @State private var readerPushed = false
    /// An alert's or a coming event's official page, in the app's browser sheet.
    @State private var openedLink: MagazineLink?
    /// A calendar add that needs the person's answer: access is off.
    @State private var calendarDenied: MagazineCalendarEvent?
    @Environment(\.todayScreenSpace) private var screenSpace
    @Environment(\.appSceneID) private var sceneID

    var body: some View {
        ZStack(alignment: .bottom) {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s5) {
                    header
                    if model.list == AroundYouListDTO.all {
                        front
                    } else {
                        listBody
                    }
                }
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s10)
                // Where the screen is wider than two pages need but holds one (the open Duo upright), a centered column.
                .frame(maxWidth: TodayAroundYouColumns.readingWidth)
                .frame(maxWidth: .infinity)
            }
            .refreshable { await onRefresh() }
            if let toast = model.toast {
                ToastView(message: ToastMessage(text: toast, kind: .neutral))
                    .padding(.bottom, Spacing.s10)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .dismissToast(after: toast, minimum: 2) { model.toast = nil }
            }
        }
        .sheet(isPresented: Binding(get: { model.showsTopics }, set: { model.showsTopics = $0 })) {
            MagazineTopicsSheet(model: model)
        }
        .sheet(item: $openedLink) { link in
            // A web page: page-sized on an iPad, not a narrow form.
            SafariPage(url: link.url).ignoresSafeArea().presentationSizingPageOnIPad()
        }
        .modifier(MagazineCalendarFlow(deniedEvent: $calendarDenied))
        // The open story's card is drawn selected beside the reader.
        .environment(\.selectedMagazineStoryId, readerBeside ? model.openedStoryId : nil)
        // Two pages from the width that holds them, whatever the half under this one asks for.
        .readableColumnWidens(from: TodayAroundYouColumns.minimumScreenWidth)
        .navigationDestination(item: $readerPushed.asPage) { _ in
            StoryReaderScreen(magazine: model, showsBack: true) { readerPushed = false }
                .id(model.readerScreen)
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage(model.readerScreen)
        }
        .onChange(of: readerPushed) { previous, now in
            guard previous, !now else { return }
            // Off the stack because there is room beside the magazine now: the reader goes there, still open.
            if readerBeside {
                model.readerMoved(beside: true)
                return
            }
            // Back from the reader: it is closed, and what was done there shows on the cards.
            model.closeStory()
            Task { await onRefresh() }
        }
        .onChange(of: readerBeside, initial: true) { _, _ in
            placeReader()
            openLeadBeside()
        }
        .onChange(of: model.lead?.id) { _, _ in openLeadBeside() }
        // A story from a link (a notification, a briefing row, a public story tapped in the app).
        .onChange(of: model.linkedStory, initial: true) { _, request in
            guard let request else { return }
            model.linkTaken(request)
            open(request.key)
        }
        .onChange(of: isMoving) { _, _ in placeReader() }
        .accessibilityIdentifier("aroundYouMagazine")
    }

    private var isMoving: Bool {
        screenSpace?.isMoving ?? false
    }

    // MARK: - Parts

    private var header: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if let magazine = model.magazine {
                MagazineEditionBar(
                    edition: magazine.editionLabel ?? magazine.placeLabel ?? "Around you",
                    date: magazine.dateLabel,
                    mutedCount: model.mutedCount
                ) { model.showsTopics = true }
            }
            if model.chips.count > 1 {
                FeedChipRow(
                    chips: model.chips.map { FeedChipItem(id: $0.id, label: $0.label) },
                    activeId: model.list
                ) { model.select(list: $0) }
                    // The chips stay on the page: on the folded iPhone Duo the system's column is beside it.
                    .clipped()
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("aroundYouLists")
            }
        }
    }

    /// Under All: the magazine's front, then Earlier.
    @ViewBuilder private var front: some View {
        if let alert = model.magazine?.alert {
            MagazineAlertStrip(alert: alert) { open(alert) }
                .padding(.horizontal, Spacing.s4)
        }
        // Over the news, under an alert.
        if let pick, pick.place == .over { AroundPickCard(pick: pick) }
        if model.isEmpty, model.magazine?.upcoming.isEmpty != false {
            MagazineEmptyCard(
                title: model.mutedCount > 0 ? "No stories in this filter" : "Nothing new around \(town) yet",
                message: model.mutedCount > 0
                    ? "Try another topic chip or adjust your muted topics."
                    : "New stories from local sources arrive through the day."
            )
            .padding(.horizontal, Spacing.s4)
        }
        if let wider = thinEditionPhrase {
            MagazineThinNote(town: town, wider: wider)
                .padding(.horizontal, Spacing.s4)
        }
        if let lead = model.lead {
            MagazineLeadCard(story: lead) { open(lead.id) }
                .padding(.horizontal, Spacing.s4)
        }
        if !model.stories.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                MagazineSectionHeading(title: storiesTitle)
                MagazineRowGroup(stories: model.stories) { open($0.id) }
            }
            .padding(.horizontal, Spacing.s4)
        }
        // With no stories yet it goes under what is coming up: nothing moves down.
        let hasStories = model.lead != nil || !model.stories.isEmpty
        if let pick, pick.place == .below, hasStories { AroundPickCard(pick: pick) }
        if let upcoming = model.magazine?.upcoming, !upcoming.isEmpty {
            MagazineComingUp(
                title: "Coming up around \(town)",
                events: upcoming,
                added: model.addedToCalendar,
                onAdd: addToCalendar,
                onOpen: open
            )
        }
        if let pick, pick.place == .below, !hasStories { AroundPickCard(pick: pick) }
        if !model.acrossState.isEmpty {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                MagazineSectionHeading(title: "Across \(model.magazine?.stateLabel ?? "the state")")
                ForEach(model.acrossState) { story in
                    MagazineStateCard(story: story) { open(story.id) }
                }
            }
            .padding(.horizontal, Spacing.s4)
        }
        if let coverage = model.magazine?.coverage, !coverage.isEmpty {
            MagazineCoverageFooter(coverage: coverage)
                .padding(.horizontal, Spacing.s4)
        }
        earlier
    }

    /// Every story behind the first page, under the day each was published.
    @ViewBuilder private var earlier: some View {
        let stories = model.shownListStories
        ForEach(MagazineDayGroup.groups(of: stories, list: AroundYouListDTO.all)) { group in
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let heading = group.heading { MagazineSectionHeading(title: heading) }
                MagazineRowGroup(stories: group.stories) { open($0.id) }
            }
            .padding(.horizontal, Spacing.s4)
        }
        foot(isEmpty: stories.isEmpty)
    }

    /// A chip's own list: its stories by day (Events and Talked about as one list), then its foot.
    @ViewBuilder private var listBody: some View {
        let stories = model.shownListStories
        ForEach(MagazineDayGroup.groups(of: stories, list: model.list)) { group in
            VStack(alignment: .leading, spacing: Spacing.s2) {
                if let heading = group.heading { MagazineSectionHeading(title: heading) }
                MagazineRowGroup(stories: group.stories) { open($0.id) }
            }
            .padding(.horizontal, Spacing.s4)
        }
        if stories.isEmpty, model.listState == .ended {
            MagazineEmptyCard(
                title: "No stories in this filter",
                message: TodayAroundYouListFoot.emptyText(model.list) == "Nothing here yet."
                    ? "Try another topic chip or adjust your muted topics."
                    : TodayAroundYouListFoot.emptyText(model.list)
            )
            .padding(.horizontal, Spacing.s4)
        }
        foot(isEmpty: stories.isEmpty)
    }

    private func foot(isEmpty: Bool) -> some View {
        TodayAroundYouListFoot(
            list: AroundYouListDTO.all,
            state: model.listState,
            isEmpty: isEmpty,
            ranLong: model.listRanLong,
            onNear: { model.listEndNeared() },
            onRetry: { model.retryList() }
        )
        // Made anew after each read, so a foot that is still near asks for the page after.
        .id(model.listFoot)
    }

    /// "Around Vancouver & Clark County" (the county from the edition's coverage), or a thin edition's "Nearby",
    /// "Nearby & across Iowa" or "Top stories across Iowa".
    private var storiesTitle: String {
        MagazineWording.storiesHeading(
            town: town,
            stories: model.stories,
            coverage: model.magazine?.coverage ?? [],
            state: stateName
        )
    }

    /// A thin edition, with stories but none from the town or its county, says so before showing the wider ones.
    private var thinEditionPhrase: String? {
        let cards = (model.lead.map { [$0] } ?? []) + model.stories
        let front = !cards.isEmpty || !model.acrossState.isEmpty || model.magazine?.upcoming.isEmpty == false
        guard front, !cards.contains(where: MagazineWording.isLocal) else { return nil }
        return MagazineWording.widerPhrase(cards: cards, hasStateShelf: !model.acrossState.isEmpty, state: stateName)
    }

    private var stateName: String {
        model.magazine?.stateLabel ?? "the state"
    }

    /// "Vancouver" from "Vancouver, WA".
    private var town: String {
        let place = model.magazine?.placeLabel ?? model.magazine?.editionLabel ?? "you"
        return place.components(separatedBy: ",").first?.replacingOccurrences(of: " Edition", with: "") ?? place
    }

    // MARK: - Opening

    /// Beside the magazine the reader is never empty for long: the lead story opens there, as the design draws the
    /// newspaper split, until the person picks another.
    private func openLeadBeside() {
        guard readerBeside, model.openedStoryId == nil, let lead = model.lead ?? model.stories.first else { return }
        model.openLead(lead.id, in: model.shownOrder)
        model.readerMoved(beside: true)
    }

    private func open(_ storyId: String) {
        model.open(storyId: storyId, in: model.shownOrder)
        if readerBeside {
            model.readerMoved(beside: true)
        } else {
            readerPushed = true
        }
    }

    private func open(_ alert: AroundYouAlertDTO) {
        if let storyId = alert.storyId {
            open(storyId)
        } else if let url = ExternalLink.webURL(alert.url) {
            openedLink = MagazineLink(url: url)
        }
    }

    private func open(_ event: AroundYouUpcomingDTO) {
        if let storyId = event.storyId {
            open(storyId)
        } else if let url = ExternalLink.webURL(event.url) {
            openedLink = MagazineLink(url: url)
        }
    }

    private func addToCalendar(_ upcoming: AroundYouUpcomingDTO) {
        guard let event = MagazineCalendarEvent(id: upcoming.id, upcoming: upcoming) else { return }
        Task {
            switch await MagazineCalendar.add(event) {
            case .added:
                model.markAddedToCalendar(upcoming.id)
                model.toast = "Added to your calendar."
            case .denied:
                calendarDenied = event
            case .failed:
                model.toast = "Couldn't add it to your calendar. Try again."
            }
        }
    }

    /// Puts the open reader where the room is: on the page beside the magazine, or pushed over it. During a fold or a
    /// turn it waits until the screens have settled, then moves with no slide; the reply box keeps its keyboard.
    private func placeReader() {
        guard !isMoving else { return }
        var transaction = Transaction()
        transaction.disablesAnimations = true
        if readerBeside {
            guard readerPushed else {
                model.readerMoved(beside: true)
                return
            }
            // Off the stack first; the page beside the magazine takes it once it has left (`onChange(of: readerPushed)`).
            model.readerScreenMoved()
            keepKeyboard()
            withTransaction(transaction) { readerPushed = false }
        } else {
            // The lead the magazine opened beside itself is not pushed once the window narrows: the person picks.
            if model.openedByMagazine, !readerPushed {
                model.closeStory()
                return
            }
            let open = model.openedStoryId != nil
            guard readerPushed != open else { return }
            model.readerScreenMoved()
            keepKeyboard()
            model.readerMoved(beside: false)
            withTransaction(transaction) { readerPushed = open }
        }
    }

    /// Once the reader's new screen has had its chance, the reply box gets the keyboard back if it lost it.
    private func keepKeyboard() {
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(1300))
            if !TextEditingState.shared.isEditing(in: sceneID) { model.giveKeyboardAgainIfLost() }
        }
    }
}

/// A web page opened from the magazine (an alert's or an event's official page).
struct MagazineLink: Identifiable {
    let url: URL
    var id: String {
        url.absoluteString
    }

    /// Only web pages open in the browser sheet (http(s) with a host, as every outside link in the app).
    static func opens(_ url: URL) -> Bool {
        ExternalLink.isWeb(url)
    }
}

/// Stories under the day each was published.
struct MagazineDayGroup: Identifiable {
    let heading: String?
    let stories: [AroundYouStoryCardDTO]

    var id: String {
        "\(heading ?? "")|\(stories.first?.id ?? "")"
    }

    /// Cut where the day changes; Events and Talked about are one group without a heading.
    @MainActor
    static func groups(of stories: [AroundYouStoryCardDTO], list: String, now: Date = Date()) -> [MagazineDayGroup] {
        guard !stories.isEmpty else { return [] }
        let dated = list != AroundYouListDTO.events && list != AroundYouListDTO.talked
        guard dated else { return [MagazineDayGroup(heading: nil, stories: stories)] }
        var groups: [(day: String, stories: [AroundYouStoryCardDTO])] = []
        for story in stories {
            let day = AroundYouDayGroup.dayLabel(story.publishedAt, now: now)
            if groups.last?.day == day {
                groups[groups.count - 1].stories.append(story)
            } else {
                groups.append((day, [story]))
            }
        }
        return groups.map { group in
            let heading: String = if list == AroundYouListDTO.all {
                group.day.isEmpty ? "Earlier" : "Earlier · \(group.day)"
            } else {
                group.day
            }
            return MagazineDayGroup(heading: heading.isEmpty ? nil : heading, stories: group.stories)
        }
    }
}
