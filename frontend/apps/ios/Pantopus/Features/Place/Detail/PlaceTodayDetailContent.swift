//
//  PlaceTodayDetailContent.swift
//  Pantopus
//
//  C3 — Today: the Today tab's content and Place's Today page (the November
//  2026 redesign). Top to bottom: any active advisory (`TodayAdvisories`),
//  the living sky (`TodaySky`) with the hours ahead (`TodayHourlyStrip`),
//  "Coming up at home" (`TodayAgenda`) with the two-week address calendar
//  one tap away, air quality and daylight, "Good day for…"
//  (`TodayConditions`), the ballot, then two folded rows: home setup (the
//  pickup editor and the radon card on demand) and "Sources and full
//  conditions" (the daily forecast, the AQI gauge, every alert and the sun's
//  arc). The tab adds its Plans cards, the saved-place reminders row and Ask
//  Pantopus, and the Christmas countdown above "Coming up at home" while
//  cards are open (`ChristmasCountdownCard`); for a city kept before an
//  address (TABCARD 4a), "Add your address for the rest" last. Parity twin
//  of Android's `PlaceTodayDetailContent`.
//

import Observation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import UserNotifications

// swiftlint:disable multiline_arguments file_length

/// What only the Today tab adds: its Plans cards, the saved-place reminders
/// row and the Ask Pantopus entry (Place's Today page has Ask in its header).
struct TodayTabExtras {
    /// A saved place without a home: reminders need the home on Pantopus.
    var savedPlace = false
    let onAddHome: () -> Void
    let onAsk: () -> Void
    /// Opens an agenda task over Today, so Back comes back here (as on
    /// Android). Without it the task opens in the Place tab.
    var onOpenTask: ((_ homeId: String, _ taskId: String) -> Void)?
    /// Needs you (AI phase 3): right under the house and the quick strip, above the hours ahead (spec 2.1).
    var needsYou: TodayNeedsYouModel?
    /// The simpler Today (`taken_care_of`, 2026-12-24): the Ask bar and one thing at a time in place of the quick strip
    /// and the card above; nil while its switch is off, and Today is what it was.
    var now: TodayNowExtras?
    /// What the tab says first about the place (a claim's status, "Saved place"): first in the leading column.
    var lead: AnyView?
    /// A city kept before an address (TABCARD 4a): "Add your address for the rest", last on the page.
    var onAddAddress: (() -> Void)?
    /// "Top local briefs around you" (Around you Magazine): under the sky, as the web shows them under the weather; the
    /// place's own magazine holds them.
    var localBriefs: AroundYouMagazineModel?
    /// Today's long brief ("Your day", 2026-12-04): first in the briefs card, for a home or a saved address.
    var dayBrief: TodayDayBriefModel?
    /// "Finding things" on a city's Today, before an address: the four choices under the Ask bar.
    var onFind: ((IdeaWant) -> Void)?
}

struct PlaceTodayDetailContent: View {
    let intel: PlaceIntelligence
    let vm: PlaceDetailViewModel
    /// Takes the Ballot P0 card's "Open your ballot" to the Place card;
    /// without it the button is left out.
    var onOpenBallot: (() -> Void)?
    var showHomeRadon = false
    var tab: TodayTabExtras?
    @Environment(RootTabModel.self) var rootTabs
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var radonState: RadonTodayState?
    @State private var pickupOpenTrigger = 0
    /// The calendar opens with its pickup editor (home setup's "Set pickup days").
    @State private var startsPicking = false
    /// "Coming up at home" shows the two-week calendar instead of the list.
    @State private var showsCalendar = false
    @State private var setupOpen = false
    @State private var radonItemOpen = false
    @State private var conditionsOpen = false
    @State private var agenda = TodayAgendaModel()
    @State private var governments: BallotGovernmentsSheet?
    /// The pickup schedule just saved here, in a sentence: the calendar's green box, until the person leaves.
    @State private var pickupSaved: PickupSavedNote?
    /// The pickup entry lit for about three seconds after a save (an event's id).
    @State private var litPickup: String?
    /// Today's Plans cards' plans: the cards draw them, and the house's lantern stands for the first.
    @State var plansToday = PlansTodayModel()
    /// The house on Today's question: "Yes, remind me" is saving, what went wrong, and the reminder question
    /// shown when the phone's notifications turned out to be off (true) or the reminder could not be turned on.
    @State private var houseSaving = false
    @State private var houseError: String?
    @State private var reminderHelp: Bool?

    var radonAvailable: Bool {
        vm.section(.leadRadon, in: intel)?.leadRadon?.radonZone.map { (1...3).contains($0) } ?? false
    }

    var needsPickup: Bool {
        guard let section = vm.section(.addressCalendar, in: intel) else { return false }
        if [.ready, .stale, .partial].contains(section.status) { return section.addressCalendar?.needsPickupDay ?? false }
        return section.status == .unavailable && vm.fallbackCalendar?.needsPickupDay == true
    }

    init(
        intel: PlaceIntelligence,
        vm: PlaceDetailViewModel,
        showHomeRadon: Bool = false,
        onOpenBallot: (() -> Void)? = nil,
        tab: TodayTabExtras? = nil
    ) {
        self.intel = intel
        self.vm = vm
        self.showHomeRadon = showHomeRadon
        self.onOpenBallot = onOpenBallot
        self.tab = tab
    }

    /// One order on both apps: what matters now, what's coming up, then the
    /// optional setup and the full detail.
    var body: some View {
        ScrollViewReader { proxy in
            sections(proxy: proxy)
                .task(id: vm.calendarHomeId) { await loadRadonState() }
                .task(id: radonRequestKey) { openRequestedRadon(proxy: proxy) }
                .task(id: agendaKey) {
                    if await agenda.load(homeId: taskHomeId, plans: tab != nil) { tab?.now?.model.agendaWasRead() }
                }
                .task(id: rootTabs.pickupEditorHomeId) { openRequestedPickupEditor(proxy: proxy) }
                .task(id: rootTabs.todayPickupLitHomeId) { showRequestedPickup(proxy: proxy) }
                .onDisappear { radonState?.suspend() }
                .onChange(of: showsCalendar) { _, shows in if !shows { startsPicking = false } }
                .onChange(of: rootTabs.selected) { (_: RootTab, tab: RootTab) in
                    resumeRadon(tab == .today)
                    // Another tab: the person left the screen the box was on.
                    pickupSaved = nil
                }
                .onChange(of: scenePhase) { (_: ScenePhase, phase: ScenePhase) in
                    // Permission alerts and Control Center must not close an unfinished form.
                    if phase == .inactive { return }
                    if radonState?.choosingReport == true, phase != .background { return }
                    resumeRadon(phase == .active && rootTabs.selected == .today)
                }
                .onChange(of: AppLockManager.shared.isLocked) { (_: Bool, locked: Bool) in
                    resumeRadon(!locked && rootTabs.selected == .today)
                }
                .sheet(item: $governments) { sheet in
                    BallotGovernmentsView(governments: sheet.governments, address: intel.place.line1) { governments = nil }
                        .presentationDragIndicator(.hidden)
                        .presentationSizingPageFittedOnIPad()
                }
        }
    }

    @ViewBuilder
    private func sections(proxy: ScrollViewProxy) -> some View {
        if let now = tab?.now {
            todaySectionsNow(now, proxy: proxy)
        } else {
            todaySections(proxy: proxy)
        }
    }

    /// One column in this order; where two fit, the day outside (advisories, the sky with the quick strip and Needs you
    /// under it, the sun, air, "Good day for…" and the full conditions) beside the day at home (what do you need, the
    /// agenda, plans, the ballot, setup and Ask).
    private func todaySections(proxy: ScrollViewProxy) -> some View {
        PlaceColumns(groupsOnPhones: true) {
            if let lead = tab?.lead {
                lead.placeColumn(.leading, order: 0)
            }
            VStack(alignment: .leading, spacing: 0) {
                advisories
                sky(proxy: proxy)
                sunCard
                skyShare
                if let localBriefs = tab?.localBriefs {
                    TodayLocalBriefsCard(magazine: localBriefs, dayBrief: tab?.dayBrief)
                }
            }
            .placeColumn(.leading, order: 1, trimsTop: outsideTop)
            VStack(alignment: .leading, spacing: 0) {
                // "What do you need?" (Track A dispatch), only while it is on for the person.
                if tab != nil, DispatchFlags.shared.isOn {
                    DispatchNeedEntry(homeId: vm.calendarHomeId)
                        .padding(.top, houseOn ? 0 : Spacing.s3)
                }
                // Christmas 1 to 45 days away while cards are open (TABCARD): the tab's countdown, above the agenda.
                if tab != nil, let days = ChristmasCountdownCard.days(open: HolidayCardDoors.shared.isOpen) {
                    ChristmasCountdownCard(days: days) { rootTabs.openChristmasCard() }
                        .padding(.top, 24)
                }
                agendaSection(proxy: proxy)
                // The person's plans today (Directions, On my way, Message guests) right under the agenda.
                if tab != nil, PlansFlags.shared.plans {
                    PlansTodayCards(gapAbove: true, model: plansToday)
                }
            }
            .placeColumn(.trailing, order: 2, trimsTop: homeTop)
            VStack(alignment: .leading, spacing: 0) {
                airTile(proxy: proxy)
                goodDay
            }
            .placeColumn(.leading, order: 3)
            VStack(alignment: .leading, spacing: 0) {
                ballotWeek
                setup(proxy: proxy)
            }
            .placeColumn(.trailing, order: 4)
            fullConditions
                .placeColumn(.leading, order: 5)
            if let tab {
                AskPantopusBox(action: tab.onAsk)
                    .padding(.top, 24)
                    .placeColumn(.trailing, order: 6)
            }
            if let addAddress = tab?.onAddAddress {
                TodayAreaAddAddressCard(action: addAddress)
                    .padding(.top, 24)
                    .placeColumn(.trailing, order: 7)
            }
        }
    }

    /// The space above whatever starts the day outside, left out where it starts its column, so both columns start
    /// level: the advisories, the sky, or the Weather heading while there is no reading.
    var outsideTop: CGFloat {
        if vm.section(.alerts, in: intel) != nil, !activeAlerts.isEmpty { return Spacing.s1 }
        guard let weather = vm.section(.weather, in: intel) else { return Spacing.s3 }
        let ready = weather.weather != nil && (weather.status == .ready || weather.status == .stale)
        return ready ? Spacing.s3 : PlaceDetailSectionLabel.topSpace
    }

    /// The space above whatever starts the day at home: "What do you need?", else a section's heading.
    private var homeTop: CGFloat {
        if tab != nil, DispatchFlags.shared.isOn { return houseOn ? 0 : Spacing.s3 }
        return Spacing.s6
    }

    /// The household tasks "Coming up at home" shows (its week, or its "Next" row after an
    /// empty week), which Needs you leaves out.
    var agendaTaskIds: Set<String> {
        let inputs = agendaInputs(calendarCardData(vm.section(.addressCalendar, in: intel)))
        var rows = TodayAgenda.items(inputs)
        if rows.isEmpty, let next = TodayAgenda.next(inputs) { rows = [next] }
        return Set(rows.compactMap { item in
            item.id.hasPrefix("task:") ? String(item.id.dropFirst(5)).lowercased() : nil
        })
    }

    /// The agenda reloads its tasks and plans whenever the place's copy does, and when "Needs you" has saved one as done.
    private var agendaKey: String {
        "\(taskHomeId ?? "")|\(tab != nil)|\(vm.loadedAt?.timeIntervalSince1970 ?? 0)|\(tab?.now?.model.savedCount ?? 0)"
    }

    /// The Home whose tasks this viewer may read: household roles only (older
    /// servers name no role; a refusal then shows no rows).
    var taskHomeId: String? {
        guard ["owner", "renter", "member"].contains(intel.viewer?.role ?? "owner") else { return nil }
        return vm.calendarHomeId
    }

    var skyCalendar: Calendar {
        var calendar = Calendar.autoupdatingCurrent
        if let placeTimeZone { calendar.timeZone = placeTimeZone }
        return calendar
    }

    /// The place's zone; while it is unknown no clock time is shown for it.
    var placeTimeZone: TimeZone? {
        intel.timeZone.flatMap(TimeZone.init(identifier:))
    }

    func placeTime(_ iso: String?) -> String? {
        placeTimeZone.flatMap { PlacePresentation.fmtTime(iso, timeZone: $0) }
    }

    /// Scrolls once the layout has caught up (a section may have just opened).
    func scrollTo(_ id: String, proxy: ScrollViewProxy, anchor: UnitPoint = .top) {
        Task { @MainActor in
            await Task.yield()
            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.3)) { proxy.scrollTo(id, anchor: anchor) }
        }
    }

    private func loadRadonState() async {
        guard showHomeRadon, let homeId = vm.calendarHomeId else { return }
        // Inside Today's fresh window the same answer carries on (no request).
        if let current = radonState, current.homeId == homeId, current.resumeIfFresh() { return }
        radonState?.suspend()
        let current = RadonTodayState(homeId: homeId, showing: radonState)
        radonState = current
        if radonAvailable { await current.load() }
    }

    private func resumeRadon(_ active: Bool) {
        if active, radonState?.context.active == true { return }
        if !active { radonState?.suspend() }
        guard active, showHomeRadon, let homeId = vm.calendarHomeId else { return }
        if let current = radonState, current.homeId == homeId, current.resumeIfFresh() { return }
        let current = RadonTodayState(homeId: homeId, showing: radonState)
        radonState = current
        if radonAvailable { Task { await current.load() } }
    }
}

// MARK: - What it is like now

extension PlaceTodayDetailContent {
    var activeAlerts: [PlaceWeatherAlert] {
        guard let alerts = vm.section(.alerts, in: intel), alerts.status == .ready || alerts.status == .stale else { return [] }
        return alerts.alerts?.active ?? []
    }

    /// The air reading for the sky: smoke veils it, and bad air leads the card.
    var skyAir: SkyAir? {
        guard let air = liveAir else { return nil }
        return SkyAir(aqi: air.index, label: air.categoryLabel, smoky: air.dominantPollutant == "pm25")
    }

    var liveAir: PlaceAirQualityData? {
        guard let section = vm.section(.airQuality, in: intel), section.status == .ready || section.status == .stale else { return nil }
        return section.airQuality
    }

    var sunData: PlaceSunriseSunsetData? {
        vm.section(.sunriseSunset, in: intel)?.sunriseSunset
    }

    /// The address calendar's upcoming dates, live or from the fallback load.
    var calendarEvents: [PlaceCalendarEvent] {
        if let calendar = vm.section(.addressCalendar, in: intel), let data = calendar.addressCalendar,
           [.ready, .stale, .partial].contains(calendar.status) {
            return data.upcoming
        }
        return vm.fallbackCalendar?.upcoming ?? []
    }

    /// The household's home in the sky, drawn from its county record when the
    /// Your Home section carries one.
    var skyHome: SkyHome {
        let yourHome = vm.section(.yourHome, in: intel)?.yourHome
        return SkyHome(shape: yourHome?.house, homeType: yourHome?.homeType)
    }

    /// The alerts the advisory card at the top draws, as `advisories` draws it (its first two; the rest open from its
    /// "Show all"): the hourly strip leaves out their bands on Today.
    var alertsInAdvisory: Set<String> {
        guard vm.section(.alerts, in: intel) != nil, !activeAlerts.isEmpty else { return [] }
        return Set(TodayAlerts.ranked(activeAlerts).prefix(2).map(\.id))
    }

    /// Active advisories at the top; nothing there when there are none (and an
    /// alerts check that couldn't run says so under Sources and full conditions).
    @ViewBuilder
    var advisories: some View {
        if let alerts = vm.section(.alerts, in: intel), !activeAlerts.isEmpty {
            TodayAdvisorySummary(
                alerts: TodayAlerts.ranked(activeAlerts),
                source: alerts.source,
                calendar: skyCalendar,
                town: TodayAlerts.town(city: intel.place.city, state: intel.place.state)
            )
        }
    }

    @ViewBuilder
    func sky(proxy: ScrollViewProxy) -> some View {
        if let weather = vm.section(.weather, in: intel) {
            if let data = weather.weather, weather.status == .ready || weather.status == .stale {
                skyPicture(data, proxy: proxy)
                    .padding(.top, 12)
                underSky(proxy: proxy, picture: true)
                hoursAhead(data)
                    .padding(.top, 8)
                skyFooter(weather, proxy: proxy)
            } else {
                PlaceDetailSectionLabel(text: "Weather")
                vm.fallbackCard(weather)
                underSky(proxy: proxy, picture: false)
            }
        } else {
            underSky(proxy: proxy, picture: false)
        }
    }

    func skyPicture(_ data: PlaceWeatherData, proxy: ScrollViewProxy) -> some View {
        TodaySkyHero(
            data: data,
            sun: sunData,
            pickups: calendarEvents,
            air: skyAir,
            home: skyHome,
            streetLights: SkyStreet.lights(vm.section(.blockDensity, in: intel)?.blockDensity?.bucket.rawValue),
            calendar: skyCalendar,
            onBins: { scrollTo("todayAddressCalendar", proxy: proxy) },
            house: skyHouse,
            growsWithWidth: tab?.now != nil
        )
    }

    /// On Today the strip leaves out the band of an alert the advisory card above already draws (spec 2.1's
    /// de-dupe); any other alert keeps its band, and every hour, the rain line and the spoken summary stay.
    func hoursAhead(_ data: PlaceWeatherData) -> some View {
        TodayHourlyStrip(
            weather: data,
            sun: sunData,
            alerts: activeAlerts,
            calendar: skyCalendar,
            alertsShownAbove: tab == nil ? [] : alertsInAdvisory
        )
    }

    /// Right under the house, above the hours ahead (spec 2.1, 2026-12-20): Ask Pantopus, Order & Book, Pay and Post,
    /// the house's question while it applies, then "Needs you", whichever way Today is drawn and also while the weather
    /// couldn't be read. Place's own Today page has none of them.
    @ViewBuilder
    private func underSky(proxy: ScrollViewProxy, picture: Bool) -> some View {
        if let tab {
            TodayQuickStrip(onAsk: tab.onAsk)
            if picture, houseOn { houseQuestion(proxy: proxy) }
            if let needsYou = tab.needsYou { needsYouCard(needsYou, proxy: proxy) }
        }
    }

    /// "Open-Meteo · 1:21 AM" and "Weather details", on one line when they fit.
    func skyFooter(_ weather: PlaceSectionEnvelope, proxy: ScrollViewProxy) -> some View {
        let source = skySource(weather)
        let note = Text(source)
            .font(Theme.Font.caption)
            .foregroundStyle(Theme.Color.appTextMuted)
            .accessibilityLabel(source)
        return ViewThatFits(in: .horizontal) {
            HStack(spacing: 14) {
                note.lineLimit(1)
                Spacer(minLength: 0)
                weatherDetails(proxy: proxy)
            }
            VStack(alignment: .leading, spacing: 0) {
                note.fixedSize(horizontal: false, vertical: true).padding(.top, 8)
                weatherDetails(proxy: proxy)
            }
        }
        .padding(.top, 2)
    }

    /// "Open-Meteo · 1:21 AM": where the weather comes from and when it was read.
    private func skySource(_ weather: PlaceSectionEnvelope) -> String {
        [weather.source ?? "Source unavailable", placeTime(weather.asOf)].compactMap { $0 }.joined(separator: " · ")
    }

    private func weatherDetails(proxy: ScrollViewProxy) -> some View {
        PlaceInlineAction(title: "Weather details", identifier: "today.weatherDetails") {
            openConditions("todayFullForecast", proxy: proxy)
        }
    }

    /// Share, under the sun card: today's sky as this screen shows it, as a
    /// picture or a clip (`SkyShareCard`).
    @ViewBuilder
    var skyShare: some View {
        if let weather = vm.section(.weather, in: intel), let data = weather.weather,
           weather.status == .ready || weather.status == .stale, !intel.place.city.isEmpty {
            SkyShareButton(card: SkyShareCard(
                weather: data,
                sun: sunData,
                air: skyAir,
                city: intel.place.city,
                state: intel.place.state,
                source: skySource(weather),
                calendar: skyCalendar
            ))
            .padding(.top, 2)
        }
    }

    /// Sunrise, sunset and the sun's path, right under the weather.
    @ViewBuilder
    var sunCard: some View {
        if let sun = vm.section(.sunriseSunset, in: intel) {
            if let data = sun.sunriseSunset {
                let weather = vm.section(.weather, in: intel).flatMap { $0.status == .ready || $0.status == .stale ? $0.weather : nil }
                TodaySunArcCard(data: data, calendar: skyCalendar, weather: weather?.conditionCode)
                    .padding(.top, 12)
            } else {
                PlaceDetailSectionLabel(text: "Sun")
                vm.fallbackCard(sun)
            }
        }
    }

    /// Opens "Sources and full conditions" and goes to one of its parts.
    func openConditions(_ id: String, proxy: ScrollViewProxy) {
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.25)) { conditionsOpen = true }
        scrollTo(id, proxy: proxy)
    }

    @ViewBuilder
    func airTile(proxy: ScrollViewProxy) -> some View {
        if let air = vm.section(.airQuality, in: intel) {
            TodayAirTile(air: air, timeZone: placeTimeZone) { openConditions("todayFullAir", proxy: proxy) }
        }
    }

    /// Verdicts, not readings. Silent when there is nothing to answer — an
    /// empty verdict list is worse than none.
    @ViewBuilder
    var goodDay: some View {
        if let goodDay = vm.section(.goodDayTo, in: intel), let data = goodDay.goodDayTo, !data.tiles.isEmpty,
           goodDay.status == .ready || goodDay.status == .stale {
            PlaceSectionHeading(title: "Good day for…")
            TodayGoodDayList(tiles: data.tiles, limits: limitingConditions)
            PlaceSourceNote(name: "Derived from today's conditions", asOf: placeTime(goodDay.asOf))
        }
    }

    /// What on this screen limits an outdoor yes: an advisory in effect before
    /// the day ends, and air at moderate or worse.
    var limitingConditions: [String] {
        let now = Date()
        let tomorrow = skyCalendar.date(byAdding: .day, value: 1, to: skyCalendar.startOfDay(for: now)) ?? now.addingTimeInterval(86400)
        var limits = TodayAlerts.ranked(activeAlerts)
            .filter { TodayAlerts.overlaps($0, from: now, to: tomorrow, now: now) }
            .map { alert -> String in
                let window = TodayAlerts.window(alert, now: now, calendar: skyCalendar)
                return "\(alert.event) \(window.prefix(1).lowercased())\(window.dropFirst())"
            }
        if let air = liveAir, air.category != .good, air.category != .unknown {
            limits.append("\(air.categoryLabel.lowercased()) air (\(air.index))")
        }
        return limits
    }

    /// Ballot P0 (ballot_p0): ballot week and "Moved this year?", only when
    /// the server says either applies; its dates are also agenda rows.
    @ViewBuilder
    var ballotWeek: some View {
        if let card = ballotCard, BallotTodayCard.applies(card) {
            BallotTodayCard(card: card, onOpenBallot: onOpenBallot)
                .padding(.top, 24)
        }
    }

    var ballotCard: BallotSummary? {
        guard let election = vm.section(.civicElection, in: intel), election.status == .ready else { return nil }
        return election.civicElection?.ballotCard
    }
}

// MARK: - The house on Today (JOURNEYS section 3)

extension PlaceTodayDetailContent {
    /// The switch is on, this is the Today tab, and it shows a home or a saved address.
    var houseOn: Bool {
        tab != nil && TodayHouseSwitch.shared.isOn && (vm.calendarHomeId != nil || vm.savedPlaceId != nil)
    }

    /// Unopened mail, the count the Mail tab's badge shows (none where the Mailbox is off).
    private var unopenedMail: Int {
        LaunchFeatures.mailbox ? MailBadgeStore.shared.unopened : 0
    }

    /// The first of Today's Plans cards' plans (only where Plans is on).
    private var firstPlanToday: PlanCardDTO? {
        PlansFlags.shared.plans ? (plansToday.hosting + plansToday.going + plansToday.recent).first : nil
    }

    /// What is true now for the picture, and what each thing opens.
    var skyHouse: SkyHouseButtons? {
        guard houseOn else { return nil }
        let first = tab?.needsYou?.shown(hidingTaskIds: agendaTaskIds).first
        // The simpler Today's note is the thing that leads, whatever it is.
        let lead = tab?.now?.model.lead
        let hasNote = tab?.now == nil ? first != nil : lead != nil
        let plan = firstPlanToday
        let words = (tab?.now == nil ? [first?.title, first?.subtitle] : [lead?.title, lead?.subtitle])
            .compactMap(\.self).filter { !$0.isEmpty }.joined(separator: ", ")
        var house = SkyHouseButtons()
        house.things = SkyHouseThings(mailbox: LaunchFeatures.mailbox, flagUp: unopenedMail > 0, note: hasNote, lantern: plan != nil)
        house.onMail = { rootTabs.selected = .mail }
        house.noteWords = words.hasSuffix(".") ? String(words.dropLast()) : words
        house.onNote = {
            if let now = tab?.now {
                if let lead { now.open(lead) }
            } else if let first {
                TodayNeedsYouCard.open(first, from: rootTabs, onOpenTask: tab?.onOpenTask)
            }
        }
        house.lanternTitle = plan?.title ?? ""
        house.onLantern = {
            guard let plan else { return }
            PlansStoreReads.seed(plan)
            PlansNavigator.shared.pending = .plan(id: plan.id, intent: .view)
            rootTabs.selected = .plans
        }
        return house
    }

    /// Tomorrow's kinds on a pickup evening ("Garbage and recycling"), as the bins at the curb say it.
    private var pickupTomorrow: String? {
        let now = Date()
        let moment = SkyMoment.at(now, sunrise: sunData?.sunriseClock, sunset: sunData?.sunsetClock, calendar: skyCalendar)
        guard let note = SkyNote.bins(now: now, moment: moment, pickups: calendarEvents, calendar: skyCalendar),
              note.kind == .binsOut else { return nil }
        let list = ListFormatter.localizedString(byJoining: note.bins.map { $0 == "yard_waste" ? "yard waste" : $0 })
        return list.prefix(1).uppercased() + list.dropFirst()
    }

    /// The question's facts: a person with a home, no schedule of the household's own, a general garbage date.
    private var cityPickup: TodayHousePickup? {
        guard vm.calendarHomeId != nil, let card = calendarCardData(vm.section(.addressCalendar, in: intel)) else { return nil }
        return TodayHousePickup(card.data)
    }

    /// Under the picture: the question while it applies.
    @ViewBuilder
    func houseQuestion(proxy: ScrollViewProxy) -> some View {
        if let pickup = cityPickup {
            TodayHouseQuestion(
                pickup: pickup,
                isSaving: houseSaving,
                error: houseError,
                onYes: { await acceptCityPickup(pickup, proxy: proxy) },
                onChange: { openPickupEditor(proxy: proxy) }
            )
            .padding(.top, 12)
        }
    }

    /// "Needs you": in the house's words where the house is, else as it was.
    @ViewBuilder
    func needsYouCard(_ needsYou: TodayNeedsYouModel, proxy: ScrollViewProxy) -> some View {
        if !houseOn {
            TodayNeedsYouCard(model: needsYou, hiddenTaskIds: agendaTaskIds, onOpenTask: tab?.onOpenTask)
        } else {
            TodayNeedsYouCard(
                model: needsYou,
                hiddenTaskIds: agendaTaskIds,
                onOpenTask: tab?.onOpenTask,
                house: TodayNeedsYouHouse(
                    unopenedMail: unopenedMail,
                    onMail: { rootTabs.selected = .mail },
                    pickupKinds: pickupTomorrow,
                    onPickup: { scrollTo("todayAddressCalendar", proxy: proxy) },
                    hasHome: vm.calendarHomeId != nil
                )
            )
            .sheet(isPresented: asksForReminder) { reminderPrimer }
        }
    }

    var asksForReminder: Binding<Bool> {
        Binding(get: { reminderHelp != nil }, set: { if !$0 { reminderHelp = nil } })
    }

    @ViewBuilder var reminderPrimer: some View {
        if let homeId = vm.calendarHomeId {
            PickupReminderPrimer(
                homeId: homeId,
                api: .shared,
                sessionScope: HomeClaimSessionScope(api: .shared),
                startsOff: reminderHelp == true,
                onClose: { reminderHelp = nil },
                onSessionChanged: { reminderHelp = nil }
            )
        }
    }

    /// "Yes, remind me": the general schedule becomes the household's own (the request "Save schedule" sends),
    /// then what the reminder question's "Remind me" does, the phone's own question included; journey 1's
    /// green box then shows on the calendar with the next pickup lit.
    @MainActor
    func acceptCityPickup(_ pickup: TodayHousePickup, proxy: ScrollViewProxy) async {
        guard let homeId = vm.calendarHomeId, !houseSaving else { return }
        houseSaving = true
        houseError = nil
        defer { houseSaving = false }
        let version = calendarCardData(vm.section(.addressCalendar, in: intel))?.data.pickupVersion
        do {
            let request = SetPickupDayRequest(expectedVersion: version, collections: pickup.collections)
            let saved: AddressCalendarResponse = try await APIClient.shared.request(
                AddressCalendarEndpoints.setPickupDay(homeId: homeId, request: request)
            )
            // The editor's own save would ask the reminder question once: this was that answer.
            UserDefaults.standard.set(true, forKey: "pickupPrimer.shown.\(homeId)")
            let scope = HomeClaimSessionScope(api: .shared)
            let reminder = try? await PickupReminders.turnOn(homeId: homeId, api: .shared) { try scope.requireCurrent() }
            await vm.refresh()
            showsCalendar = true
            let note = PickupSavedNote(collections: saved.calendar.pickupSchedule?.collections ?? pickup.collections)
            pickupWasSaved(note, calendar: saved.calendar, proxy: proxy)
            // The schedule is saved either way; the reminder question says what is in the reminder's way.
            if reminder != .on { reminderHelp = reminder == .notificationsOff }
        } catch {
            houseError = "Could not save your pickup schedule. Try again, or choose “Change day”."
        }
    }
}

// MARK: - Coming up at home

extension PlaceTodayDetailContent {
    /// The calendar the agenda and its second view read: the section's, or the
    /// fallback load when the section is unavailable.
    struct CalendarCardData {
        let data: PlaceAddressCalendarData
        let source: String
    }

    func calendarCardData(_ section: PlaceSectionEnvelope?) -> CalendarCardData? {
        guard let section else { return nil }
        if let data = section.addressCalendar, [.ready, .stale, .partial].contains(section.status) {
            return CalendarCardData(data: data, source: section.source ?? "Pantopus registry")
        }
        if section.status == .unavailable, let data = vm.fallbackCalendar {
            return CalendarCardData(data: data, source: "Pantopus registry")
        }
        return nil
    }

    func agendaInputs(_ card: CalendarCardData?) -> TodayAgenda.Inputs {
        let election = vm.section(.civicElection, in: intel)
        let electionData = election?.status == .ready ? election?.civicElection : nil
        return TodayAgenda.Inputs(
            today: card?.data.today ?? SkyNote.dayKey(Date(), calendar: skyCalendar),
            events: card?.data.upcoming ?? [],
            household: vm.calendarHomeId != nil,
            guest: intel.viewer?.role == "nonresident",
            ballot: electionData?.ballotCard,
            election: electionData?.ballotCard == nil ? nil : electionData,
            canOpenBallot: onOpenBallot != nil,
            // The simpler Today shows a task once: the ones "Needs you" has are left out here.
            tasks: taskHomeId == nil ? [] : agenda.tasks.filter { tab?.now?.model.hasTask($0.id) != true },
            homeId: taskHomeId,
            hosting: tab == nil ? [] : agenda.hosting,
            going: tab == nil ? [] : agenda.going,
            calendar: skyCalendar
        )
    }

    /// The next seven days as one list, the two-week calendar one tap away.
    /// A calendar that couldn't be read says so, never "nothing this week".
    @ViewBuilder
    func agendaSection(proxy: ScrollViewProxy) -> some View {
        let section = vm.section(.addressCalendar, in: intel)
        let card = calendarCardData(section)
        let inputs = agendaInputs(card)
        let items = TodayAgenda.items(inputs)
        if section != nil || !items.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                PlaceSectionHeading(title: "Coming up at home", detail: showsCalendar ? "Next two weeks" : "Next 7 days") {
                    if card != nil {
                        PlaceInlineAction(title: showsCalendar ? "Agenda" : "Calendar", identifier: "today.agenda.toggle") {
                            withAnimation(reduceMotion ? nil : .snappy(duration: 0.25)) { showsCalendar.toggle() }
                        }
                    }
                }
                if showsCalendar, let card {
                    AddressCalendarCard(
                        homeId: vm.calendarHomeId,
                        data: card.data,
                        openTrigger: pickupOpenTrigger,
                        startsPicking: startsPicking,
                        saved: pickupSaved,
                        litEvent: litPickup,
                        onSeeToday: seeItInToday,
                        onSaved: { note, calendar in pickupWasSaved(note, calendar: calendar, proxy: proxy) },
                        onChanged: { await vm.refresh() }
                    )
                    PlaceSourceNote(name: card.source, asOf: "next two weeks")
                } else if card != nil || !items.isEmpty {
                    TodayAgendaList(
                        items: items,
                        next: TodayAgenda.next(inputs),
                        lit: litPickup.map(PickupSavedNote.rowAnchor),
                        onAction: { handle($0, proxy: proxy) },
                        onShowCalendar: { showsCalendar = true }
                    )
                }
                if let section, card == nil {
                    vm.fallbackCard(section)
                        .padding(.top, items.isEmpty ? 0 : 8)
                        .task(id: section.status) {
                            if section.status == .unavailable { await vm.loadFallbackCalendar() }
                        }
                }
            }
            .id("todayAddressCalendar")
        }
    }

    func handle(_ action: TodayAgendaItem.Action, proxy: ScrollViewProxy) {
        switch action {
        case .editPickup:
            openPickupEditor(proxy: proxy)
        case let .link(_, url):
            openURL(url)
        case .governments:
            if let found = ballotCard?.governments { governments = BallotGovernmentsSheet(governments: found) }
        case .openBallot:
            onOpenBallot?()
        case let .openTask(homeId, taskId):
            if let open = tab?.onOpenTask {
                open(homeId, taskId)
            } else {
                DeepLinkRouter.shared.handle(path: "/homes/\(homeId)/tasks/\(taskId)")
            }
        case let .openPlan(id):
            if let card = (agenda.hosting + agenda.going).first(where: { $0.id == id }) { PlansStoreReads.seed(card) }
            PlansNavigator.shared.pending = .plan(id: id, intent: .view)
            rootTabs.selected = .plans
        }
    }

    /// The calendar's second view with the pickup editor open, scrolled into view.
    func openPickupEditor(proxy: ScrollViewProxy) {
        guard vm.calendarHomeId != nil else { return }
        startsPicking = true
        showsCalendar = true
        pickupOpenTrigger += 1
        scrollTo("todayAddressCalendar", proxy: proxy)
    }
}

// MARK: - A pickup schedule just saved (JOURNEYS 1)

extension PlaceTodayDetailContent {
    /// The tip card "Your home is set up" asked for this Home's pickup editor: Place's Today page opens on it, once.
    func openRequestedPickupEditor(proxy: ScrollViewProxy) {
        guard tab == nil, let requested = rootTabs.pickupEditorHomeId, requested == vm.calendarHomeId else { return }
        rootTabs.pickupEditorHomeId = nil
        openPickupEditor(proxy: proxy)
    }

    /// "Save schedule" set a schedule: the box shows above the dates and the next pickup's entry is lit.
    /// A cleared schedule takes the box away.
    func pickupWasSaved(_ note: PickupSavedNote?, calendar: PlaceAddressCalendarData, proxy: ScrollViewProxy) {
        pickupSaved = note
        guard note != nil else {
            litPickup = nil
            return
        }
        light(PickupSavedNote.nextPickup(in: calendar.upcoming)?.id)
        scrollTo(AddressCalendarCard.savedAnchor, proxy: proxy, anchor: UnitPoint(x: 0.5, y: 0.2))
    }

    /// "See it in Today", off the Today tab, and only while Today shows this Home.
    var seeItInToday: (() -> Void)? {
        guard tab == nil, let homeId = vm.calendarHomeId else { return nil }
        if let todayHome = HomesStoreReads.peekMyHomes()?.value.defaultHomeId, todayHome != homeId { return nil }
        return {
            // Today's own tip card waits until the entry has been seen (a first visit would cover it).
            GuidanceCenter.shared.holdCards(for: 8)
            rootTabs.todayPickupLitHomeId = homeId
            rootTabs.selected = .today
        }
    }

    /// The Today tab, asked by "See it in Today": "Coming up at home" with the next pickup's entry lit, once.
    func showRequestedPickup(proxy: ScrollViewProxy) {
        guard tab != nil, let requested = rootTabs.todayPickupLitHomeId else { return }
        rootTabs.todayPickupLitHomeId = nil
        guard requested == vm.calendarHomeId else { return GuidanceCenter.shared.holdCards(for: 0) }
        // Clearing the request ends the task that called this, so the rest runs on its own.
        Task { @MainActor in
            // The schedule was saved on another page: this one reads it before showing it.
            await vm.refresh()
            guard case let .loaded(fresh) = vm.state,
                  let card = calendarCardData(vm.section(.addressCalendar, in: fresh)),
                  let next = PickupSavedNote.nextPickup(in: card.data.upcoming) else {
                GuidanceCenter.shared.holdCards(for: 0)
                scrollTo("todayAddressCalendar", proxy: proxy)
                return
            }
            // The week's list has it, or its "Next" row does after an empty week; a later one is on the calendar.
            let row = PickupSavedNote.rowAnchor(next.id)
            let inputs = agendaInputs(card)
            let rows = TodayAgenda.items(inputs)
            showsCalendar = !(rows.contains { $0.id == row } || (rows.isEmpty && TodayAgenda.next(inputs)?.id == row))
            // The scroll, then the three seconds it is lit.
            GuidanceCenter.shared.holdCards(for: 4)
            light(next.id)
            scrollTo(row, proxy: proxy, anchor: .center)
        }
    }

    /// Lit now, and plain again after about three seconds.
    private func light(_ event: String?) {
        litPickup = event
        guard let event else { return }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(3))
            if litPickup == event { litPickup = nil }
        }
    }
}

// MARK: - Home setup (folded)

extension PlaceTodayDetailContent {
    /// Home setup shows: pickup days or the radon question apply, or a saved place's reminders.
    var setupVisible: Bool {
        (needsPickup && vm.calendarHomeId != nil) || radonRelevant || tab?.savedPlace == true
    }

    /// The radon question applies here and this viewer may answer it.
    var radonRelevant: Bool {
        guard showHomeRadon, radonAvailable, let state = radonState, state.homeId == vm.calendarHomeId else { return false }
        return !state.noTaskAccess
    }

    /// Place's risk list asked for this Home's radon question, and whether its answer is known yet.
    var radonRequestKey: String {
        "\(rootTabs.todayRadonHomeId ?? "")|\(radonState?.loaded == true)"
    }

    /// "Next step: Add radon test information" on Place: the setup opens on
    /// the radon question (asked again if put off with "Not now"), once.
    func openRequestedRadon(proxy: ScrollViewProxy) {
        guard tab != nil, let requested = rootTabs.todayRadonHomeId else { return }
        guard requested == vm.calendarHomeId, showHomeRadon else {
            rootTabs.todayRadonHomeId = nil
            return
        }
        guard let state = radonState, state.loaded else { return }
        rootTabs.todayRadonHomeId = nil
        guard radonRelevant else { return }
        if state.task == nil, state.dismissedUntil != nil {
            state.dismissedUntil = nil
            UserDefaults.standard.removeObject(forKey: "radonCard.dismissedUntil.\(state.homeId)")
        }
        setupOpen = true
        radonItemOpen = true
        scrollTo("todaySetup", proxy: proxy)
    }

    /// The radon question is still open: not answered, not put off with "Not now".
    var radonIsOpen: Bool {
        guard radonRelevant, let state = radonState, state.loaded, state.task == nil else { return false }
        return !(state.dismissedUntil.map { $0 > Date() } ?? false)
    }

    /// Pickup days and the radon question on demand, folded by default: they
    /// never sit above the day's information. The row says how many are open;
    /// once both are done it keeps the radon record one tap away.
    @ViewBuilder
    func setup(proxy: ScrollViewProxy) -> some View {
        let pickup = needsPickup && vm.calendarHomeId != nil
        let saved = tab?.savedPlace == true
        if pickup || radonRelevant || saved {
            let open = (pickup ? 1 : 0) + (radonIsOpen ? 1 : 0)
            PlaceGroupSurface {
                PlaceFoldRow(
                    title: open > 0 || saved ? "Complete your home setup" : "Home setup",
                    summary: setupSummary(open: open, saved: saved),
                    isOpen: $setupOpen,
                    identifier: "today.setup"
                ) {
                    VStack(alignment: .leading, spacing: 0) {
                        if pickup {
                            setupAction(
                                title: "Set pickup days",
                                detail: "Enter a schedule or import a flyer.",
                                identifier: "today.setup.pickup"
                            ) { openPickupEditor(proxy: proxy) }
                        }
                        if radonRelevant {
                            if pickup { PlaceRowDivider() }
                            radonItem
                        }
                        if saved { savedReminders }
                    }
                }
            }
            .padding(.top, 24)
            .id("todaySetup")
        }
    }

    private func setupSummary(open: Int, saved: Bool) -> String? {
        if open > 0 { return open == 1 ? "1 optional item" : "\(open) optional items" }
        if saved { return "Reminders need your home on Pantopus" }
        if let task = radonState?.task { return RadonToday.message(task) }
        // A question put off with "Not now" stays one tap away, uncounted.
        guard let until = radonState?.dismissedUntil, until > Date() else { return nil }
        return "Radon question put off until \(until.formatted(.dateTime.month(.abbreviated).day().locale(.autoupdatingCurrent)))"
    }

    /// A row that opens something: `expanded` set means it opens here (a
    /// chevron that turns), else it goes somewhere (a chevron to the side).
    private func setupAction(
        title: String,
        detail: String,
        identifier: String,
        expanded: Bool? = nil,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.primaryInk)
                    Text(detail)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Icon(expanded == nil ? .chevronRight : .chevronDown, size: 16, strokeWidth: 2.25, color: Theme.Color.appTextMuted)
                    .rotationEffect(.degrees(expanded == true ? 180 : 0))
                    .accessibilityHidden(true)
            }
            .padding(.vertical, 10)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerTextRowHover()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityValue(expanded.map { $0 ? "Expanded" : "Collapsed" } ?? "")
        .accessibilityIdentifier(identifier)
    }

    /// "Add radon test information" (or the test on record): opens the radon
    /// card here, with every answer, the report reader and "Not now".
    @ViewBuilder
    private var radonItem: some View {
        if let state = radonState, let data = vm.section(.leadRadon, in: intel)?.leadRadon {
            setupAction(
                title: state.task == nil ? "Add radon test information" : "Radon test",
                detail: state.task.map(RadonToday.message) ?? "Add a report, record that you are unsure, or come back later.",
                identifier: "today.setup.radon",
                expanded: radonItemOpen && !state.hidden
            ) {
                // Coming back to a question put off with "Not now" asks it again, open.
                if state.task == nil, state.dismissedUntil != nil {
                    state.dismissedUntil = nil
                    UserDefaults.standard.removeObject(forKey: "radonCard.dismissedUntil.\(state.homeId)")
                    withAnimation(reduceMotion ? nil : .snappy(duration: 0.25)) { radonItemOpen = true }
                    return
                }
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.25)) { radonItemOpen.toggle() }
            }
            if radonItemOpen, !state.hidden {
                RadonTodayCard(state: state, data: data, embedded: true)
                    .id("todayRadonCard")
                    .padding(.bottom, 6)
            }
        }
    }

    /// A saved place: reminders need the home on Pantopus.
    private var savedReminders: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Get reminders for this address")
                .font(.system(size: 14.5, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text("Pickup and radon reminders need your home on Pantopus.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.Color.appTextSecondary)
            GhostButton(title: "Add your home") { tab?.onAddHome() }
        }
        .padding(.vertical, 6)
        .accessibilityIdentifier("todaySavedPlaceReminders")
    }
}

// MARK: - Sources and full conditions (folded)

extension PlaceTodayDetailContent {
    /// The full readings and every source: the daily forecast, the AQI gauge,
    /// every alert with its official text and the calendar's source.
    var fullConditions: some View {
        VStack(alignment: .leading, spacing: 0) { fullConditionsRows }
    }

    @ViewBuilder
    private var fullConditionsRows: some View {
        PlaceGroupSurface {
            PlaceFoldRow(
                title: "Sources and full conditions",
                summary: conditionsSummary,
                isOpen: $conditionsOpen,
                identifier: "today.fullConditions"
            ) { EmptyView() }
        }
        // Right under setup on a phone; under "Good day for…" in two columns.
        .modifier(PlaceColumnGap(oneColumn: setupVisible ? 12 : 24, twoColumns: 24))
        .id("todayFullConditions")
        if conditionsOpen {
            VStack(alignment: .leading, spacing: 0) {
                forecastBlock.id("todayFullForecast")
                airBlock.id("todayFullAir")
                alertsBlock.id("todayFullAlerts")
                calendarSource
            }
            .transition(.opacity)
        }
    }

    /// "Forecast · air quality · no active weather alerts · sources".
    private var conditionsSummary: String {
        var parts = ["Forecast", "air quality"]
        if let alerts = vm.section(.alerts, in: intel) {
            if alerts.status == .ready || alerts.status == .stale {
                let count = alerts.alerts?.active.count ?? 0
                parts.append(count == 0 ? "no active weather alerts" : (count == 1 ? "1 weather alert" : "\(count) weather alerts"))
            } else {
                parts.append("weather alerts unavailable")
            }
        }
        parts.append("sources")
        return parts.joined(separator: " · ")
    }

    @ViewBuilder
    private var forecastBlock: some View {
        if let weather = vm.section(.weather, in: intel) {
            PlaceDetailSectionLabel(text: "Forecast")
            if let data = weather.weather, weather.status == .ready || weather.status == .stale, !data.daily.isEmpty {
                TodayDailyForecast(days: data.daily, today: SkyNote.dayKey(Date(), calendar: skyCalendar))
                PlaceSourceNote(name: weather.source ?? "Source unavailable", asOf: placeTime(weather.asOf))
            } else {
                vm.fallbackCard(weather)
            }
        }
    }

    @ViewBuilder
    private var airBlock: some View {
        if let aqi = vm.section(.airQuality, in: intel) {
            PlaceDetailSectionLabel(text: "Air quality")
            if let data = aqi.airQuality, aqi.status == .ready || aqi.status == .stale {
                AqiCard(data: data)
                // The server names the monitor, or says the reading is a model estimate.
                PlaceSourceNote(name: aqi.source ?? "AirNow · EPA", asOf: placeTime(aqi.asOf))
            } else {
                vm.fallbackCard(aqi)
            }
        }
    }

    @ViewBuilder
    private var alertsBlock: some View {
        if let alerts = vm.section(.alerts, in: intel) {
            PlaceDetailSectionLabel(text: "Weather alerts")
            // "No active weather alerts" only for a list that was checked; an unavailable section is not an all-clear.
            if let data = alerts.alerts, alerts.status == .ready || alerts.status == .stale {
                AlertsCard(active: TodayAlerts.ranked(data.active), checkedAt: placeTime(alerts.asOf))
                PlaceSourceNote(name: alerts.source ?? "Source unavailable", asOf: "live")
            } else {
                vm.fallbackCard(alerts)
            }
        }
    }

    @ViewBuilder
    private var calendarSource: some View {
        if let card = calendarCardData(vm.section(.addressCalendar, in: intel)) {
            PlaceDetailSectionLabel(text: "Calendar")
            Text("\(card.source) · next two weeks")
                .font(Theme.Font.caption)
                .foregroundStyle(Theme.Color.appTextMuted)
                .fixedSize(horizontal: false, vertical: true)
            if let note = card.data.taxNote {
                Text(note)
                    .font(Theme.Font.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .padding(.top, 4)
            }
        }
    }
}

// MARK: - AQI card

private struct AqiCard: View {
    let data: PlaceAirQualityData

    /// The server sends pollutant tokens ("pm25", "ozone"); show their usual names.
    private var pollutant: String? {
        TodayAir.pollutant(data.dominantPollutant)
    }

    var body: some View {
        PlaceDetailCard {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .center, spacing: 16) {
                    TodayAqiGauge(index: data.index, category: data.category)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(data.categoryLabel)
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(categoryColor)
                            .fixedSize(horizontal: false, vertical: true)
                        Text("US Air Quality Index")
                            .font(.system(size: 12.5))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        if let pollutant {
                            Text("Mostly \(pollutant)")
                                .font(.system(size: 12.5))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .accessibilityElement(children: .combine)
                Text(data.healthMessage)
                    .font(.system(size: 13.5))
                    .lineSpacing(2)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .accessibilityIdentifier("todayAqiCard")
    }

    private var categoryColor: Color {
        switch data.category {
        case .good: Theme.Color.home
        case .moderate, .unhealthySensitive: Theme.Color.warning
        case .unhealthy, .veryUnhealthy, .hazardous: Theme.Color.error
        case .unknown: Theme.Color.appTextSecondary
        }
    }
}

// MARK: - Alerts card

private struct AlertsCard: View {
    let active: [PlaceWeatherAlert]
    /// When the server last checked, on the home's clock.
    var checkedAt: String?

    var body: some View {
        if active.isEmpty {
            // Scoped to what was checked: weather alerts for this address, and when.
            PlaceDetailCard {
                HStack(spacing: 11) {
                    TodayAllClearBadge()
                    VStack(alignment: .leading, spacing: 1) {
                        Text("No active weather alerts")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                        Text(checkedAt.map { "Checked \($0)" } ?? "Checked for this address")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.Color.appTextMuted)
                    }
                    Spacer(minLength: 0)
                }
                .accessibilityElement(children: .combine)
            }
            .accessibilityIdentifier("todayAlertsNone")
        } else {
            VStack(spacing: 8) {
                ForEach(active) { alert in AlertRow(alert: alert) }
            }
        }
    }
}

private struct AlertRow: View {
    let alert: PlaceWeatherAlert

    var body: some View {
        PlaceDetailCard(padding: 15) {
            HStack(alignment: .top, spacing: 11) {
                ZStack {
                    RoundedRectangle(cornerRadius: 11, style: .continuous).fill(tone.bg)
                    Icon(.triangleAlert, size: 18, strokeWidth: 2, color: tone.fg)
                }
                .frame(width: 38, height: 38)
                VStack(alignment: .leading, spacing: 3) {
                    Text(alert.event)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                    if !alert.headline.isEmpty {
                        Text(alert.headline)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(tone.fg)
                    }
                    if !alert.description.isEmpty {
                        Text(alert.description)
                            .font(.system(size: 13))
                            .lineSpacing(2)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                Spacer(minLength: 0)
            }
        }
    }

    private var tone: (bg: Color, fg: Color) {
        switch alert.severity {
        case .warning: (Theme.Color.errorBg, Theme.Color.error)
        case .watch, .advisory, .unknown: (Theme.Color.warningBg, Theme.Color.warning)
        }
    }
}

// MARK: - Address calendar card (Wedge Phase 2, D6)

/// The next two weeks at this address, plus the one control that makes it
/// the household's own: the pickup-day picker. Hand-seeded city defaults
/// say "unconfirmed" until the household sets its day.
struct AddressCalendarCard: View {
    let homeId: String?
    let data: PlaceAddressCalendarData
    var openTrigger = 0
    /// Opens with the pickup editor showing (Today's "Set pickup days"); it
    /// never opens by itself any more.
    var startsPicking = false
    /// The schedule just saved, in a sentence (JOURNEYS 1): the green box above the dates.
    var saved: PickupSavedNote?
    /// The entry lit after a save (an event's id).
    var litEvent: String?
    /// "See it in Today" on the box; nil on the Today tab itself.
    var onSeeToday: (() -> Void)?
    /// A save went through: the schedule in a sentence (nil after "Clear household schedule")
    /// and the calendar the server answered with.
    var onSaved: ((PickupSavedNote?, PlaceAddressCalendarData) -> Void)?
    let onChanged: () async -> Void

    @State private var picking = false
    @State private var saving: String?
    @State private var errorText: String?
    @State private var collections: [PickupCollection] = []
    @State private var weekday = ""
    @State private var frequency = "not_set"
    @State private var nextDate = ""
    @State private var confirmed: PlaceAddressCalendarData?
    @State private var showPickupPrimer = false
    /// The collections whose start date the editor filled in from the chosen weekday.
    @State private var filledStart: Set<String> = []
    /// Saved while the reminder question is up: the box shows once it closes.
    @State private var savedAfterPrimer: (note: PickupSavedNote, calendar: PlaceAddressCalendarData)?
    @State private var sessionScope = HomeClaimSessionScope(api: .shared)
    @State private var lifecycleVersion = 0
    /// The schedule this editor started from. A save sends it back, so a
    /// change saved meanwhile on another device is not silently undone.
    @State private var openedVersion: String?
    /// "Read a flyer": the camera-or-library choice, the photo, and what reading it found.
    @State private var flyerChoice = false
    @State private var flyerCamera = false
    @State private var flyerLibrary = false
    @State private var flyerItem: PhotosPickerItem?
    @State private var capturedFlyer: Data?
    @State private var readingFlyer = false
    @State private var flyerMessage: FlyerMessage?
    /// A day picked in the two-week grid: the list shows only its dates.
    @State private var selectedDay: String?
    private let api = APIClient.shared
    private var calendar: PlaceAddressCalendarData {
        confirmed ?? data
    }

    private var pickupDates: [String] {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        guard let today = formatter.date(from: calendar.today) else { return [] }
        return (0..<(frequency == "weekly" ? 7 : 14)).map {
            formatter.string(from: today.addingTimeInterval(Double($0) * 86400))
        }
    }

    private static let weekdays: [(id: String, label: String)] = [
        ("MO", "Monday"), ("TU", "Tuesday"), ("WE", "Wednesday"), ("TH", "Thursday"),
        ("FR", "Friday"), ("SA", "Saturday"), ("SU", "Sunday")
    ]

    init(
        homeId: String?,
        data: PlaceAddressCalendarData,
        openTrigger: Int = 0,
        startsPicking: Bool = false,
        saved: PickupSavedNote? = nil,
        litEvent: String? = nil,
        onSeeToday: (() -> Void)? = nil,
        onSaved: ((PickupSavedNote?, PlaceAddressCalendarData) -> Void)? = nil,
        onChanged: @escaping () async -> Void
    ) {
        self.openTrigger = openTrigger
        self.startsPicking = startsPicking
        self.saved = saved
        self.litEvent = litEvent
        self.onSeeToday = onSeeToday
        self.onSaved = onSaved
        self.homeId = homeId
        self.data = data
        self.onChanged = onChanged
        _picking = State(initialValue: homeId != nil && startsPicking)
        _weekday = State(initialValue: data.pickupSchedule?.weekday ?? "")
        _frequency = State(initialValue: data.pickupSchedule?.recyclingFrequency ?? "not_set")
        _nextDate = State(initialValue: data.pickupSchedule?.recyclingNextDate ?? "")
        _collections = State(initialValue: Self.editorCollections(data))
        _openedVersion = State(initialValue: data.pickupVersion)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("NEXT \(data.windowDays) DAYS AT THIS ADDRESS")
                    .font(.system(size: 11, weight: .bold))
                    .kerning(0.7)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer(minLength: 0)
                if homeId != nil {
                    Button {
                        loadEditor()
                        picking.toggle()
                    } label: {
                        // A 44-pt target around the short label.
                        Text(picking ? "Cancel" : "Pickup schedule")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityIdentifier("addressCalendarPickupToggle")
                    .disabled(saving != nil)
                }
            }

            if picking, homeId != nil {
                picker
            }

            if !picking, let saved {
                PickupSavedBox(note: saved, onSeeToday: onSeeToday)
                    .id(Self.savedAnchor)
            }

            if !picking, !calendar.upcoming.isEmpty {
                TodayCalendarStrip(
                    today: calendar.today,
                    windowDays: calendar.windowDays,
                    events: calendar.upcoming,
                    selected: $selectedDay
                )
                .padding(.bottom, 2)
            }

            if calendar.upcoming.isEmpty {
                Text((homeId != nil ? calendar.pickupSetupMessage : nil) ?? "Nothing on the calendar for the next two weeks.")
                    .font(.system(size: 13.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else {
                if homeId != nil, let message = calendar.pickupSetupMessage {
                    Text(message)
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                VStack(spacing: 0) {
                    ForEach(shownEvents) { event in
                        entry(event)
                        if event.id != shownEvents.last?.id {
                            Divider().overlay(Theme.Color.appBorder)
                        }
                    }
                }
                if let selectedDay {
                    if shownEvents.isEmpty {
                        Text("Nothing on the calendar that day.")
                            .font(.system(size: 13.5))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                    Button { self.selectedDay = nil } label: {
                        Text("Show every date")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Theme.Color.primaryInk)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityHint("Shows the whole two weeks again.")
                    .accessibilityIdentifier("addressCalendarShowAll")
                }
            }

            if let note = calendar.taxNote {
                Text(note)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .accessibilityIdentifier("addressCalendar.taxNote")
            }

            if let errorText {
                Text(errorText)
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.error)
            }
        }
        .padding(16)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.Color.appBorder, lineWidth: 1))
        // A container, so the box, the pickup entries and the editor's buttons keep their own identifiers.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("addressCalendarCard")
        .onChange(of: data) { _, _ in confirmed = nil }
        .sheet(isPresented: $showPickupPrimer, onDismiss: refreshAfterPrimer) {
            if let homeId {
                PickupReminderPrimer(
                    homeId: homeId,
                    api: api,
                    sessionScope: sessionScope,
                    onClose: { showPickupPrimer = false },
                    onSessionChanged: {
                        showPickupPrimer = false
                        errorText = "Your session changed. Reopen Today to continue."
                    }
                )
            }
        }
        .onChange(of: openTrigger) { _, trigger in if trigger > 0 { picking = true } }
        .onAppear { lifecycleVersion += 1
            saving = nil
        }
        .onDisappear { lifecycleVersion += 1
            saving = nil
        }
        .onChange(of: AppLockManager.shared.isLocked) { _, _ in lifecycleVersion += 1
            saving = nil
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
            lifecycleVersion += 1
            saving = nil
        }
    }

    @MainActor
    private func choose(reset: Bool = false) async {
        guard let homeId, saving == nil else { return }
        let version = lifecycleVersion
        saving = "saving"
        defer {
            if lifecycleVersion == version, !AppLockManager.shared.isLocked,
               UIApplication.shared.isProtectedDataAvailable { saving = nil }
        }
        errorText = nil
        let offerPrimer = !reset && (calendar.needsPickupDay || calendar.pickupSchedule == nil)
        do {
            try requirePickupCurrent(version)
            let guardCurrent: @MainActor @Sendable () throws -> Void = { try requirePickupCurrent(version) }
            let endpoint = reset ? AddressCalendarEndpoints.clearPickupDay(
                homeId: homeId, expectedVersion: openedVersion, dispatchGuard: guardCurrent
            )
                : AddressCalendarEndpoints.setPickupDay(homeId: homeId, request: SetPickupDayRequest(
                    expectedVersion: openedVersion, collections: collections
                ), dispatchGuard: guardCurrent)
            let response: AddressCalendarResponse = try await api.request(endpoint)
            try requirePickupCurrent(version)
            confirmed = response.calendar
            openedVersion = response.calendar.pickupVersion
            picking = false
            // A save that set a schedule says so (JOURNEYS 1); clearing it doesn't.
            let note = reset ? nil : PickupSavedNote(collections: response.calendar.pickupSchedule?.collections ?? collections)
            let key = "pickupPrimer.shown.\(homeId)"
            if offerPrimer, !response.calendar.needsPickupDay, !UserDefaults.standard.bool(forKey: key) {
                UserDefaults.standard.set(true, forKey: key)
                savedAfterPrimer = note.map { ($0, response.calendar) }
                showPickupPrimer = true
            } else {
                onSaved?(note, response.calendar)
                await onChanged()
            }
            // Refresh after the primer closes. The unavailable-calendar path
            // clears its fallback during refresh, which removes this card and
            // would dismiss the primer before the person can answer it.
        } catch let APIError.clientError(status: 409, message: body) {
            guard (try? requirePickupCurrent(version)) != nil else { return }
            // Changed meanwhile: nothing was saved. Show the current schedule
            // in the editor so the person can review it and try again.
            if let current = Self.currentCalendar(inConflict: body) {
                confirmed = current
                weekday = current.pickupSchedule?.weekday ?? ""
                frequency = current.pickupSchedule?.recyclingFrequency ?? "not_set"
                nextDate = current.pickupSchedule?.recyclingNextDate ?? ""
                collections = Self.editorCollections(current)
                openedVersion = current.pickupVersion
            }
            errorText = "The pickup schedule changed since you opened it. Review the current schedule and try again."
        } catch let APIError.forbidden(message) {
            guard (try? requirePickupCurrent(version)) != nil else { return }
            errorText = message ?? "You don't have permission to change this household's pickup schedule."
        } catch {
            guard (try? requirePickupCurrent(version)) != nil else { return }
            errorText = "Could not save your pickup schedule. Check the next collection date and try again."
        }
    }

    @MainActor
    private func requirePickupCurrent(_ version: Int) throws {
        try sessionScope.requireCurrent()
        try Task.checkCancellation()
        guard lifecycleVersion == version, !AppLockManager.shared.isLocked,
              UIApplication.shared.isProtectedDataAvailable else { throw CancellationError() }
    }
}

extension AddressCalendarCard {
    private var picker: some View {
        VStack(alignment: .leading, spacing: 8) {
            flyerControl
            Text("Choose the collections your household uses.")
                .font(.system(size: 13))
            ForEach(Self.collectionKinds, id: \.0) { kind, label in
                Toggle(label, isOn: Binding(get: { collections.contains { $0.kind == kind } }, set: { enabled in
                    if enabled {
                        collections.append(PickupCollection(kind: kind))
                    } else {
                        collections.removeAll { $0.kind == kind }
                    }
                }))
                .font(.system(size: 14, weight: .semibold))
                if let index = collections.firstIndex(where: { $0.kind == kind }) {
                    collectionFields(index: index, label: label)
                }
            }
            Text(
                "Use your collection day, not the night you put bins out. Dates follow your home’s calendar. "
                    + "Keep the original start date for an unchanged cycle. "
                    + "Turn off a type to remove it. Check your provider for holiday changes."
            )
            .font(.system(size: 11.5))
            .foregroundStyle(Theme.Color.appTextSecondary)
            Button("Save schedule") { Task { await choose() } }
                .buttonStyle(.borderedProminent)
                .tint(Theme.Color.primarySolid)
                .controlSize(.large)
                .disabled(collections.isEmpty || collections
                    .contains { $0.anchorDate.isEmpty || ($0.frequency == "weekly" && $0.weekdays.isEmpty) })
                .accessibilityIdentifier("addressCalendarSave")
            if calendar.pickupSchedule != nil {
                Button("Clear household schedule") { Task { await choose(reset: true) } }
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("addressCalendarClear")
            }
        }
        .disabled(saving != nil || readingFlyer)
        .padding(12)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        // A picture of the flyer dragged here is read as one picked with "Read a flyer".
        .acceptsDroppedPhotos(limit: 1, enabled: homeId != nil && saving == nil && !readingFlyer, cornerRadius: 12) { photos in
            guard let photo = photos.first else { return }
            Task { await readFlyer(ListingPhotoProcessor.uploadData(from: photo.data)) }
        }
    }

    /// What the editor opens with: the household's collections, or for a home with no
    /// schedule Garbage, weekly, so the first choice is the day (JOURNEYS 1).
    private static func editorCollections(_ calendar: PlaceAddressCalendarData) -> [PickupCollection] {
        guard let schedule = calendar.pickupSchedule else { return [PickupCollection(kind: "garbage")] }
        return schedule.collections ?? []
    }

    /// The editor's fields as the calendar has them now.
    private func loadEditor() {
        weekday = calendar.pickupSchedule?.weekday ?? ""
        frequency = calendar.pickupSchedule?.recyclingFrequency ?? "not_set"
        nextDate = calendar.pickupSchedule?.recyclingNextDate ?? ""
        collections = Self.editorCollections(calendar)
        filledStart = []
        openedVersion = calendar.pickupVersion
        errorText = nil
        flyerMessage = nil
    }

    /// Every upcoming date, or the picked day's.
    private var shownEvents: [PlaceCalendarEvent] {
        guard let selectedDay else { return calendar.upcoming }
        return calendar.upcoming.filter { $0.date.hasPrefix(selectedDay) }
    }

    /// Where the page scrolls to after a save: the box, with the lit entry under it.
    static let savedAnchor = "pickup.saved.anchor"

    /// A date's row. One of the household's collections opens the pickup editor for a
    /// person who may change the schedule (JOURNEYS 1); every other row is as it was.
    @ViewBuilder
    private func entry(_ event: PlaceCalendarEvent) -> some View {
        if homeId != nil, PickupSavedNote.isCollection(event.kind) {
            Button(action: openEditor) {
                eventRow(event).contentShape(Rectangle()).pointerTextRowHover()
            }
            .buttonStyle(.plain)
            .disabled(saving != nil)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens the pickup schedule")
            .accessibilityIdentifier("pickup.entry.\(event.date.prefix(10))")
            .pickupLit(event.id == litEvent)
            .id(PickupSavedNote.rowAnchor(event.id))
        } else {
            eventRow(event)
        }
    }

    private func eventRow(_ event: PlaceCalendarEvent) -> some View {
        let soon = event.daysUntil <= event.leadDays
        return HStack(alignment: .top, spacing: 12) {
            Icon(iconFor(event.kind), size: 18, strokeWidth: 2, color: soon ? Theme.Color.home : Theme.Color.appTextSecondary)
                .frame(width: 32, height: 32)
                .background(soon ? Theme.Color.homeBg : Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(event.title)
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(Theme.Color.appText)
                        .lineLimit(WideLayout.isBigScreen ? 2 : 1)
                    Spacer(minLength: 8)
                    Text(whenLabel(event))
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(soon ? Theme.Color.home : Theme.Color.appTextSecondary)
                }
                if let detail = event.detail, !detail.isEmpty {
                    Text(detail)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                if let moved = event.holidayMoveLine {
                    Text(moved)
                        .font(.system(size: 12.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
                Text(
                    (event.source ?? "Pantopus registry")
                        + (event.confidence == "unverified" ? " · unconfirmed, please double-check" : "")
                )
                .font(.system(size: 11.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(.vertical, 10)
    }

    private static let collectionKinds = [
        ("garbage", "Garbage"),
        ("recycling", "Recycling"),
        ("yard_waste", "Yard waste"),
        ("bulk_pickup", "Bulk collection")
    ]

    private func collectionPattern(_ row: PickupCollection) -> String {
        switch row.frequency {
        case "weekly": "weekly-\(row.interval)"
        case "monthly": "monthly-\(row.monthlyMode)"
        default: "once"
        }
    }

    private func collectionFields(index: Int, label: String) -> some View {
        let row = collections[index]
        let pattern = collectionPattern(row)
        return VStack(alignment: .leading, spacing: 8) {
            Picker("\(label) repeats", selection: Binding(get: { pattern }, set: { value in
                // A date the editor filled in is the person's to choose once the pattern is no longer every week.
                if value != "weekly-1", filledStart.remove(row.kind) != nil { collections[index].anchorDate = "" }
                if value.hasPrefix("weekly-") {
                    collections[index].frequency = "weekly"
                    collections[index].interval = Int(value.dropFirst(7)) ?? 1
                } else if value.hasPrefix("monthly-") {
                    collections[index].frequency = "monthly"
                    collections[index].monthlyMode = String(value.dropFirst(8))
                    collections[index].interval = row.frequency == "monthly" ? row.interval : 1
                } else { collections[index].frequency = "once"
                    collections[index].interval = 1
                    collections[index].untilDate = nil
                }
            })) {
                ForEach(1...4, id: \.self) { n in Text(n == 1 ? "Every week" : "Every \(n) weeks").tag("weekly-\(n)") }
                Text("Monthly on this date").tag("monthly-day_of_month")
                Text("Monthly on this weekday").tag("monthly-weekday")
                Text("One time").tag("once")
            }
            if row.frequency == "monthly" {
                Picker("\(label) month interval", selection: $collections[index].interval) {
                    ForEach(1...12, id: \.self) { n in Text(n == 1 ? "Every month" : "Every \(n) months").tag(n) }
                }
            }
            if row.frequency == "weekly" {
                HStack(spacing: 3) {
                    ForEach(Self.weekdays, id: \.id) { day in
                        Button {
                            if collections[index].weekdays.contains(day.id) {
                                collections[index].weekdays.removeAll { $0 == day.id }
                            } else {
                                collections[index].weekdays.append(day.id)
                            }
                            followWeekdays(index)
                        } label: {
                            Text(String(day.label.prefix(3)))
                                .font(.system(size: 11, weight: .semibold))
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .background(row.weekdays.contains(day.id) ? Theme.Color.primarySolid.opacity(0.15) : Theme.Color.appSurface)
                                .clipShape(RoundedRectangle(cornerRadius: 7))
                        }
                        .accessibilityLabel("\(label) \(day.label)")
                        .accessibilityValue(row.weekdays.contains(day.id) ? "Selected" : "Not selected")
                    }
                }
            }
            collectionDates(index: index, label: label)
            if row.frequency == "weekly" && row.interval > 1 {
                Text("The start date anchors the collection week. Weeks begin Monday.")
                    .font(.system(size: 12)).foregroundStyle(Theme.Color.appTextSecondary)
                if let off = startOffDays(row) {
                    Text(off)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(Theme.Color.warning)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("addressCalendarStartOffDays")
                }
            }
            if row.frequency == "monthly" {
                Text("The start date sets the pattern. Dates absent from a month are skipped; a fifth weekday means the last weekday.")
                    .font(.system(size: 12)).foregroundStyle(Theme.Color.appTextSecondary)
            }
            Divider()
        }
        .font(.system(size: 13))
    }

    /// The collection's dates, in the system date picker like the radon card's.
    @ViewBuilder
    private func collectionDates(index: Int, label: String) -> some View {
        let row = collections[index]
        if let anchor = Self.pickerDate(row.anchorDate) {
            PlaceDateRow(
                title: row.frequency == "once" ? "Collection date" : "First collection date",
                date: Binding(get: { anchor }, set: { date in
                    let day = Self.pickupDay(date)
                    filledStart.remove(row.kind)
                    collections[index].anchorDate = day
                    // The end date can't precede the start.
                    if let until = collections[index].untilDate, until < day { collections[index].untilDate = day }
                }),
                accessibilityLabel: "\(label) collection date"
            )
        } else {
            Button {
                collections[index].anchorDate = suggestedDay(row)
            } label: {
                Text(row.frequency == "once" ? "Choose the collection date" : "Choose the first collection date")
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("\(label): choose the collection date")
        }
        if row.frequency != "once" {
            Toggle("End date (optional)", isOn: Binding(get: { row.untilDate != nil }, set: { on in
                collections[index].untilDate = on ? (row.anchorDate.isEmpty ? calendar.today : row.anchorDate) : nil
            }))
            .accessibilityLabel("\(label) end date (optional)")
            if let until = row.untilDate.flatMap(Self.pickerDate) {
                PlaceDateRow(
                    title: "End date",
                    date: Binding(get: { until }, set: { collections[index].untilDate = Self.pickupDay($0) }),
                    range: (Self.pickerDate(row.anchorDate) ?? .distantPast)...,
                    accessibilityLabel: "\(label) end date"
                )
            }
        }
    }

    /// A pickup day ("2026-11-04") as the date picker's date: noon that day on the
    /// device's calendar, so the picker shows the day the string names.
    private static func pickerDate(_ day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return pickerCalendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    private static func pickupDay(_ date: Date) -> String {
        let day = pickerCalendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0)
    }

    private static var pickerCalendar: Calendar {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = .current
        return gregorian
    }

    /// Every week: the start date follows the chosen days (the next date on one of them, today
    /// counts), on a saved schedule too, so "it changed to Thursday" is one choice and "Save
    /// schedule". The server takes only a start date on a chosen day. Any other pattern's date
    /// says which week it is: it stays, and `startOffDays` says when it no longer fits (JOURNEYS 1).
    private func followWeekdays(_ index: Int) {
        let row = collections[index]
        guard row.frequency == "weekly", row.interval == 1 else { return }
        guard !row.weekdays.isEmpty else {
            filledStart.remove(row.kind)
            return
        }
        let day = suggestedDay(row)
        collections[index].anchorDate = day
        filledStart.insert(row.kind)
        if let until = row.untilDate, until < day { collections[index].untilDate = day }
    }

    /// Every other week (or every 3 or 4): the start date is the person's to give. Says so when
    /// it is not on a chosen day: "This date is a Tuesday. Choose a first collection date that is a Thursday."
    private func startOffDays(_ row: PickupCollection) -> String? {
        guard row.frequency == "weekly", row.interval > 1, !row.weekdays.isEmpty,
              let date = Self.pickerDate(row.anchorDate) else { return nil }
        let on = Self.weekdays[(Self.pickerCalendar.component(.weekday, from: date) + 5) % 7]
        guard !row.weekdays.contains(on.id) else { return nil }
        let days = Self.weekdays.filter { row.weekdays.contains($0.id) }.map(\.label)
        let list = days.count > 1 ? "\(days.dropLast().joined(separator: ", ")) or \(days[days.count - 1])" : days[0]
        return "This date is a \(on.label). Choose a first collection date that is a \(list)."
    }

    /// Where choosing a date starts: the home's today, or for a weekly
    /// collection the first of its days from today.
    private func suggestedDay(_ row: PickupCollection) -> String {
        guard row.frequency == "weekly", let today = Self.pickerDate(calendar.today) else { return calendar.today }
        let gregorian = Self.pickerCalendar
        for offset in 0..<7 {
            guard let date = gregorian.date(byAdding: .day, value: offset, to: today) else { continue }
            // Calendar weekdays run 1 (Sunday) to 7; the codes run Monday to Sunday.
            if row.weekdays.contains(Self.weekdays[(gregorian.component(.weekday, from: date) + 5) % 7].id) {
                return Self.pickupDay(date)
            }
        }
        return calendar.today
    }

    private func whenLabel(_ event: PlaceCalendarEvent) -> String {
        switch event.daysUntil {
        case 0: return "Today"
        case 1: return "Tomorrow"
        default:
            let f = DateFormatter()
            f.dateFormat = "yyyy-MM-dd"
            guard let d = f.date(from: event.date) else { return event.date }
            let out = DateFormatter()
            out.dateFormat = "EEE, MMM d"
            return out.string(from: d)
        }
    }

    private func refreshAfterPrimer() {
        // The box waited for the reminder question to close.
        if let waiting = savedAfterPrimer {
            savedAfterPrimer = nil
            onSaved?(waiting.note, waiting.calendar)
        }
        Task { @MainActor in
            guard (try? sessionScope.requireCurrent()) != nil, !AppLockManager.shared.isLocked,
                  UIApplication.shared.isProtectedDataAvailable else { return }
            await onChanged()
        }
    }

    /// The pickup editor, from a tap on a pickup entry.
    private func openEditor() {
        guard homeId != nil, saving == nil, !picking else { return }
        loadEditor()
        picking = true
    }

    private func pickupDateLabel(_ day: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        guard let date = formatter.date(from: day) else { return day }
        formatter.locale = .current
        formatter.setLocalizedDateFormatFromTemplate("EEE MMM d")
        return formatter.string(from: date)
    }

    private func iconFor(_ kind: String) -> PantopusIcon {
        switch kind {
        case "garbage", "recycling", "yard_waste", "bulk_pickup", "street_sweeping": .trash
        case "property_tax", "utility_bill": .receipt
        case "council", "school": .landmark
        case "permit_hearing", "election_deadline": .gavel
        default: .calendarDays
        }
    }

    /// The current calendar a 409 PICKUP_SCHEDULE_CHANGED reply carries
    /// (`clientError`'s message is the raw body); nil if it has none.
    private static func currentCalendar(inConflict body: String?) -> PlaceAddressCalendarData? {
        struct Conflict: Decodable { let calendar: PlaceAddressCalendarData? }
        guard let data = body?.data(using: .utf8) else { return nil }
        return (try? JSONDecoder().decode(Conflict.self, from: data))?.calendar
    }
}

// MARK: - Read a flyer

/// A photo of the hauler's flyer fills in the editor's fields; the person checks
/// them and saves with Save schedule. The reading itself saves nothing.
extension AddressCalendarCard {
    /// What reading a flyer found, or why it couldn't.
    struct FlyerMessage: Equatable {
        let text: String
        let failed: Bool
    }

    var flyerControl: some View {
        VStack(alignment: .leading, spacing: 6) {
            GhostButton(title: "Read a flyer", isLoading: readingFlyer, isEnabled: saving == nil) {
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    flyerChoice = true
                } else {
                    flyerLibrary = true
                }
            }
            .accessibilityIdentifier("addressCalendarReadFlyer")
            .accessibilityHint(
                "Fills in your pickup days from a photo of your hauler's flyer. Nothing is saved until you tap Save schedule."
            )
            if readingFlyer {
                Text("Reading the flyer…")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else if let flyerMessage {
                Text(flyerMessage.text)
                    .font(.system(size: 12.5))
                    .foregroundStyle(flyerMessage.failed ? Theme.Color.error : Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("addressCalendarFlyerMessage")
            }
        }
        .confirmationDialog("Read a flyer", isPresented: $flyerChoice, titleVisibility: .visible) {
            Button("Take a photo") { flyerCamera = true }
            Button("Choose a photo") { flyerLibrary = true }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Your hauler's flyer or collection calendar.")
        }
        // The read starts once the camera has closed: covering the card ends its
        // lifecycle window, so a read begun under the cover would be dropped.
        .fullScreenCover(isPresented: $flyerCamera, onDismiss: readCapturedFlyer) {
            SystemCameraPicker(isPresented: $flyerCamera) { image in
                capturedFlyer = ListingPhotoProcessor.uploadData(from: image)
            }
            .ignoresSafeArea()
        }
        // `.compatible` hands over a JPEG for an iPhone's HEIC photo, which the reader can't open.
        .photosPicker(isPresented: $flyerLibrary, selection: $flyerItem, matching: .images, preferredItemEncoding: .compatible)
        .onChange(of: flyerItem) { _, item in
            guard let item else { return }
            flyerItem = nil
            Task {
                let data = try? await item.loadTransferable(type: Data.self)
                await readFlyer(data.flatMap { ListingPhotoProcessor.uploadData(from: $0) })
            }
        }
    }

    private func readCapturedFlyer() {
        guard let photo = capturedFlyer else { return }
        capturedFlyer = nil
        Task { await readFlyer(photo) }
    }

    @MainActor
    private func readFlyer(_ jpeg: Data?) async {
        guard homeId != nil, saving == nil, !readingFlyer else { return }
        guard let jpeg else {
            flyerMessage = FlyerMessage(text: "Couldn't open that photo. Try another one.", failed: true)
            return
        }
        let version = lifecycleVersion
        readingFlyer = true
        flyerMessage = nil
        defer { readingFlyer = false }
        do {
            try requirePickupCurrent(version)
            let upload = try await MultipartUploader.shared.uploadAIMedia(files: [
                MultipartFile(fieldName: "files", filename: "flyer.jpg", mimeType: "image/jpeg", data: jpeg)
            ])
            try requirePickupCurrent(version)
            let reading: AIDraftPickupScheduleResponse = try await api.request(
                AIEndpoints.draftPickupSchedule(AIDraftPickupScheduleRequest(images: upload.images.map(\.url)))
            )
            try requirePickupCurrent(version)
            fill(from: reading)
        } catch {
            guard (try? requirePickupCurrent(version)) != nil else { return }
            flyerMessage = FlyerMessage(
                text: aiReaderMessage(error, fallback: "Couldn't read that flyer. Set your pickup days below."),
                failed: true
            )
        }
        if let flyerMessage { AccessibilityNotification.Announcement(flyerMessage.text).post() }
    }

    /// Only what the flyer shows changes; a field it doesn't show keeps the editor's value.
    private func fill(from reading: AIDraftPickupScheduleResponse) {
        guard let utc = TimeZone(secondsFromGMT: 0) else { return }
        let read = reading.schedule
        if let day = read.garbageWeekday, Self.weekdays.contains(where: { $0.id == day }) {
            weekday = day
        }
        if let cycle = read.recyclingFrequency, ["not_set", "weekly", "biweekly"].contains(cycle) {
            frequency = cycle
            nextDate = ""
        }
        if frequency != "not_set", let day = read.recyclingNextDate, pickupDates.contains(day) {
            nextDate = day
        }
        if let day = read.garbageWeekday, Self.weekdays.contains(where: { $0.id == day }) {
            let anchor = pickupDates.first { date in
                let f = DateFormatter()
                f.dateFormat = "yyyy-MM-dd"
                f.timeZone = TimeZone(secondsFromGMT: 0)
                guard let parsed = f.date(from: date) else { return false }
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = utc
                return ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][calendar.component(.weekday, from: parsed) - 1] == day
            } ?? ""
            collections.removeAll { $0.kind == "garbage" }
            collections.append(PickupCollection(kind: "garbage", weekdays: [day], anchorDate: anchor))
        }
        if let cycle = read.recyclingFrequency, ["weekly", "biweekly"].contains(cycle), !nextDate.isEmpty {
            let f = DateFormatter()
            f.dateFormat = "yyyy-MM-dd"
            f.timeZone = TimeZone(secondsFromGMT: 0)
            if let date = f.date(from: nextDate) {
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = utc
                let day = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][calendar.component(.weekday, from: date) - 1]
                collections.removeAll { $0.kind == "recycling" }
                collections.append(PickupCollection(
                    kind: "recycling",
                    interval: cycle == "biweekly" ? 2 : 1,
                    weekdays: [day],
                    anchorDate: nextDate
                ))
            }
        }
        let lines = [read.summary, reading.note, "Check the days, then tap Save schedule."]
        flyerMessage = FlyerMessage(text: lines.compactMap { $0 }.joined(separator: " "), failed: false)
    }
}

/// What a failed AI reading (a flyer, a lab report) tells the person: the server's own
/// sentence when it gave one ("This looks like a yard sale sign…"), else [fallback].
private func aiReaderMessage(_ error: any Error, fallback: String) -> String {
    switch error {
    case let APIError.clientError(_, body): APIError.friendlyClientMessage(body) ?? fallback
    case let APIError.server(_, body): APIError.friendlyClientMessage(body) ?? fallback
    case let apiError as APIError: apiError.errorDescription ?? fallback
    default: fallback
    }
}

/// Turning the pickup reminder on: the evening briefing with this phone's time zone, then the phone's own
/// question about notifications. The reminder question's "Remind me" and the house on Today's "Yes, remind
/// me" both do exactly this.
enum PickupReminders {
    enum Outcome {
        case on
        /// The household has no schedule of its own yet.
        case needsSchedule
        case noTimeZone
        /// The server did not turn the evening briefing on.
        case refused
        /// Notifications are off for Pantopus on this phone.
        case notificationsOff
    }

    /// `check` runs between the steps and throws to stop (a changed session, a screen that went away).
    @MainActor
    static func turnOn(homeId: String, api: APIClient, check: @escaping @MainActor @Sendable () throws -> Void) async throws -> Outcome {
        try check()
        let calendarResponse: AddressCalendarResponse = try await api.request(AddressCalendarEndpoints.calendar(homeId: homeId))
        try check()
        guard !calendarResponse.calendar.needsPickupDay else { return .needsSchedule }
        let timezone = TimeZone.autoupdatingCurrent.identifier
        guard TimeZone.knownTimeZoneIdentifiers.contains(timezone) else { return .noTimeZone }
        let response: NotificationPreferencesResponseDTO = try await api.request(
            NotificationPreferencesEndpoints.update([
                "evening_briefing_enabled": .bool(true), "daily_briefing_timezone": .string(timezone)
            ]) { try check() }
        )
        try check()
        guard response.preferences.eveningBriefingEnabled else { return .refused }
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        try check()
        let granted: Bool = if settings.authorizationStatus == .notDetermined {
            try await center.requestAuthorization(options: [.alert, .badge, .sound])
        } else {
            [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus)
        }
        try check()
        guard granted else { return .notificationsOff }
        UIApplication.shared.registerForRemoteNotifications()
        return .on
    }
}

/// Screen-local primer; the save's account scope also fences preference and permission replies.
private struct PickupReminderPrimer: View {
    let homeId: String
    let api: APIClient
    let sessionScope: HomeClaimSessionScope
    /// Opens saying notifications are off (the house on Today's "Yes, remind me" found them off).
    var startsOff = false
    let onClose: () -> Void
    let onSessionChanged: () -> Void
    @State private var primerBusy = false
    @State private var primerError: String?
    @State private var notificationsOff = false
    @State private var primerHeight: CGFloat = 280
    @State private var lifecycleVersion = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Spacer()
                Button("Close") { onClose() }
                    .disabled(primerBusy)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .closesOnEscape(enabled: !primerBusy, perform: onClose)
            }
            Text("Your schedule is saved.")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.success)
            Text("Get a reminder the night before?")
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
            Text("One notification the evening before each pickup. Nothing on other days.")
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appTextSecondary)
            if let primerError {
                Text(primerError).font(.system(size: 13)).foregroundStyle(Theme.Color.error)
            }
            if notificationsOff {
                Text("Notifications are off for Pantopus. Turn them on in Settings.")
                    .font(.system(size: 14)).foregroundStyle(Theme.Color.appTextSecondary)
                GhostButton(title: "Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { await UIApplication.shared.open(url) }
                }
            } else {
                GhostButton(title: "Remind me", isLoading: primerBusy, isEnabled: !primerBusy) { await enablePickupReminders() }
            }
            GhostButton(title: "Not now", isEnabled: !primerBusy) { onClose() }
        }
        .padding(20)
        .fixedSize(horizontal: false, vertical: true)
        .background(Theme.Color.appSurface)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { primerHeight = $0 }
        .accessibilityIdentifier("pickupReminderPrimer")
        .presentationDetentsFittingContentOnIPad([.height(primerHeight)], dragIndicator: .hidden)
        .interactiveDismissDisabled(primerBusy)
        .onAppear { lifecycleVersion += 1
            primerBusy = false
            if startsOff { notificationsOff = true }
        }
        .onDisappear { lifecycleVersion += 1
            primerBusy = false
        }
        .onChange(of: AppLockManager.shared.isLocked) { _, _ in lifecycleVersion += 1
            primerBusy = false
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
            lifecycleVersion += 1
            primerBusy = false
        }
    }

    @MainActor
    private func enablePickupReminders() async {
        guard !primerBusy else { return }
        let version = lifecycleVersion
        primerBusy = true
        primerError = nil
        defer {
            if lifecycleVersion == version, !AppLockManager.shared.isLocked,
               UIApplication.shared.isProtectedDataAvailable { primerBusy = false }
        }
        do {
            let outcome = try await PickupReminders.turnOn(homeId: homeId, api: api) { try requirePrimerCurrent(version) }
            switch outcome {
            case .on: onClose()
            case .needsSchedule: primerError = "Confirm your pickup schedule before turning on reminders."
            case .noTimeZone: primerError = "Couldn't read your time zone. Try again."
            case .refused: primerError = "Couldn't enable pickup reminders. Try again."
            case .notificationsOff: notificationsOff = true
            }
        } catch {
            guard lifecycleVersion == version, !AppLockManager.shared.isLocked,
                  UIApplication.shared.isProtectedDataAvailable else { return }
            if sessionScope.isCurrent {
                primerError = "Couldn't enable pickup reminders. Try again."
            } else {
                onSessionChanged()
            }
        }
    }

    @MainActor
    private func requirePrimerCurrent(_ version: Int) throws {
        try sessionScope.requireCurrent()
        try Task.checkCancellation()
        guard lifecycleVersion == version, !AppLockManager.shared.isLocked,
              UIApplication.shared.isProtectedDataAvailable else { throw CancellationError() }
    }
}

/// The pilot's single suggestion uses existing Home task authority and receipts.
enum RadonToday {
    static func selected(_ tasks: [HomeTaskDTO]) -> HomeTaskDTO? {
        let sorted = tasks.filter { $0.details?["suggestion"]?.stringValue == "radon_test" }
            .sorted { (date($0.createdAt) ?? .distantPast) > (date($1.createdAt) ?? .distantPast) }
        return sorted.first { ["open", "in_progress"].contains($0.status) } ?? sorted.first { $0.status == "done" }
    }

    static func date(_ value: String?) -> Date? {
        guard let value else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = iso.date(from: value) { return date }
        iso.formatOptions = [.withInternetDateTime]
        if let date = iso.date(from: value) { return date }
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.calendar = Calendar(identifier: .gregorian)
        day.timeZone = .autoupdatingCurrent
        day.dateFormat = "yyyy-MM-dd"
        day.isLenient = false
        guard let date = day.date(from: value), day.string(from: date) == value else { return nil }
        return date
    }

    static func day(_ date: Date) -> String {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        return format.string(from: date)
    }

    static func dueAt(_ date: Date, calendar: Calendar = .autoupdatingCurrent) -> String {
        let morning = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: date) ?? date
        let format = ISO8601DateFormatter()
        format.timeZone = calendar.timeZone
        return format.string(from: morning)
    }

    static func label(_ value: String?) -> String? {
        guard let date = date(value) else { return nil }
        let format = DateFormatter()
        format.setLocalizedDateFormatFromTemplate("MMM d")
        return format.string(from: date)
    }

    static func payload(tested: Bool, date: Date, hasDate: Bool, result: String) throws -> CreateHomeTaskRequest {
        var details: [String: JSONValue] = ["suggestion": .string("radon_test")]
        if tested, hasDate { details["tested_on"] = .string(day(date)) }
        if tested, !result.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            guard let value = Double(result), value.isFinite, value >= 0 else { throw APIError.invalidResponse }
            details["result_pci"] = .number(value)
        }
        return CreateHomeTaskRequest(
            taskType: "reminder", title: tested ? "Radon test" : "Test for radon",
            description: tested ? nil :
                "The EPA recommends testing every home. Short-term test kits are sold at hardware stores and online. https://www.epa.gov/radon",
            dueAt: dueAt(tested && !hasDate ? Date() : date), status: tested ? "done" : nil,
            details: details, visibility: "members"
        )
    }

    static func message(_ task: HomeTaskDTO) -> String {
        if task.status != "done" {
            let prefix = (date(task.dueAt).map { $0 < Date() } ?? false) ? "Radon test was due" : "Radon test on your list for"
            return label(task.dueAt).map { "\(prefix) \($0)" } ?? "Radon test on your list"
        }
        let tested = task.details?["tested_on"]?.stringValue
        let prefix = tested != nil || task.title == "Radon test" ? "Radon tested" : "Radon test done"
        let value = prefix == "Radon tested" ? (tested ?? task.dueAt) : task.completedAt
        var text = label(value).map { "\(prefix) \($0)" } ?? prefix
        if prefix == "Radon tested", let result = task.details?["result_pci"]?.numberValue, result.isFinite, result >= 0 {
            text += " · \(result.formatted()) pCi/L"
        }
        return text
    }

    /// What the result field shows for a read value: 5.2, 4.05, 0.4, 4 (at most two decimals, always
    /// with a ".", so `Double(_:)` reads it back; `String(format:)` isn't localized).
    static func plain(_ value: Double) -> String {
        String(format: "%g", (value * 100).rounded() / 100)
    }

    static let actionLevelURL = URL(string: "https://www.epa.gov/radon/what-epas-action-level-radon-and-what-does-it-mean")!

    /// A result against the EPA's action level of 4.0 pCi/L, in the EPA's own terms: what it
    /// recommends at each level, and nothing about health.
    static func explanation(_ pci: Double, testKind: String? = nil) -> String {
        if pci >= 4 {
            let confirm = testKind == "long_term" ? "" : " After a short-term test, it recommends testing again to confirm first."
            return "That's at or above the EPA's action level of 4.0 pCi/L. The EPA recommends fixing a home at this level." + confirm
        }
        if pci >= 2 {
            return "That's below the EPA's action level of 4.0 pCi/L. The EPA suggests considering a fix between 2 and 4 pCi/L."
        }
        return "That's below the EPA's action level of 4.0 pCi/L."
    }
}

@Observable
@MainActor
private final class RadonTodayContext {
    var active = true
    let scope = HomeClaimSessionScope(api: .shared)

    func requireCurrent() throws {
        try scope.requireCurrent()
        try Task.checkCancellation()
        guard active, !AppLockManager.shared.isLocked, UIApplication.shared.isProtectedDataAvailable else { throw CancellationError() }
    }
}

/// Kept only in memory for the same Home and signed-in session. Fresh task
/// capabilities must allow the action before these fields are shown again.
private struct RadonTodayDraft {
    let kind: String
    let taskId: String?
    let date: Date
    let hasDate: Bool
    let result: String
    let reportMessage: String?
    let reportFailed: Bool
    let reportTestKind: String?
}

@Observable
@MainActor
private final class RadonTodayState {
    let homeId: String
    let context: RadonTodayContext
    let access: HomeTaskAccess
    var task: HomeTaskDTO?
    var canCreate = false
    var loaded = false
    var busy = false
    var error: String?
    var dismissedUntil: Date?
    var firstUseDismissed = false
    var coordinator: HomeTaskCreationCoordinator?
    var sheet: String?
    var selectedDate = Date()
    var hasDate = false
    var result = ""
    var retained: CreateHomeTaskRequest?
    /// "Read a lab report" in the yes sheet: the reading, what it found, and the test kind it saw.
    var readingReport = false
    var reportMessage: String?
    var reportFailed = false
    var reportTestKind: String?
    /// The person is in a camera, photo or PDF picker opened from the sheet. The scene going
    /// inactive meanwhile (the camera's permission alert) doesn't end the sheet.
    var choosingReport = false
    /// The viewer can't read the household's tasks (e.g. a guest): the card isn't theirs to answer.
    var noTaskAccess = false
    /// Showing the previous lifecycle's answer while this one re-checks.
    private var carried = false
    /// When this lifecycle's own check answered (Today's fresh window).
    private var answeredAt: Date?
    private var interruptedDraft: RadonTodayDraft?

    init(homeId: String) {
        self.homeId = homeId
        let context = RadonTodayContext()
        self.context = context
        access = HomeTaskAccess(homeId: homeId) { try context.requireCurrent() }
        dismissedUntil = UserDefaults.standard.object(forKey: "radonCard.dismissedUntil.\(homeId)") as? Date
        firstUseDismissed = UserDefaults.standard.bool(forKey: "firstUse.dismissed.\(homeId)")
    }

    /// A new lifecycle for the same home keeps showing what `previous` showed
    /// until its own check answers (coming back to Today never blanks the card).
    convenience init(homeId: String, showing previous: RadonTodayState?) {
        self.init(homeId: homeId)
        guard let previous, previous.homeId == homeId, previous.context.scope.isCurrent else { return }
        interruptedDraft = previous.interruptedDraft
        guard previous.loaded else { return }
        task = previous.task
        canCreate = previous.canCreate
        loaded = true
        carried = true
    }

    var hidden: Bool {
        noTaskAccess || (task == nil && (dismissedUntil.map { $0 > Date() } ?? false))
    }

    private static func isForbidden(_ error: any Error) -> Bool {
        if case .forbidden = error as? APIError { return true }
        return false
    }

    /// Coming back to Today inside its fresh window (Instant Screens: 10
    /// minutes) with nothing marked out of date since (a task or household
    /// change, `today`, coming back after 15 minutes): this lifecycle, with
    /// its task session, carries on without a request.
    func resumeIfFresh() -> Bool {
        guard interruptedDraft == nil, let answeredAt, loaded, error == nil, access.isCurrent,
              Date().timeIntervalSince(answeredAt) < ScreenDataKind.today.freshFor,
              !ScreenStore.shared.wasMarked(topics: [ScreenTopic.today, ScreenTopic.home(homeId)], kind: .today, since: answeredAt)
        else { return false }
        context.active = true
        return true
    }

    func suspend() {
        if let sheet {
            interruptedDraft = RadonTodayDraft(
                kind: sheet, taskId: task?.id, date: selectedDate, hasDate: hasDate, result: result,
                reportMessage: reportMessage, reportFailed: reportFailed, reportTestKind: reportTestKind
            )
        }
        context.active = false
        access.invalidatePending()
        coordinator?.hide()
        busy = false
        readingReport = false
        choosingReport = false
        sheet = nil
    }

    func load() async {
        let revision = access.lifecycleRevision
        do {
            try context.requireCurrent()
            let response = try await access.list()
            try context.requireCurrent()
            try access.requireCurrent(revision)
            task = RadonToday.selected(response.tasks)
            canCreate = response.collectionCapabilities?.canCreate == true
            loaded = true
            carried = false
            error = nil
            answeredAt = Date()
            restoreInterruptedDraft()
        } catch {
            guard (try? context.requireCurrent()) != nil, access.lifecycleRevision == revision, access.isCurrent else { return }
            // A failed re-check keeps the carried answer; a refusal still clears it.
            if carried, interruptedDraft == nil, !Self.isForbidden(error) { return }
            loaded = false
            canCreate = false
            if case .forbidden = error as? APIError {
                // A retry can't help someone who can't read the household's tasks.
                noTaskAccess = true
                self.error = nil
            } else {
                self.error = "Couldn't check your home's radon tasks. Try again."
            }
        }
    }

    private func restoreInterruptedDraft() {
        guard let draft = interruptedDraft else { return }
        // A different task must never receive a date intended for the previous one.
        guard draft.kind != "change" || draft.taskId == task?.id else {
            interruptedDraft = nil
            return
        }
        do {
            try open(draft.kind)
            // A dispatched request has its own durable, exact-payload recovery.
            if retained == nil {
                selectedDate = draft.date
                hasDate = draft.hasDate
                result = draft.result
                reportMessage = draft.reportMessage
                reportFailed = draft.reportFailed
                reportTestKind = draft.reportTestKind
            }
            interruptedDraft = nil
        } catch {
            self.error = "Your draft is retained. Reopen Tasks to check your access, then return here."
        }
    }

    func open(_ kind: String) throws {
        try context.requireCurrent()
        guard loaded, kind == "change" ? task?.capabilities?.canEdit == true : canCreate else { throw HomeTaskAccess.AccessError.denied }
        error = nil
        hasDate = false
        result = ""
        readingReport = false
        reportMessage = nil
        reportFailed = false
        reportTestKind = nil
        selectedDate = kind == "yes" ? Date() : (Calendar.autoupdatingCurrent.date(byAdding: .day, value: 14, to: Date()) ?? Date())
        retained = nil
        if kind != "change" {
            let creation = HomeTaskCreationCoordinator(
                home: homeId,
                origin: APIClient.shared.apiBaseURL,
                access: access,
                store: PendingHomeTaskCreateStore()
            )
            try creation.restore()
            if let pending = creation.pending {
                guard pending.payload.details?["suggestion"]?.stringValue == "radon_test", pending.payload.visibility == "members" else {
                    throw HomeTaskCreationCoordinator.RecoveryError.changedRequest
                }
                retained = pending.payload
                selectedDate = RadonToday.date(pending.payload.dueAt) ?? Date()
                hasDate = pending.payload.details?["tested_on"]?.stringValue != nil
                result = pending.payload.details?["result_pci"]?.numberValue.map { String($0) } ?? ""
            }
            coordinator = creation
        } else {
            selectedDate = RadonToday.date(task?.dueAt) ?? selectedDate
        }
        sheet = retained.map { $0.status == "done" ? "yes" : "no" } ?? kind
    }

    func save() async {
        guard let sheet, !busy else { return }
        let revision = access.lifecycleRevision
        busy = true
        defer { if access.lifecycleRevision == revision, context.active { busy = false } }
        do {
            try context.requireCurrent()
            if sheet != "yes",
               Calendar.autoupdatingCurrent.startOfDay(for: selectedDate) < Calendar.autoupdatingCurrent.startOfDay(for: Date()),
               retained == nil {
                throw APIError.invalidResponse
            }
            if sheet == "change", let task {
                _ = try await access.edit(taskId: task.id, patch: HomeTaskEditPatch(values: ["due_at": RadonToday.dueAt(selectedDate)]))
            } else {
                guard let coordinator else { throw APIError.invalidResponse }
                _ = try await coordinator.save(retained ?? RadonToday.payload(
                    tested: sheet == "yes",
                    date: selectedDate,
                    hasDate: hasDate,
                    result: result
                ))
            }
            try context.requireCurrent()
            try access.requireCurrent(revision)
            self.sheet = nil
            retained = nil
            await load()
            try context.requireCurrent()
            if sheet != "change" {
                await PilotEvents.shared.send(
                    .suggestionDecision,
                    meta: ["suggestion": "radon_test", "decision": sheet == "yes" ? "already_tested" : "reminder_added"],
                    scope: context.scope
                )
            }
        } catch {
            guard (try? context.requireCurrent()) != nil, access.isCurrent, access.lifecycleRevision == revision else { return }
            retained = coordinator?.pending?.payload
            self.error = retained == nil ? "Couldn't save this task. Check the date and result, then try again."
                : "Couldn't confirm your task. Your saved request is retained; try again."
        }
    }

    /// Fills the yes sheet from a photo or PDF of the lab's report. Nothing is saved: the
    /// person checks the result and date and taps Save.
    func readReport(_ file: MultipartFile?) async {
        choosingReport = false
        guard sheet == "yes", retained == nil, !busy, !readingReport else { return }
        // VoiceOver hears what the message under the button now says (Android's is a live region).
        defer { if let reportMessage { AccessibilityNotification.Announcement(reportMessage).post() } }
        guard let file else {
            reportMessage = "Couldn't open that file. Choose a photo, or a PDF of 10 MB or less."
            reportFailed = true
            return
        }
        let revision = access.lifecycleRevision
        readingReport = true
        reportMessage = nil
        defer { if access.lifecycleRevision == revision, context.active { readingReport = false } }
        do {
            try context.requireCurrent()
            let reading = try await MultipartUploader.shared.readRadonReport(file: file)
            try context.requireCurrent()
            try access.requireCurrent(revision)
            guard sheet == "yes" else { return }
            fill(from: reading)
        } catch {
            guard (try? context.requireCurrent()) != nil, access.lifecycleRevision == revision, sheet == "yes" else { return }
            reportMessage = aiReaderMessage(error, fallback: "Couldn't read that report. Type the result yourself.")
            reportFailed = true
        }
    }

    /// Only what the report shows changes: the result, and the test date when it has one.
    private func fill(from reading: AIRadonReportResponse) {
        let read = reading.result
        if let value = read.valuePci, value.isFinite, value >= 0 { result = RadonToday.plain(value) }
        if let day = read.testedOn, let date = RadonToday.date(day) {
            hasDate = true
            selectedDate = date
        }
        reportTestKind = read.testKind
        reportMessage = [read.summary, reading.note, "Check the result and date, then tap Save."]
            .compactMap { $0 }.joined(separator: " ")
        reportFailed = false
    }

    func dismiss() async {
        guard (try? context.requireCurrent()) != nil else { return }
        dismissedUntil = Calendar.autoupdatingCurrent.date(byAdding: .day, value: 30, to: Date())
        UserDefaults.standard.set(dismissedUntil, forKey: "radonCard.dismissedUntil.\(homeId)")
        await PilotEvents.shared.send(.suggestionDecision, meta: ["suggestion": "radon_test", "decision": "not_now"], scope: context.scope)
    }
}

private struct RadonTodayCard: View {
    @Bindable var state: RadonTodayState
    let data: PlaceLeadRadonData
    /// Inside home setup: no label or card of its own.
    var embedded = false

    var body: some View {
        if !state.hidden {
            if !embedded { PlaceDetailSectionLabel(text: "Radon") }
            frame {
                VStack(alignment: .leading, spacing: 12) {
                    if !state.loaded {
                        Text("Checking your home's radon tasks…").font(.system(size: 14)).foregroundStyle(Theme.Color.appTextSecondary)
                    } else if let task = state.task {
                        Text(RadonToday.message(task)).font(.system(size: 16, weight: .semibold))
                        if task.status != "done", task.capabilities?.canEdit == true {
                            GhostButton(title: "Change date") { open("change") }
                        }
                    } else {
                        Text("Was radon tested during your inspection or since you moved in?")
                            .font(.system(size: 16, weight: .semibold))
                        Text(
                            "\(data.countyName ?? "Your county") is in the EPA's \(zone) radon zone. "
                                + "The EPA recommends testing every home, whatever the zone."
                        )
                        .font(.system(size: 14)).foregroundStyle(Theme.Color.appTextSecondary)
                        if state.loaded {
                            HStack {
                                GhostButton(title: "Yes", isEnabled: state.canCreate) { open("yes") }
                                GhostButton(title: "No or not sure", isEnabled: state.canCreate) { open("no") }
                            }
                            GhostButton(title: "Not now") { await state.dismiss() }
                        }
                    }
                    if let error = state.error {
                        Text(error).font(.system(size: 13)).foregroundStyle(Theme.Color.error)
                        if !state.loaded { GhostButton(title: "Try again") { await state.load() } }
                    }
                    Link("EPA radon zones", destination: URL(string: "https://www.epa.gov/radon/epa-map-radon-zones-0")!)
                        .font(.system(size: 12)).foregroundStyle(Theme.Color.primaryInk)
                }
            }
            .accessibilityIdentifier("todayRadonCard")
            .sheet(isPresented: Binding(get: { state.sheet != nil }, set: { if !$0 { state.sheet = nil } })) {
                RadonTodaySheet(state: state)
            }
        }
    }

    @ViewBuilder
    private func frame(@ViewBuilder _ content: () -> some View) -> some View {
        if embedded {
            content().padding(.vertical, 8)
        } else {
            PlaceDetailCard { content() }
        }
    }

    private var zone: String {
        data.radonZone == 1 ? "highest" : (data.radonZone == 2 ? "moderate" : "lowest")
    }

    private func open(_ kind: String) {
        do { try state.open(kind) } catch {
            guard (try? state.context.requireCurrent()) != nil else { return }
            state.error = "Couldn't open this task action. Reopen Tasks to recover any saved request."
        }
    }
}

private struct RadonTodaySheet: View {
    @Bindable var state: RadonTodayState

    private var tested: Bool {
        state.sheet == "yes"
    }

    /// A result or a date is filled in, or a report is being read: Esc doesn't drop those, nor does a tap beside the sheet.
    private var holdsAnswer: Bool {
        state.readingReport || !state.result.isEmpty || state.hasDate
    }

    /// The title sits in the body, as on Android, so it can wrap instead of
    /// running into a top-bar action; the action is a full-width button below.
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 8) {
                    Text(tested ? "When was it tested?" : "Add a radon test to your list")
                        .pantopusTextStyle(.h3)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, 10)
                        .accessibilityAddTraits(.isHeader)
                    Button { state.sheet = nil } label: {
                        Icon(.x, size: 22, color: Theme.Color.appText)
                            .frame(width: 44, height: 44)
                    }
                    .disabled(state.busy)
                    .accessibilityLabel("Close")
                    .accessibilityIdentifier("radonSheetClose")
                    .closesOnEscape(enabled: !state.busy && !holdsAnswer) { state.sheet = nil }
                }
                VStack(alignment: .leading, spacing: 16) {
                    if state.retained != nil {
                        Text("An earlier task request is saved. Save retries that exact request.")
                            .font(.callout)
                    }
                    if tested {
                        RadonReportControl(state: state)
                        Toggle("Test date (optional)", isOn: $state.hasDate)
                        if state.hasDate { PlaceDateRow(title: "Test date", date: $state.selectedDate) }
                        TextField("Result (pCi/L)", text: $state.result)
                            .keyboardType(.decimalPad)
                            .textFieldStyle(.roundedBorder)
                        if let value = Double(state.result), value.isFinite, value >= 0 {
                            Text(RadonToday.explanation(value, testKind: state.reportTestKind))
                                .font(.system(size: 13))
                                .foregroundStyle(Theme.Color.appTextSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityIdentifier("radonSheetExplanation")
                            Link("What the EPA's action level means", destination: RadonToday.actionLevelURL)
                                .font(.system(size: 12))
                                .foregroundStyle(Theme.Color.primaryInk)
                        }
                    } else {
                        PlaceDateRow(
                            title: "Reminder date",
                            date: $state.selectedDate,
                            range: Calendar.autoupdatingCurrent.startOfDay(for: Date())...
                        )
                    }
                }
                // A reading in progress fills these fields; nothing is typed over it meanwhile.
                .disabled(state.busy || state.readingReport || state.retained != nil)
                // A picture of the lab's report dragged here is read as one picked with "Read a lab report".
                .acceptsDroppedPhotos(
                    limit: 1,
                    enabled: tested && !state.busy && !state.readingReport && state.retained == nil
                ) { photos in
                    guard let photo = photos.first else { return }
                    let jpeg = ListingPhotoProcessor.uploadData(from: photo.data)
                    Task { await state.readReport(jpeg.map(RadonReportControl.photoFile)) }
                }
                if let error = state.error { Text(error).foregroundStyle(Theme.Color.error) }
                PrimaryButton(
                    title: tested ? "Save" : "Add reminder",
                    isLoading: state.busy,
                    isEnabled: !state.busy && !state.readingReport && (state.retained != nil || valid)
                ) { await state.save() }
                    .accessibilityIdentifier("radonSheetCommit")
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 20)
        }
        .background(Theme.Color.appSurface)
        .keepsTypedWords(holdsAnswer, isBusy: state.busy)
        .presentationDetentsFittingContentOnIPad([.medium, .large])
    }

    private var valid: Bool {
        if state.sheet == "yes" {
            return state.result.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || Double(state.result)
                .map { $0.isFinite && $0 >= 0 } == true
        }
        return Calendar.autoupdatingCurrent.startOfDay(for: state.selectedDate) >= Calendar.autoupdatingCurrent.startOfDay(for: Date())
    }
}

/// "Read a lab report" in the radon yes sheet: a photo or PDF of the lab's report fills in
/// the result and test date, for the person to check and save. Mirrors Android `RadonReportControl`.
private struct RadonReportControl: View {
    @Bindable var state: RadonTodayState
    @State private var choosing = false
    @State private var camera = false
    @State private var library = false
    @State private var files = false
    @State private var item: PhotosPickerItem?
    @State private var captured: Data?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            GhostButton(title: "Read a lab report", isLoading: state.readingReport, isEnabled: !state.busy) { choosing = true }
                .accessibilityIdentifier("radonSheetReadReport")
                .accessibilityHint(
                    "Fills in the result and test date from a photo or PDF of your radon report. Nothing is saved until you tap Save."
                )
            if state.readingReport {
                Text("Reading the report…")
                    .font(.system(size: 12.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            } else if let message = state.reportMessage {
                Text(message)
                    .font(.system(size: 12.5))
                    .foregroundStyle(state.reportFailed ? Theme.Color.error : Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("radonSheetReportMessage")
            }
        }
        .confirmationDialog("Read a lab report", isPresented: $choosing, titleVisibility: .visible) {
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button("Take a photo") { present { camera = true } }
            }
            Button("Choose a photo") { present { library = true } }
            Button("Choose a PDF") { present { files = true } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The report from your radon lab or test kit.")
        }
        // A sheet, not a full-screen cover: covering Today would end the radon card's lifecycle.
        .sheet(isPresented: $camera, onDismiss: readCaptured) {
            SystemCameraPicker(isPresented: $camera) { image in
                captured = ListingPhotoProcessor.uploadData(from: image)
            }
            .ignoresSafeArea()
            // A page-sized sheet on an iPad, so the camera isn't a small form over Today.
            .presentationSizingPageOnIPad()
        }
        // `.compatible` hands over a JPEG for an iPhone's HEIC photo, which the reader can't open.
        .photosPicker(isPresented: $library, selection: $item, matching: .images, preferredItemEncoding: .compatible)
        .onChange(of: item) { _, picked in
            guard let picked else { return }
            item = nil
            Task {
                let data = try? await picked.loadTransferable(type: Data.self)
                let jpeg = data.flatMap { ListingPhotoProcessor.uploadData(from: $0) }
                await state.readReport(jpeg.map(Self.photoFile))
            }
        }
        .fileImporter(isPresented: $files, allowedContentTypes: [.pdf]) { result in
            let file = (try? result.get()).flatMap(Self.pdf)
            Task { await state.readReport(file) }
        }
        .onChange(of: camera || library || files) { _, open in
            if !open { state.choosingReport = false }
        }
    }

    private func present(_ picker: () -> Void) {
        state.choosingReport = true
        picker()
    }

    private func readCaptured() {
        guard let photo = captured else { return }
        captured = nil
        Task { await state.readReport(Self.photoFile(photo)) }
    }

    static func photoFile(_ jpeg: Data) -> MultipartFile {
        MultipartFile(fieldName: "file", filename: "radon-report.jpg", mimeType: "image/jpeg", data: jpeg)
    }

    /// The PDF the person chose; nil when it can't be read or is over the reader's 10 MB.
    private static func pdf(_ url: URL) -> MultipartFile? {
        let permitted = url.startAccessingSecurityScopedResource()
        defer { if permitted { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url), !data.isEmpty, data.count <= 10 * 1024 * 1024 else { return nil }
        return MultipartFile(fieldName: "file", filename: "radon-report.pdf", mimeType: "application/pdf", data: data)
    }
}

/// A date row: its title, then the date on a chip that opens the month
/// (`DayPickerSheet`). The chip always reads like "Nov 10, 2026": the compact picker
/// sized its chip for another date and squeezed a longer one into "11/10/26".
/// At accessibility text sizes the title moves above the chip.
private struct PlaceDateRow: View {
    let title: String
    @Binding var date: Date
    var range: PartialRangeFrom<Date> = Date.distantPast...
    /// What VoiceOver reads when the title alone doesn't say whose date it is.
    var accessibilityLabel: String?
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var choosing = false

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 8) {
                Text(title)
                chip
            }
        } else {
            HStack(spacing: 8) {
                Text(title)
                Spacer(minLength: 0)
                chip
            }
        }
    }

    private var chip: some View {
        Button {
            choosing = true
        } label: {
            Text(date, format: .dateTime.month(.abbreviated).day().year())
                .font(.body)
                .foregroundStyle(choosing ? Theme.Color.primaryInk : Theme.Color.appText)
                .padding(.horizontal, 12)
                .frame(minHeight: 34)
                .background(Theme.Color.appBorder, in: Capsule())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityLabel ?? title)
        .accessibilityValue(Text(date, format: .dateTime.month(.wide).day().year()))
        .pickerPopover(isPresented: $choosing, idealWidth: DayPickerSheet.width) {
            DayPickerSheet(title: title, spokenTitle: accessibilityLabel, date: $date, range: range) { choosing = false }
        }
    }
}
