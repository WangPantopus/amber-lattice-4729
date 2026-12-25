//
//  TodaySky.swift
//  Pantopus
//
//  The Today tab's "Now" card as a living sky over the resident's house:
//  the sky, the sun or the moon (in its real phase), clouds, rain, snow,
//  fog, wind and storms follow the reported weather and the time of day at
//  this address. The numbers sit on top, read exactly as before.
//
//  Motion is decoration, so it stops for Reduce Motion, an inactive app
//  and a card scrolled out of view; the still picture carries the same
//  scene. It keeps moving in Low Power Mode: rain held in mid-air reads as
//  a stuck screen, and the card draws at 30 frames a second at most.
//  Parity twin of Android's `TodaySky.kt`.
//

import SwiftUI

// MARK: - The hero card

/// The "Now" reading drawn over the living sky. Touch and hold, then
/// slide, to see the hours ahead (`TodaySkyScrub.swift`).
struct TodaySkyHero: View {
    let data: PlaceWeatherData
    let sun: PlaceSunriseSunsetData?
    /// The address calendar's upcoming dates: on the evening before a
    /// household pickup the bins stand at the curb.
    var pickups: [PlaceCalendarEvent] = []
    /// The air reading: smoke veils the sky, and bad air leads the card.
    var air: SkyAir?
    /// The resident's kind of home, and the far hill's lights after dusk.
    var home: SkyHome = .house
    var streetLights = 0
    var calendar: Calendar = .autoupdatingCurrent
    /// Tapping the bins shows the pickup schedule.
    var onBins: (() -> Void)?
    /// The house on Today (`TodaySkyHouseSpots.swift`): on a phone-width column the card is taller, the
    /// ground is drawn larger, and what is true now joins the picture as buttons. Nil is the card as it was.
    var house: SkyHouseButtons?

    /// The simpler Today (2026-12-24): taller where one column is wider than a phone (the open Duo upright, an iPad window
    /// beside another app), so what needs the person starts below the Duo's fold. And lower on a low screen (an iPhone SE),
    /// so the first thing's button and its deadline are above the tabs.
    var growsWithWidth = false

    static let height: CGFloat = 188
    static let wideHeight: CGFloat = 244
    static let lowHeight: CGFloat = 104
    /// The most room under the status bar and above the tabs that a low screen has.
    static let lowScreen: CGFloat = 620
    /// With the house on Today, on a phone-width column.
    static let houseHeight: CGFloat = 320

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var onScreen = true
    @State private var appeared = false
    /// The forecast hour slid to, an index into the hours ahead; nil is now.
    @State private var scrub: Int?
    /// When the card appeared or got new data: the sun or moon rises into place.
    @State private var shownAt = Date.distantPast
    /// How far the card has scrolled above the top of the page: the sky's far
    /// layer lags behind (a gentle parallax).
    @State private var hidden: CGFloat = 0
    /// The card's height at rest, kept while sliding: an hour with fewer chips
    /// never shrinks the card under the finger.
    @State private var restHeight: CGFloat = 0
    @State private var cardWidth: CGFloat = 0
    /// When each of the house's things became true: it fades in over 300 ms.
    @State private var thingsSince: [SkyHouseThings.Thing: Date] = [:]
    /// Two columns (iPad, the open Duo): the card keeps its proportions, so the house's things are left out.
    @Environment(\.placeColumnsSplit) private var twoColumns
    @Environment(\.todayScreenSpace) private var screenSpace

    private var isLow: Bool {
        growsWithWidth && Self.isLow(on: screenSpace, twoColumns: twoColumns)
    }

    /// The simpler Today's sky is low here: one column, on a screen as low as an iPhone SE's.
    static func isLow(on space: TodayScreenSpace?, twoColumns: Bool) -> Bool {
        guard !twoColumns, let height = space?.height, height > 0 else { return false }
        return height < lowScreen
    }

    /// The house's things, where the taller card shows them: a low screen has no room for it above what needs the person.
    private var shownHouse: SkyHouseButtons? {
        twoColumns || isLow ? nil : house
    }

    private var baseHeight: CGFloat {
        if shownHouse != nil { return Self.houseHeight }
        if isLow { return Self.lowHeight }
        return growsWithWidth && !twoColumns && cardWidth >= 560 ? Self.wideHeight : Self.height
    }

    /// Where the larger ground stands in the card, once the card has a width.
    private var spots: SkyHouseSpots? {
        guard shownHouse != nil, cardWidth > 0 else { return nil }
        return SkyHouseSpots(size: CGSize(width: cardWidth, height: max(baseHeight, restHeight)), home: home)
    }

    /// The chips stay left of the home's roof: the larger home's, and in two columns the small one's, which stands
    /// close to them in a column as narrow as a phone. (A phone's own card without the larger home is as it was.)
    private var chipsWidth: CGFloat? {
        if let spots { return max(CGFloat(spots.left) - 26, 96) }
        guard twoColumns, cardWidth > 0 else { return nil }
        return max(cardWidth * 0.7 - CGFloat(home.leftReach) - 26, 96)
    }

    private var animating: Bool {
        !reduceMotion && scenePhase == .active && onScreen && appeared
    }

    var body: some View {
        // The minute timeline moves the sky from day to dusk while the tab
        // stays open, even when the frame-by-frame motion is off.
        TimelineView(.everyClockMinute) { minute in
            let hours = SkyScrub.hours(data.hourly, after: minute.date)
            let picked = scrub.flatMap { hours.indices.contains($0) ? hours[$0] : nil }
            let nowMoment = SkyMoment.at(minute.date, sunrise: sun?.sunriseClock, sunset: sun?.sunsetClock, calendar: calendar)
            let nowNote = SkyNote.pick(now: minute.date, moment: nowMoment, weather: data, pickups: pickups, air: air, calendar: calendar)
            let when = picked?.date ?? minute.date
            let shown = picked.map { SkyScrub.weather(data, at: $0, calendar: calendar) } ?? data
            let moment = picked == nil ? nowMoment : SkyMoment.at(
                when,
                sunrise: sun?.sunriseClock,
                sunset: sun?.sunsetClock,
                calendar: calendar
            )
            let note = picked == nil ? nowNote : SkyNote.pick(
                now: when,
                moment: moment,
                weather: shown,
                pickups: pickups,
                air: air,
                calendar: calendar
            )
            let sky = SkyPalette.sky(moment.phase, SkyPalette.Weather(shown.conditionCode))
            // A new hour, phase or kind of weather crossfades in.
            let key = SceneKey(hour: picked?.date, phase: moment.phase, sky: SkyPalette.Weather(shown.conditionCode))
            ZStack(alignment: .topLeading) {
                scene(
                    SkyScene(
                        moment: moment,
                        weather: shown,
                        note: note,
                        season: SkySeason.at(when, calendar: calendar),
                        rain: SkyScrub.rain(data.hourly, at: when)
                    ),
                    shower: SkyNote.meteors(now: when, moment: moment, calendar: calendar) != nil,
                    rises: picked == nil,
                    // While an hour is picked the new things hide, as the bins do.
                    things: picked == nil ? shownHouse?.things : shownHouse?.things.atAnotherHour
                )
                .id(key)
                .transition(.opacity)
                TodaySkyReading(
                    reading: SkyReadingModel(now: data, note: nowNote, picked: picked, at: minute.date, calendar: calendar),
                    hours: hours.count,
                    scrub: $scrub,
                    chipsWidth: chipsWidth,
                    isLow: isLow
                )
                if picked == nil, let note, !note.bins.isEmpty, let onBins { binsButton(note, action: onBins) }
                if picked == nil, let house = shownHouse, let spots { SkyHouseTargets(house: house, spots: spots) }
                if let scrub, picked != nil { SkyScrubTrack(index: scrub, count: hours.count) }
                if !isLow { SkyScrubHint(hours: hours.count, scrubbing: scrub != nil) }
            }
            .animation(reduceMotion ? nil : .easeInOut(duration: picked == nil ? 0.6 : 0.18), value: key)
            // At least 188 pt; taller only if the chips wrap onto a second row,
            // so the reading is never clipped. The ground stays at the bottom either way.
            .frame(maxWidth: .infinity, minHeight: scrub == nil ? baseHeight : max(baseHeight, restHeight))
            .onGeometryChange(for: CGSize.self) { $0.size } action: { size in
                if scrub == nil { restHeight = size.height }
                cardWidth = size.width
            }
            // Behind the crossfade between two hours, so the page never shows through.
            .background(sky.mid.color)
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            // A hairline edge keeps a night sky from melting into the dark page.
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(
                SkyPalette.white.color(opacity: 0.1),
                lineWidth: 1
            ))
            .shadow(color: sky.mid.color(opacity: 0.28), radius: 14, y: 6)
            .modifier(SkyScrubGesture(scrub: $scrub, hours: hours.count, reduceMotion: reduceMotion))
        }
        .onAppear {
            appeared = true
            shownAt = .now
        }
        .onChange(of: data) { shownAt = .now }
        .onChange(of: house?.things) { old, new in
            for thing in SkyHouseThings.Thing.allCases where new?.has(thing) == true && old?.has(thing) != true {
                thingsSince[thing] = .now
            }
        }
        .onDisappear { appeared = false }
        .modifier(ScrollVisibility(onScreen: $onScreen))
        .onGeometryChange(for: CGFloat.self) { max(0, -$0.frame(in: .scrollView).minY).rounded() } action: { hidden = $0 }
        // A container, so the bins button keeps its own identifier.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("todaySkyHero")
    }

    /// What the scene shows: the moment, the weather and today's (or that
    /// hour's) note, and the season for the tree.
    private struct SkyScene {
        let moment: SkyMoment
        let weather: PlaceWeatherData
        let note: SkyNote?
        let season: SkySeason
        /// 0...1, from the forecast hour's chance of rain.
        let rain: Double
    }

    private struct SceneKey: Hashable {
        let hour: Date?
        let phase: SkyPalette.Phase
        let sky: SkyPalette.Weather
    }

    private func scene(_ shown: SkyScene, shower: Bool, rises: Bool, things: SkyHouseThings?) -> some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !animating)) { frame in
            // Eased over 0.9 s; in place at once without motion or while sliding.
            let progress = animating && rises ? min(max(frame.date.timeIntervalSince(shownAt) / 0.9, 0), 1) : 1
            let rise = 1 - pow(1 - progress, 3)
            let painter = TodaySkyPainter(
                condition: shown.weather.conditionCode,
                moment: shown.moment,
                temperature: shown.weather.currentTempF,
                note: shown.note,
                season: shown.season,
                meteorShower: shower,
                smoke: air?.smoke ?? 0,
                rain: shown.rain,
                home: home,
                streetLights: streetLights,
                windMph: shown.weather.windMph,
                windFrom: shown.weather.windDirection,
                still: !animating,
                things: fading(things, at: frame.date)
            )
            Canvas { context, size in
                painter.paint(
                    context,
                    size: size,
                    time: frame.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 86400),
                    rise: rise,
                    // A third of the way behind, never more than 60 pt, and not with Reduce Motion.
                    drift: reduceMotion ? 0 : min(Double(hidden) * 0.3, 60)
                )
            }
        }
        .accessibilityHidden(true)
    }

    /// Each of the house's things fades in over 300 ms; in place at once without motion.
    private func fading(_ things: SkyHouseThings?, at date: Date) -> SkyHouseThings? {
        guard var things, animating else { return things }
        for (thing, since) in thingsSince {
            things.shown[thing] = min(max(date.timeIntervalSince(since) / 0.3, 0), 1)
        }
        return things
    }

    /// The bins drawn at the curb, as a 44 pt button that shows the pickup schedule.
    private func binsButton(_ note: SkyNote, action: @escaping () -> Void) -> some View {
        GeometryReader { proxy in
            Button(action: action) {
                Color.clear.frame(width: 52, height: 44).contentShape(Rectangle()).pointerHighlight()
            }
            .buttonStyle(.plain)
            .position(spots?.bins(count: note.bins.count) ?? TodaySkyGround.binsCenter(in: proxy.size, count: note.bins.count, home: home))
            .accessibilityLabel(note.spoken)
            .accessibilityHint("Shows your pickup schedule.")
            .accessibilityIdentifier("todaySkyBins")
        }
    }
}

/// What the reading says: now with today's note, or the hour slid to.
struct SkyReadingModel {
    let weather: PlaceWeatherData
    /// "NOW", today's note or the hour slid to ("3 PM").
    let kicker: String
    /// A note sits on the chips' dark glass; "NOW" and an hour's time don't need it.
    let glass: Bool
    /// "Full moon tonight. Now, 60°, Overcast": one spoken reading instead of "60", "°" apart.
    let spoken: String
    /// The hour slid to, said after each VoiceOver adjustment.
    let value: String
    let chips: [String]
    let spokenChips: String

    init(now data: PlaceWeatherData, note: SkyNote?, picked: SkyScrubHour?, at now: Date, calendar: Calendar = .autoupdatingCurrent) {
        let shown = picked.map { SkyScrub.weather(data, at: $0, calendar: calendar) } ?? data
        weather = shown
        kicker = picked.map { SkyScrub.kicker($0, now: now, calendar: calendar) } ?? note?.kicker ?? "NOW"
        glass = picked == nil && note != nil
        let reading = "Now, \(Int(data.currentTempF.rounded()))°"
        let current = data.conditionLabel.isEmpty ? reading : "\(reading), \(data.conditionLabel)"
        spoken = note.map { "\($0.spoken) \(current)" } ?? current
        value = picked.map { SkyScrub.spoken($0, now: now, calendar: calendar) } ?? ""
        // High/low, feels-like (or an hour's chance of rain or its wind) and the wind
        // from 15 mph, each in a dark glass chip: they sit near the bright horizon,
        // where white text alone can't keep 4.5:1.
        var chips: [String] = []
        var said: [String] = []
        if let hi = shown.highF, let lo = shown.lowF {
            chips.append("H \(Int(hi.rounded()))° · L \(Int(lo.rounded()))°")
            said.append("High \(Int(hi.rounded()))°, low \(Int(lo.rounded()))°")
        }
        if let picked, let chip = SkyScrub.chip(picked) {
            chips.append(chip.text)
            said.append(chip.spoken)
        } else if picked == nil, let feels = shown.feelsLikeF {
            chips.append("Feels like \(Int(feels.rounded()))°")
            said.append("feels like \(Int(feels.rounded()))°")
        }
        if picked == nil, let wind = SkyWind.chip(shown.windMph) {
            chips.append(wind.text)
            said.append(wind.spoken)
        }
        self.chips = chips
        spokenChips = said.joined(separator: ", ")
    }
}

/// The reading over the sky: the kicker, the temperature, the condition and
/// the chips. VoiceOver adjusts it an hour at a time.
struct TodaySkyReading: View {
    let reading: SkyReadingModel
    let hours: Int
    @Binding var scrub: Int?
    /// The widest the chips' rows may be, where the home stands to their right.
    var chipsWidth: CGFloat?
    /// On a low screen the words stand beside the number.
    var isLow = false

    /// Kept free for the home on the right, but for a low card's first line.
    private static let besideHome: CGFloat = 96

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Group {
                if isLow {
                    HStack(alignment: .top, spacing: Spacing.s3) {
                        temperature(size: 46)
                        // A long note ("Golden hour 4:12 PM") runs on above the home's roof; the rest stays left of it.
                        VStack(alignment: .leading, spacing: 0) {
                            kicker
                            condition.padding(.trailing, Self.besideHome)
                        }
                        .padding(.top, 5)
                    }
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        kicker
                        temperature(size: 64).padding(.top, -2)
                        condition.padding(.top, -4)
                    }
                }
            }
            .shadow(color: SkyPalette.black.color(opacity: 0.28), radius: 3, y: 1)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(reading.spoken)
            .modifier(HourAdjuster(hours: hours, scrub: $scrub, value: reading.value))
            if !reading.chips.isEmpty {
                // Onto a second row rather than truncated: the wind chip, a narrow phone.
                FilterSheetFlowLayout(spacing: 6) { chipViews }
                    .frame(maxWidth: chipsWidth, alignment: .leading)
                    .padding(.trailing, isLow ? Self.besideHome : 0)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(reading.spokenChips)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .foregroundStyle(SkyPalette.white.color)
        .padding(.leading, 18)
        .padding(.top, isLow ? 8 : 14)
        .padding(.trailing, isLow ? 110 - Self.besideHome : 110)
        .padding(.bottom, isLow ? 12 : 36)
    }

    /// 14 pt bold (large text) in full white: it sits over the cloud deck on grey days.
    private var kicker: some View {
        Text(reading.kicker)
            .font(.system(size: 14, weight: .bold))
            .kerning(0.9)
            .background { if reading.glass { glass } }
    }

    private func temperature(size: CGFloat) -> some View {
        HStack(alignment: .top, spacing: 1) {
            Text("\(Int(reading.weather.currentTempF.rounded()))")
                .font(.system(size: size, weight: .light))
                .kerning(-2)
                .contentTransition(.numericText(value: reading.weather.currentTempF))
            Text("°")
                .font(.system(size: size * 34 / 64, weight: .light))
                .padding(.top, size / 16)
        }
    }

    /// 18 pt: large text, so 3:1 over the sky is enough (every scene clears it).
    @ViewBuilder private var condition: some View {
        if !reading.weather.conditionLabel.isEmpty {
            Text(reading.weather.conditionLabel)
                .font(.system(size: 18, weight: .semibold))
        }
    }

    /// A note is longer than "NOW" and can run under a bright cloud, so it
    /// sits on the chips' dark glass, drawn outside its frame so the card
    /// keeps its height.
    private var glass: some View {
        Capsule()
            .fill(SkyPalette.scrim.color(opacity: 0.45))
            .padding(.horizontal, -8)
            .padding(.vertical, -3)
    }

    private var chipViews: some View {
        ForEach(reading.chips, id: \.self) { chip in
            Text(chip)
                .font(.system(size: 13, weight: .semibold))
                .padding(.horizontal, 9)
                .padding(.vertical, 4)
                .background(Capsule().fill(SkyPalette.scrim.color(opacity: 0.45)))
        }
    }
}

/// VoiceOver's swipe up and down move through the hours ahead; nothing to
/// adjust without an hourly forecast.
private struct HourAdjuster: ViewModifier {
    let hours: Int
    @Binding var scrub: Int?
    let value: String

    func body(content: Content) -> some View {
        if hours > 0 {
            content
                .accessibilityValue(value)
                .accessibilityHint("Swipe up or down to hear the hours ahead.")
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: scrub = min((scrub ?? -1) + 1, hours - 1)
                    case .decrement: scrub = scrub.flatMap { $0 > 0 ? $0 - 1 : nil }
                    @unknown default: break
                    }
                }
        } else {
            content
        }
    }
}

/// Stops the sky's motion while the card is scrolled out of view (iOS 18+).
private struct ScrollVisibility: ViewModifier {
    @Binding var onScreen: Bool

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollVisibilityChange(threshold: 0.05) { onScreen = $0 }
        } else {
            content
        }
    }
}
