//
//  AddressTodayTabView.swift
//  Pantopus
//
//  The Today tab as its own screen (Wedge v2 D2; the November 2026
//  redesign's order is in `PlaceTodayDetailContent`): any advisory, the sky
//  and the hours ahead, what's coming up at home, air and daylight, then
//  setup and the full conditions, for the person's primary place. The hub
//  briefing (`TodayDetailView`) is still
//  reachable from a morning-push deep link; this is what the tab shows
//  on its own. With no place but a claim in review, it is the claimed
//  address's public Today under the claim's status. With none of those it
//  starts where the person is (TABCARD 4a): "Use my location" keeps their
//  city on this phone (`TodayAreaStore`) and Today shows that city's day.
//  Parity twin of Android's `TodayTabScreen`.
//

import SwiftUI

// swiftlint:disable file_length

struct AddressTodayTabView: View {
    let onAddHome: () -> Void
    @Environment(AuthManager.self) private var auth
    @Environment(RootTabModel.self) private var rootTabs
    @State private var resolved = false
    @State private var loadFailed = false
    @State private var detail: PlaceDetailViewModel?
    @State private var savedPlace: SavedPlaceDTO?
    /// No place yet, but a claim in review: Today shows the claimed address under its status.
    @State private var claimInReview: OwnershipClaimDTO?
    @State private var resolveID = UUID()
    /// The account the shown place was resolved for. Another account starts blank.
    @State private var resolvedUserID: String?
    /// Needs you (AI phase 3): one list for the tab, whichever view shows it.
    @State private var needsYou = TodayNeedsYouModel()
    /// The simpler Today's own list (`taken_care_of`, 2026-12-24), in its place while the switch is on.
    @State private var now = NeedsYouNowModel()
    /// A page the simpler Today opens over itself: everything that needs the person, or "Taken care of".
    @State private var nowPage: TodayNowPage?
    /// A plan, a table or an order opened from it, over it.
    @State private var nowPages = PagesOver()
    /// Around you (2026-11-14): Today's second half for the place shown, and which half shows.
    @State private var aroundYou = TodayAroundYouModel()
    /// "Finding things" (`finding_things`, 2026-12-24): the choice that is open, and the one pick on Around you.
    @State private var finder = OneIdeaModel()
    @State private var pick = AroundPick()
    /// Today's long brief (2026-12-04), read with Today's payload, in the briefs card under the sky.
    @State private var dayBrief = TodayDayBriefModel()
    @State private var half: TodayHalf = .home
    /// The assistant, opened from the box at the end about this day, or from the quick strip while Today has no place
    /// to show.
    @State private var askTopic: AIAskTopic?
    /// Around you's two pages (the open iPhone Duo held sideways): the room the tab's screens have, and only at
    /// the text sizes that leave a page room.
    @Environment(\.todayScreenSpace) private var screenSpace
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(onAddHome: @escaping () -> Void) {
        self.onAddHome = onAddHome
    }

    var body: some View {
        let pages = aroundPages
        return content(pages)
            // The day scrolls under the title, which slides away while it
            // scrolls down and comes back near the top (founder request 2026-11-07).
            // On an iPad it runs the width beside the assistant, the menu in its corner.
            .scrollAwayHeader { header(pages).topBarSpansWindow() }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(Theme.Color.appBg)
            // On the whole screen, its header with it: beside them, or over both where there is no room beside.
            .askPantopus($askTopic)
            // It is about the place Today shows.
            .onChange(of: detail?.identity) { askTopic = nil }
            // Around you's open post, the page right of the hinge, the screen's whole height.
            .overlay(alignment: .topLeading) { aroundPageBeside(pages) }
            // A post's pictures and its story open over Today, whichever screen the post is on.
            .presentsPosts(aroundYou.presentations)
            .modifier(TodayStoryLinkOpener(aroundYou: aroundYou, half: $half, resolved: resolved, hasPlace: detail != nil))
            .task(id: resolveKey) {
                guard rootTabs.selected == .today else { return }
                await resolveHome()
                await loadBrief()
                await refreshAreaIfOld()
            }
            // Needs you reads again each time Today shows, beside the place, and when the simpler Today goes on or off.
            .task(id: "\(resolveKey)|\(TakenCareOfFlags.shared.isOn)") {
                if rootTabs.selected == .today { await needsYou.load() }
            }
            .modifier(TodayNowUpdates(
                model: now,
                page: $nowPage,
                pages: nowPages,
                account: currentUserID,
                homeId: shownHomeId,
                isKnown: resolved
            ))
            .modifier(FindsThings(
                model: finder,
                onAsk: { askTopic = .today(homeId: nil, words: $0) },
                onAskAtOnce: { askTopic = .today(homeId: nil, intro: $0) }
            ))
            .modifier(picksAround)
            .onChange(of: "\(rootTabs.selected)|\(currentUserID ?? "")") { _, _ in finder.close() }
            // Around you reads once the place is known, and again each time Today
            // shows; its kept copy shows (with the switch) while the read is out.
            .task(id: aroundKey) {
                if rootTabs.selected == .today { await aroundYou.load(for: detail, viewerId: currentUserID) }
            }
            .refreshesOnStoreChange(onBackground: discardTemporaryPlace) {
                guard rootTabs.selected == .today else { return }
                await resolveHome()
                await loadBrief()
                await needsYou.load()
            }
            .onChange(of: rootTabs.selected) { _, tab in
                if tab != .today { discardTemporaryPlace() }
            }
            // The Today tab's card: its third line only while the At home | Around you switch shows.
            .guidanceScreen(.today, ready: resolved, variants: GuidanceVariants(
                aroundYouSwitch: aroundYou.available && detail != nil,
                withoutPlace: detail == nil
            ))
            .accessibilityIdentifier("addressTodayTab")
    }

    private var resolveKey: String {
        "\(rootTabs.selected)|\(currentUserID ?? "")"
    }

    private var aroundKey: String {
        "\(resolveKey)|\(detail?.identity ?? "")"
    }

    /// The home or saved place Today shows, which the brief is about; none for a city kept on the phone or a claim in
    /// review, or when the place couldn't be read.
    private var briefPlace: TodayBriefPlace? {
        guard let detail, !loadFailed, detail.area == nil, claimInReview == nil, !detail.claimInReview else { return nil }
        if let id = detail.savedPlaceId { return .savedPlace(id: id) }
        return detail.homeId.isEmpty ? nil : .home(id: detail.homeId)
    }

    /// The brief for the place `resolveHome` has just picked, read right after it, so the id sent is always the one
    /// Today shows now and never one kept from before a home was removed or changed.
    private func loadBrief() async {
        guard !Task.isCancelled, rootTabs.selected == .today else { return }
        await dayBrief.load(viewerId: currentUserID, place: briefPlace)
    }

    /// Around you shows only while the server has something for this place;
    /// without it Today is the page it was.
    private var showsAround: Bool {
        half == .around && aroundYou.available && detail != nil
    }

    /// The simpler Today's list, while its switch is on for the person.
    private var nowModel: NeedsYouNowModel? {
        TakenCareOfFlags.shared.isOn ? now : nil
    }

    private var picksAround: PicksAround {
        let showing = showsAround && rootTabs.selected == .today
        return PicksAround(pick: pick, showsAround: showing, account: currentUserID, place: detail?.identity)
    }

    /// The four choices show, for someone with no address.
    private var finds: Bool {
        FindingThingsFlags.shared.isOn
    }

    /// The home "Needs you" is told Today shows: its tasks due later are on "Coming up at home" already.
    private var shownHomeId: String? {
        // Known before the day itself has loaded, so the list is asked for once, for the right home.
        if case let .home(id)? = briefPlace { id } else { nil }
    }

    private var currentUserID: String? {
        if case let .signedIn(user) = auth.state { user.id } else { nil }
    }

    @discardableResult
    private func discardTemporaryPlace() -> Bool {
        if let detail, detail.keepsCopy { return false }
        detail?.discardTemporaryCopy()
        resolveID = UUID()
        detail = nil
        resolved = false
        WidgetSnapshotStore.shared.clearToday()
        return true
    }

    private var placeTimeZone: TimeZone {
        if let detail, case let .loaded(intel) = detail.state,
           let name = intel.timeZone, let zone = TimeZone(identifier: name) { return zone }
        return .autoupdatingCurrent
    }

    /// Today's page: At home stays in place under Around you, so coming back
    /// to it is instant and keeps where it was scrolled. In two pages Around
    /// you's list is the leading one.
    private func content(_ pages: TodayAroundYouColumns?) -> some View {
        ZStack(alignment: .top) {
            atHome
                .opacity(showsAround ? 0 : 1)
                .allowsHitTesting(!showsAround)
                .keysRest(while: showsAround)
                .accessibilityHidden(showsAround)
            if showsAround, let page = aroundYou.page {
                Group {
                    // The magazine (December 2, 2026); a server from before it sends the page as it was.
                    if page.magazine != nil {
                        AroundYouMagazineView(model: aroundYou.magazine, readerBeside: pages != nil, pick: pick) {
                            await aroundYou.load(for: detail, viewerId: currentUserID)
                        }
                    } else {
                        TodayAroundYouPage(page: page, model: aroundYou, postBeside: pages != nil, pick: pick) {
                            await aroundYou.load(for: detail, viewerId: currentUserID)
                        }
                    }
                }
                .background(Theme.Color.appBg)
                .frame(width: pages?.leadingWidth)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.Color.appBg)
            }
        }
    }

    @ViewBuilder
    private var atHome: some View {
        if !resolved {
            if nowModel == nil { TodaySkeleton() } else { TodayNowSkeleton { askTopic = .today(homeId: nil) } }
        } else if let detail {
            // The Ballot P0 card's "Open your ballot" lands on the Place tab.
            AddressTodayLoaded(
                viewModel: detail,
                savedPlace: savedPlace,
                claim: claimInReview,
                needsYou: needsYou,
                now: nowModel,
                nowPage: $nowPage,
                nowPages: nowPages,
                localBriefs: aroundYou.magazine,
                // The server's brief is for the person's home or saved address, not a city kept on the phone.
                dayBrief: detail.area == nil && claimInReview == nil ? dayBrief : nil,
                askTopic: $askTopic,
                onAddHome: onAddHome,
                onAddAddress: detail.area == nil ? nil : { rootTabs.openAddressFirst() },
                onResolvePlace: resolveHome,
                // A pull on At home reads Around you and the brief again too: they sit under the sky.
                onRefreshAround: {
                    async let around: Void = aroundYou.load(for: detail, viewerId: currentUserID)
                    async let brief: Void = dayBrief.load(viewerId: currentUserID, place: briefPlace, force: true)
                    _ = await (around, brief)
                },
                onOpenPlace: { openBallot() },
                // A city kept before an address: the four choices under its Ask bar.
                onFind: finds && detail.area != nil && claimInReview == nil ? { finder.ask($0) } : nil
            )
            .id(detail.identity)
        } else if loadFailed {
            withoutPlace { couldNotLoad }
        } else if finds {
            firstVisit
        } else {
            // No address yet and no city kept: Today starts where they are.
            withoutPlace { TodayAreaStartCard(onLocated: showArea) { rootTabs.openAddressFirst() } }
        }
    }

    private func resolveHome() async {
        // Resolve on every appearance so saving/removing a private address
        // after visiting Today cannot leave the previous no-place result latched.
        // Coming back keeps what's on screen (Instant Screens): the primary
        // place is re-checked quietly and the screen switches only when it
        // changed. The first visit, a retry after a failure and another
        // account start blank.
        let userID = currentUserID
        let canKeep = detail?.keepsCopy ?? false
        let quiet = resolved && !loadFailed && resolvedUserID == userID && canKeep
        if !quiet {
            resolved = false
            loadFailed = false
            detail = nil
            savedPlace = nil
            claimInReview = nil
            WidgetSnapshotStore.shared.clearToday()
        }
        resolvedUserID = userID
        let requestID = UUID()
        resolveID = requestID
        let scope = HomeClaimSessionScope(api: .shared)
        do {
            try scope.requireCurrent()
            // The store answers at once while its copy is fresh and asks the
            // server only when it is out of date.
            let response = try await HomesStoreReads.myHomes().value
            try Task.checkCancellation()
            try scope.requireCurrent()
            guard resolveID == requestID else { return }
            // The default Home, as Place lands on it (`MyHomesResponse.defaultHomeId`).
            if let id = response.defaultHomeId {
                if detail?.homeId != id || detail?.savedPlaceId != nil || detail?.claimInReview == true {
                    detail = PlaceDetailViewModel(homeId: id, group: .today)
                }
                savedPlace = nil
                claimInReview = nil
            } else {
                let saved = try await HomesStoreReads.savedPlaces().value
                try Task.checkCancellation()
                try scope.requireCurrent()
                guard resolveID == requestID else { return }
                if let place = saved.savedPlaces.first {
                    savedPlace = place
                    claimInReview = nil
                    if detail?.savedPlaceId != place.id {
                        detail = PlaceDetailViewModel(homeId: "", group: .today, savedPlaceId: place.id)
                    }
                } else {
                    let claims = try await HomesStoreReads.myClaims().value
                    try Task.checkCancellation()
                    try scope.requireCurrent()
                    guard resolveID == requestID else { return }
                    showClaim(in: claims)
                }
            }
        } catch is CancellationError {
            // The view went away mid-request; the next appearance asks again.
            return
        } catch {
            guard scope.isCurrent, resolveID == requestID else { return }
            // A failed quiet re-check keeps the place on screen.
            if !quiet { loadFailed = true }
        }
        resolved = true
    }

    /// No place yet. A claim makes its Home theirs only once it's approved;
    /// until then Today is the claimed address's public view (the server's
    /// T1) under the claim's status.
    private func showClaim(in claims: MyOwnershipClaimsResponse) {
        savedPlace = nil
        claimInReview = claims.claims.first(where: \.isInReview)
        guard let claim = claimInReview else {
            showArea()
            return
        }
        if detail?.homeId != claim.homeId || detail?.claimInReview != true {
            detail = PlaceDetailViewModel(homeId: claim.homeId, group: .today, claimInReview: true)
        }
    }

    /// No Home, saved address or claim: the city kept on this phone for this
    /// account, else the start card (nil).
    private func showArea() {
        guard let area = TodayAreaStore.shared.area else {
            detail = nil
            return
        }
        if detail?.area?.samePoint(as: area) != true {
            detail = PlaceDetailViewModel(homeId: "", group: .today, area: area)
        }
    }

    /// The city view over an hour old: read the fix again quietly (while
    /// location stays allowed) and show the new city if the point moved.
    private func refreshAreaIfOld() async {
        guard detail?.area != nil, let moved = await TodayAreaStore.shared.refreshIfOld(),
              detail?.area != nil, currentUserID == resolvedUserID else { return }
        detail = PlaceDetailViewModel(homeId: "", group: .today, area: moved)
    }

    /// The ballot card is on this home's Place dashboard. Selecting the
    /// Place tab alone can land on its hub or a detail page, so open the
    /// dashboard through the place link, as the tab's own stack does.
    private func openBallot() {
        // Master's Today also opens for a saved place with no home, and for a
        // claim in review (`calendarHomeId` is nil); the Place tab shows that address.
        guard let homeId = detail?.calendarHomeId else {
            rootTabs.selected = .place
            return
        }
        rootTabs.placeBallotHomeId = homeId
        DeepLinkRouter.shared.handle(path: "/place/\(homeId)")
    }
}

/// The address under "Today". An area shows its city ("Vancouver, WA") there. In a narrow window of a big screen the street
/// stands alone, rather than the address cut inside the city, as on Your Place.
private struct TodayAddressLine: View {
    let place: PlaceAddressRef
    let isArea: Bool

    var body: some View {
        if isArea {
            line(place.label)
        } else if WideLayout.isBigScreen, !place.line1.isEmpty {
            ViewThatFits(in: .horizontal) {
                line(placeDetailAddress(place))
                line(place.line1)
            }
        } else {
            line(placeDetailAddress(place))
        }
    }

    private func line(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(Theme.Color.appTextMuted)
            .lineLimit(1)
    }
}

extension AddressTodayTabView {
    /// The side menu first, then the title, date and address, then 🔍 and + (Navigation & UX Simplification,
    /// 2026-12-20: Order, book & shop and Create or ask, in the room beside the title), the bell (2026-12-26) and the chat
    /// button at the end (founder decisions 2026-10-20 and 2026-11-08). Over
    /// Around you's two pages it is the list's page wide, so the open post
    /// beside it has the screen's height.
    private func header(_ pages: TodayAroundYouColumns?) -> some View {
        headerRows
            .frame(width: pages?.leadingWidth)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var headerRows: some View {
        VStack(spacing: Spacing.s2) {
            HStack(alignment: .top, spacing: Spacing.s1) {
                NavigationMenuButton(accessibilityIdentifier: "today.menu")
                    .padding(.top, -Spacing.s2)
                if hasLargestTitle { Spacer(minLength: Spacing.s0) } else { titleBlock }
                TopActionButtons(screen: "today")
                    .padding(.top, -Spacing.s2)
                NotificationsBellButton(accessibilityIdentifier: "today.notifications")
                    .padding(.top, -Spacing.s2)
                MessagesButton(accessibilityIdentifier: "today.chat")
                    .padding(.top, -Spacing.s2)
            }
            .padding(.leading, Spacing.s1)
            .padding(.trailing, Spacing.s2)
            if hasLargestTitle { TodayLargestTitle(timeZone: placeTimeZone) }
            // At home | Around you, only where there is something around to show.
            if aroundYou.available, detail != nil {
                TodayHalfSwitch(half: Binding(get: { half }, set: { turn(to: $0) }))
                    .padding(.horizontal, Spacing.s4)
            }
        }
        .padding(.vertical, 10)
    }

    /// The simpler Today at the accessibility text sizes: the title grows too, on a line of its own under the buttons.
    private var hasLargestTitle: Bool {
        TakenCareOfFlags.shared.isOn && dynamicTypeSize.isAccessibilitySize
    }

    private var titleBlock: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("Today")
                    .font(.system(size: 22, weight: .bold))
                    .kerning(-0.4)
                    .foregroundStyle(Theme.Color.appText)
                // The date beside the title (the f1-today-tab design); it turns over at midnight.
                TimelineView(.everyClockMinute) { minute in
                    Text(minute.date.formatted(
                        Date.FormatStyle(timeZone: placeTimeZone)
                            .weekday(.abbreviated)
                            .month(.abbreviated)
                            .day()
                    ))
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
            if detail == nil, finds, resolved, !loadFailed {
                Text("No address yet")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            if let detail, case let .loaded(intel) = detail.state {
                TodayAddressLine(place: intel.place, isArea: detail.area != nil)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Someone's first visit, with no address and no city kept: one question, four choices, or their own words. What needs
    /// them comes first only when it can't wait; what the start card offered stays as two rows at the end.
    private var firstVisit: some View {
        FirstVisitView(
            choices: FindingChoice.all(),
            onChoose: { choice in IdeaWant(rawValue: choice.id).map { finder.ask($0) } },
            onAsk: { askTopic = .today(homeId: nil) },
            before: { if now.lead?.isSoon == true { firstVisitNeeds } },
            after: {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    // "You're all set" would answer a question nobody asked yet.
                    if now.lead?.isSoon != true, now.hasSomething {
                        firstVisitNeeds
                    }
                    CrewDaysToday()
                    if PlansFlags.shared.plans { PlansTodayCards(gapAbove: true) }
                }
            },
            start: {
                FirstVisitStartRows(onLocated: showArea) { rootTabs.openAddressFirst() }
                    .padding(.top, Spacing.s4)
            }
        )
    }

    private var firstVisitNeeds: some View {
        TodayNowSection(now: TodayNowExtras(model: now, page: $nowPage, homeId: nil, tabs: rootTabs, pages: nowPages), saysAllSet: false)
    }

    /// The assistant takes the side of Around you's second page. Turning to Around you beside it closes the story or post
    /// left open there, else the one page would push it over Today and the assistant; one with a reply half written is
    /// kept all the same, with its words. Under At home both stay as they were.
    private func turn(to half: TodayHalf) {
        if half == .around, askTopic != nil {
            let magazine = aroundYou.magazine
            if let id = magazine.openedStoryId, !hasWords(magazine.reader(for: id).talk) { magazine.closeStory() }
            if let id = aroundYou.openedPostId, !hasWords(aroundYou.model(forPost: id)) { aroundYou.closePost() }
        }
        self.half = half
    }

    private func hasWords(_ talk: PulsePostDetailViewModel?) -> Bool {
        talk?.composerText.contains { !$0.isWhitespace } == true
    }

    /// Around you in two pages: its posts on a screen that holds a list and a post side by side, at the text
    /// sizes that leave a page room (as At home's two columns and Messages do).
    private var aroundPages: TodayAroundYouColumns? {
        // The assistant beside Today takes the second page's side.
        guard showsAround, askTopic == nil, aroundYou.page?.hasPosts == true || aroundYou.page?.magazine != nil,
              !dynamicTypeSize.isAccessibilitySize else { return nil }
        guard let screenSpace else { return nil }
        return TodayAroundYouColumns(width: screenSpace.width, hinge: screenSpace.hinge)
    }

    /// Today with no place to show: the quick strip first, as under a shown day's sky (2026-12-21), what waits, then
    /// `card`. It scrolls: with a few rows waiting, or at the large text sizes, it is taller than a phone. Where two
    /// columns fit (iPad windows, the open Duo sideways), the strip and the card on the left and what needs them and
    /// today's plans on the right, as At home lays out its day; with nothing on the right, one column in the reading
    /// width, beside the fold while the Duo is half folded like a book.
    private func withoutPlace(@ViewBuilder _ card: @escaping () -> some View) -> some View {
        ScrollView {
            PlaceColumns(oneColumnWhenOneSided: true) {
                // The simpler Today's one Ask bar in the four buttons' place.
                Group {
                    if nowModel == nil {
                        TodayQuickStrip { askTopic = .today(homeId: nil) }
                    } else {
                        TodayAsk(hasHome: TodayAsk.hasHome ?? true) { askTopic = .today(homeId: nil) }
                            .padding(.top, Spacing.s3)
                    }
                }
                .readableWidth()
                .frame(maxWidth: .infinity)
                .besideFold()
                .placeColumn(.leading, order: 0)
                // Level with the strip beside it where one of these starts the right column.
                Group {
                    if let nowModel {
                        TodayNowSection(now: TodayNowExtras(model: nowModel, page: $nowPage, homeId: nil, tabs: rootTabs, pages: nowPages))
                    } else {
                        TodayNeedsYouCard(model: needsYou)
                    }
                }
                .placeColumn(.trailing, order: 1, trimsTop: nowModel == nil ? Spacing.s6 - Spacing.s3 : Spacing.s5 - Spacing.s3)
                CrewDaysToday()
                    .placeColumn(.trailing, order: 2, trimsTop: Spacing.s6 - Spacing.s3)
                if PlansFlags.shared.plans {
                    PlansTodayCards(gapAbove: true)
                        // Centered when narrower than the column (a notice alone).
                        .frame(maxWidth: .infinity)
                        .placeColumn(.trailing, order: 2, trimsTop: Spacing.s4 - Spacing.s3)
                }
                card()
                    .readableWidth()
                    .frame(maxWidth: .infinity)
                    .besideFold()
                    .padding(.top, Spacing.s4)
                    .placeColumn(.leading, order: 3)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s10)
        }
        .placeColumnsWiden()
    }

    /// Could not ask which home is primary (offline, a dead spot, a 5xx).
    /// This is not "no home": say so and offer a retry rather than sending
    /// a verified resident off to claim an address they already own.
    private var couldNotLoad: some View {
        VStack(spacing: 10) {
            Text(nowModel == nil ? "Couldn't load your place" : NeedsYouSentences.dayTitle)
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(nowModel == nil ? "Check your connection and try again." : NeedsYouSentences.dayLine)
                .font(.system(size: 14))
                .multilineTextAlignment(.center)
                .foregroundStyle(Theme.Color.appTextSecondary)
            PrimaryButton(title: "Try again") { Task { await resolveHome() } }
        }
        .padding(24)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
        .accessibilityIdentifier("addressTodayLoadFailed")
    }

    /// The page right of the list in Around you's two pages: the open story in the reader (the magazine), or the open
    /// post (a server from before the magazine). Not while it is still on the stack, on its way here (a fold or a turn
    /// under way).
    @ViewBuilder
    private func aroundPageBeside(_ pages: TodayAroundYouColumns?) -> some View {
        if let pages, aroundYou.page?.magazine != nil {
            if aroundYou.magazine.showsReaderColumn {
                StoryReaderColumn(magazine: aroundYou.magazine)
                    .frame(width: pages.trailingWidth)
                    .frame(maxHeight: .infinity)
                    .padding(.leading, pages.trailingX)
            }
        } else if let pages, aroundYou.showsPostColumn {
            TodayAroundYouPostColumn(model: aroundYou)
                .frame(width: pages.trailingWidth)
                .frame(maxHeight: .infinity)
                .padding(.leading, pages.trailingX)
        }
    }
}

/// Opens a story asked for by a link (`TodayStoryLinks`): in Around you's magazine when the place has one (Today
/// switches to Around you), else pushed over Today on its own. Waits while Today is still finding its place and
/// reading Around you, but never long: past `longestWait` (offline, a failed read with no copy kept) the story opens
/// on its own, its reader reading it by its id.
private struct TodayStoryLinkOpener: ViewModifier {
    let aroundYou: TodayAroundYouModel
    @Binding var half: TodayHalf
    let resolved: Bool
    let hasPlace: Bool
    @State private var links = TodayStoryLinks.shared
    @State private var pushed: TodayStoryLinkRequest?
    /// The link being waited for, so one wait runs per link.
    @State private var waiting: TodayStoryLinkRequest?
    @Environment(\.appSceneID) private var sceneID
    @Environment(RootTabModel.self) private var rootTabs: RootTabModel?

    private static let longestWait: Duration = .seconds(4)

    func body(content: Content) -> some View {
        content
            .onChange(of: request, initial: true) { _, _ in take() }
            .onChange(of: resolved) { _, _ in take() }
            .onChange(of: aroundYou.page?.magazine != nil) { _, _ in take() }
            .navigationDestination(item: $pushed) { request in
                LinkedStoryReader(key: request.key) { pushed = nil }
                    .environment(\.storyFromChat, request.fromChat)
                    .toolbar(.hidden, for: .navigationBar)
            }
            .onChange(of: pushed) { _, now in if now == nil { rootTabs?.leftChatCard(in: .today) } }
    }

    /// The link for this window's Today: with two windows, the one in use opens it.
    private var request: TodayStoryLinkRequest? {
        AppScenes.shared.waiting(links.request, in: sceneID)
    }

    private func take() {
        guard let request else { return }
        // A chat's story opens on its own at every width: its Back is the chat's.
        if !request.fromChat, aroundYou.available, aroundYou.page?.magazine != nil {
            links.taken(request)
            pushed = nil
            half = .around
            aroundYou.magazine.openFromLink(request)
            return
        }
        // Still finding the place, or reading its Around you: wait for it, a moment at most.
        guard resolved, request.fromChat || !hasPlace || aroundYou.page != nil else {
            waitAtMost(for: request)
            return
        }
        links.taken(request)
        pushed = request
    }

    private func waitAtMost(for request: TodayStoryLinkRequest) {
        guard waiting != request else { return }
        waiting = request
        Task { @MainActor in
            try? await Task.sleep(for: Self.longestWait)
            waiting = nil
            // Taken meanwhile (the magazine came), another link came after it, or another window has it now.
            guard self.request == request else { return }
            links.taken(request)
            pushed = request
        }
    }
}

/// The claim's Waiting Room: its checklist, documents and withdraw.
@MainActor
private func openClaimStatus(_ claim: OwnershipClaimDTO) {
    DeepLinkRouter.shared.handle(path: "/homes/\(claim.homeId)/waiting-room")
}

/// A claim in review whose Home's public view can't be read (an older server,
/// or a closed Home): the address claimed and when Today fills in, with the
/// claim's status. Words match web's Place pages and Android.
private struct TodayClaimInReviewCard: View {
    let claim: OwnershipClaimDTO

    var body: some View {
        VStack(spacing: 10) {
            ZStack {
                RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Theme.Color.homeBg)
                Icon(.clock, size: 28, strokeWidth: 2, color: Theme.Color.home)
            }
            .frame(width: 56, height: 56)
            Text("Your claim is in review")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(Self.claimPendingMessage(claim))
                .font(.system(size: 14))
                .lineSpacing(3)
                .multilineTextAlignment(.center)
                .foregroundStyle(Theme.Color.appTextSecondary)
            PrimaryButton(title: "Check status") { openClaimStatus(claim) }
        }
        .padding(24)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
        .padding(.horizontal, 16)
        .frame(maxHeight: .infinity, alignment: .top)
        .accessibilityIdentifier("addressTodayClaimInReview")
    }

    /// "You claimed 901 C Street, Vancouver, WA. Today fills in here once a
    /// Pantopus reviewer approves your claim."
    static func claimPendingMessage(_ claim: OwnershipClaimDTO) -> String {
        let claimed = claim.home?.street.map { street in
            "You claimed \([street, claim.home?.locality].compactMap { $0 }.joined(separator: ", ")). "
        } ?? ""
        return claimed + "Today fills in here once a Pantopus reviewer approves your claim."
    }
}

/// The loaded Today content, driven by the same view model as the Place
/// detail page so the calendar's pickup-day picker keeps working.
private struct AddressTodayLoaded: View {
    @Environment(RootTabModel.self) private var rootTabs
    @State var viewModel: PlaceDetailViewModel
    let savedPlace: SavedPlaceDTO?
    /// A claim in review: this is the claimed address's public view, its status on top.
    let claim: OwnershipClaimDTO?
    let needsYou: TodayNeedsYouModel
    /// The simpler Today's list; nil while its switch is off.
    let now: NeedsYouNowModel?
    @Binding var nowPage: TodayNowPage?
    let nowPages: PagesOver
    /// The place's Around you magazine: its first two stories are "Top local briefs around you".
    let localBriefs: AroundYouMagazineModel
    let dayBrief: TodayDayBriefModel?
    /// The assistant about this day, opened over or beside the whole tab.
    @Binding var askTopic: AIAskTopic?
    let onAddHome: () -> Void
    /// An area's "Add your address" (TABCARD 4a): Place's address-first screen.
    let onAddAddress: (() -> Void)?
    let onResolvePlace: () async -> Void
    let onRefreshAround: () async -> Void
    let onOpenPlace: () -> Void
    var onFind: ((IdeaWant) -> Void)?
    @State private var scope = HomeClaimSessionScope(api: .shared)
    @State private var savedAnchorMatches = false
    @State private var sessionChanged = false
    /// An agenda task opened over Today: Back comes back here.
    @State private var openedTask: TodayOpenedTask?

    var body: some View {
        Group {
            if sessionChanged {
                ErrorState(message: "Your session changed. Reopen Today to continue.") { await onResolvePlace() }
            } else {
                switch viewModel.state {
                case .loading:
                    skeleton
                case let .loaded(intel):
                    ScrollViewReader { proxy in
                        loadedScroll(intel)
                            // Tapping Today again on its page goes back to the top.
                            .onChange(of: rootTabs.todayReselected) { _, _ in
                                withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo(Self.topAnchor, anchor: .top) }
                            }
                    }
                case let .error(message):
                    if viewModel.accessDenied, let claim {
                        TodayClaimInReviewCard(claim: claim)
                    } else if viewModel.accessDenied {
                        PlaceDeniedState()
                    } else if let now {
                        TodayCouldNotLoad(now: extras(now), onAsk: { ask() }, onTryAgain: { await viewModel.refresh() })
                    } else {
                        ErrorState(message: message) { await viewModel.refresh() }
                    }
                }
            }
        }
        .refreshFailureToast($viewModel.refreshFailureMessage)
        .navigationDestination(item: $openedTask) { task in
            TodayTaskPage(homeId: task.homeId, taskId: task.taskId)
                .pushedPage(task)
        }
        .task {
            guard scope.isCurrent else { sessionChanged = true
                return
            }
            // Coming back shows the last copy; the store fetches it again
            // quietly once out of date (Today: 10 minutes, and at midnight).
            await viewModel.refreshIfStale()
            guard scope.isCurrent else { sessionChanged = true
                return
            }
            await loadSavedAnchor()
        }
    }

    private static let topAnchor = "today.top"

    @ViewBuilder private var skeleton: some View {
        if now == nil { TodaySkeleton() } else { TodayNowSkeleton { ask() } }
    }

    private func ask() {
        // A saved place or an area has no Home to ask about.
        let homeId = viewModel.savedPlaceId == nil && viewModel.area == nil ? viewModel.homeId : nil
        askTopic = .today(homeId: homeId)
    }

    private func extras(_ now: NeedsYouNowModel) -> TodayNowExtras {
        TodayNowExtras(model: now, page: $nowPage, homeId: viewModel.calendarHomeId, tabs: rootTabs, pages: nowPages)
    }

    private func loadedScroll(_ intel: PlaceIntelligence) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Color.clear.frame(height: 0).id(Self.topAnchor)
                // Plans cards (with `plans` on), the saved place's reminders row and Ask
                // Pantopus come with the tab; the assistant reads a claimed Home's public view.
                PlaceTodayDetailContent(
                    intel: intel,
                    vm: viewModel,
                    showHomeRadon: savedPlace == nil && claim == nil && viewModel.area == nil,
                    onOpenBallot: onOpenPlace,
                    tab: TodayTabExtras(
                        savedPlace: savedPlace != nil,
                        onAddHome: onAddHome,
                        onAsk: { ask() },
                        onOpenTask: { homeId, taskId in openedTask = TodayOpenedTask(homeId: homeId, taskId: taskId) },
                        needsYou: needsYou,
                        now: now.map { extras($0) },
                        lead: claim != nil || savedAnchorMatches ? AnyView(lead) : nil,
                        onAddAddress: onAddAddress,
                        localBriefs: localBriefs,
                        dayBrief: dayBrief,
                        onFind: onFind
                    )
                )
            }
            .padding(.horizontal, 16)
            .padding(.bottom, Spacing.s10)
        }
        .placeColumnsWiden()
        // The home-screen widget shows what Today just showed for this place.
        .task(id: WidgetSource(intel: intel, fallback: viewModel.fallbackCalendar)) {
            // Not for an area: the widget shows a Home or a saved address.
            guard scope.isCurrent, viewModel.area == nil,
                  PlaceStoreReads.allowsCopy(homeId: viewModel.homeId, savedPlaceId: viewModel.savedPlaceId) else {
                WidgetSnapshotStore.shared.clearToday()
                return
            }
            WidgetSnapshotStore.shared.writeToday(TodayWidgetSnapshot(intel: intel, viewModel: viewModel))
        }
        .refreshable {
            guard scope.isCurrent else { sessionChanged = true
                return
            }
            await viewModel.refresh()
            guard scope.isCurrent else { sessionChanged = true
                return
            }
            await needsYou.load()
            await now?.load(.shown)
            await loadSavedAnchor()
            await onRefreshAround()
        }
    }

    /// The claim's status or the saved place's chip, above the day.
    private var lead: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let claim {
                // My homes' words for what the claim waits on; its Waiting Room has the steps.
                PlaceVerifyBanner(
                    icon: .clock,
                    message: claim.reviewSentence,
                    action: "Check claim status",
                    identifier: "today.claimBanner"
                ) { openClaimStatus(claim) }
                    .padding(.bottom, 12)
            }
            if savedAnchorMatches {
                StatusChip("Saved place · Only you", variant: .neutral)
                    .padding(.bottom, 4)
            }
        }
    }

    private func checkSavedAnchor() async throws -> Bool {
        guard let savedPlace else { return false }
        try scope.requireCurrent()
        let today: HubTodayPayload = try await APIClient.shared.request(HubEndpoints.today())
        try Task.checkCancellation()
        try scope.requireCurrent()
        guard today.isRenderable, let location = today.location,
              location.source == "saved_place", let latitude = location.latitude, let longitude = location.longitude else { return false }
        return abs(latitude - savedPlace.latitude) < 0.000001 && abs(longitude - savedPlace.longitude) < 0.000001
    }

    private func loadSavedAnchor() async {
        guard savedPlace != nil else { return }
        savedAnchorMatches = false
        do {
            savedAnchorMatches = try await checkSavedAnchor()
        } catch {
            if !scope.isCurrent { sessionChanged = true }
        }
    }
}

/// Today while it loads: Place's detail placeholders, in two columns where the day will have two.
private struct TodaySkeleton: View {
    var body: some View {
        ScrollView {
            PlaceColumns(groupsOnPhones: true) {
                VStack(alignment: .leading, spacing: 10) {
                    PlaceSkeleton(width: 96, height: 11)
                        .padding(.top, 26)
                    PlaceSkeleton(widthFraction: 1, height: 96, radius: 16)
                    PlaceSkeleton(widthFraction: 1, height: 96, radius: 16)
                }
                .placeColumn(.leading, order: 0, trimsTop: 26)
                // Level with the first card beside it in two columns.
                PlaceSkeleton(widthFraction: 1, height: 96, radius: 16)
                    .modifier(PlaceColumnGap(oneColumn: 10, twoColumns: 21))
                    .placeColumn(.trailing, order: 1)
            }
            .padding(.horizontal, 16)
        }
        .placeColumnsWiden()
        .accessibilityLabel("Loading section details")
    }
}

/// A household task opened from Today's agenda.
private struct TodayOpenedTask: Hashable {
    let homeId: String
    let taskId: String
}

/// The task's page over Today, as Place shows it, with its editor over it.
struct TodayTaskPage: View {
    let homeId: String
    let taskId: String
    @State private var editing = false

    var body: some View {
        HouseholdTaskDetailView(homeId: homeId, taskId: taskId) { editing = true }
            .readableColumn()
            .navigationDestination(item: $editing.asPage) { _ in
                // The editor draws its own Close and Save, so the stack's bar stays hidden (as in Place).
                AddHouseholdTaskFormView(homeId: homeId, taskId: taskId) { editing = false }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage([homeId, taskId])
            }
    }
}

/// What the Today widget's snapshot is built from; a change rewrites it.
private struct WidgetSource: Equatable {
    let intel: PlaceIntelligence
    let fallback: PlaceAddressCalendarData?
}
