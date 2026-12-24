//
//  PlaceTodayDetailContent+Now.swift
//  Pantopus
//
//  The simpler Today (founder, 2026-12-24), while `taken_care_of` is on: the sky, one Ask bar, the one thing that needs
//  the person, and what Pantopus is taking care of. Everything under them is the page it was, in the same order.
//
//  Where two columns fit (an iPad window, the open Duo sideways): the day on the left (the sky, Ask, the hours, what's
//  coming up at home), what needs the person on the right. At the accessibility text sizes what needs the person comes
//  before the weather. What its buttons do is in `TodayNowExtras.swift`.
//

import SwiftUI

extension PlaceTodayDetailContent {
    func todaySectionsNow(_ now: TodayNowExtras, proxy: ScrollViewProxy) -> some View {
        TodayNowColumns { large in
            if let lead = tab?.lead {
                lead.placeColumn(.leading, order: 0)
            }
            if let age = now.model.ageLine {
                TodayAgeLine(words: age, isUpdating: now.model.isSlow)
                    .placeColumn(.leading, order: 0)
            }
            if large {
                // A warning about the weather is the one thing that still comes before.
                advisories
                    .placeColumn(.leading, order: 1)
                needs(now)
                    .placeColumn(.leading, order: 2)
                underPicture(proxy: proxy)
                    .placeColumn(.leading, order: 3)
                picture(proxy: proxy)
                    .placeColumn(.leading, order: 4)
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    advisories
                    picture(proxy: proxy)
                    underPicture(proxy: proxy)
                }
                .placeColumn(.leading, order: 1, trimsTop: outsideTop)
                needs(now)
                    .placeColumn(.trailing, order: 2, trimsTop: Spacing.s5)
            }
            theDay(proxy: proxy)
            theHouse(proxy: proxy)
        }
        .sheet(isPresented: asksForReminder) { reminderPrimer }
    }

    /// What follows, in the page's own order: the hours, the sun, the briefs, what's coming up and the plans.
    @ViewBuilder
    private func theDay(proxy: ScrollViewProxy) -> some View {
        hours(proxy: proxy)
            .placeColumn(.leading, order: 5)
        VStack(alignment: .leading, spacing: 0) {
            sunCard
            skyShare
            if let localBriefs = tab?.localBriefs {
                TodayLocalBriefsCard(magazine: localBriefs, dayBrief: tab?.dayBrief)
            }
        }
        .placeColumn(.trailing, order: 6)
        VStack(alignment: .leading, spacing: 0) {
            if DispatchFlags.shared.isOn {
                DispatchNeedEntry(homeId: vm.calendarHomeId)
                    .padding(.top, houseOn ? 0 : Spacing.s3)
            }
            if let days = ChristmasCountdownCard.days(open: HolidayCardDoors.shared.isOpen) {
                ChristmasCountdownCard(days: days) { rootTabs.openChristmasCard() }
                    .padding(.top, 24)
            }
        }
        .placeColumn(.trailing, order: 7)
        agendaSection(proxy: proxy)
            .placeColumn(.leading, order: 8)
        if PlansFlags.shared.plans {
            PlansTodayCards(gapAbove: true, model: plansToday)
                .placeColumn(.trailing, order: 9)
        }
    }

    /// Then the air, the ballot, setup, the full conditions and Ask.
    @ViewBuilder
    private func theHouse(proxy: ScrollViewProxy) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            airTile(proxy: proxy)
            goodDay
        }
        .placeColumn(.leading, order: 10)
        VStack(alignment: .leading, spacing: 0) {
            ballotWeek
            setup(proxy: proxy)
        }
        .placeColumn(.trailing, order: 11)
        fullConditions
            .placeColumn(.leading, order: 12)
        if let tab {
            AskPantopusBox(action: tab.onAsk)
                .padding(.top, 24)
                .placeColumn(.trailing, order: 13)
        }
        if let addAddress = tab?.onAddAddress {
            TodayAreaAddAddressCard(action: addAddress)
                .padding(.top, 24)
                .placeColumn(.trailing, order: 14)
        }
    }

    /// The sky over the house, or what stands for it when the weather couldn't be read.
    @ViewBuilder
    private func picture(proxy: ScrollViewProxy) -> some View {
        if let weather = vm.section(.weather, in: intel) {
            if let data = readyWeather {
                skyPicture(data, proxy: proxy)
                    .padding(.top, 12)
            } else {
                PlaceDetailSectionLabel(text: "Weather")
                vm.fallbackCard(weather)
            }
        }
    }

    /// The Ask bar, then the house's question while it applies.
    @ViewBuilder
    private func underPicture(proxy: ScrollViewProxy) -> some View {
        if let tab {
            TodayAskBar(onAsk: tab.onAsk)
                .padding(.top, Spacing.s4)
            if readyWeather != nil, houseOn { houseQuestion(proxy: proxy) }
        }
    }

    private func needs(_ now: TodayNowExtras) -> some View {
        TodayNowSection(now: now)
    }

    @ViewBuilder
    private func hours(proxy: ScrollViewProxy) -> some View {
        if let weather = vm.section(.weather, in: intel), let data = readyWeather {
            VStack(alignment: .leading, spacing: 0) {
                hoursAhead(data)
                skyFooter(weather, proxy: proxy)
            }
            .padding(.top, Spacing.s4)
        }
    }

    private var readyWeather: PlaceWeatherData? {
        guard let weather = vm.section(.weather, in: intel), weather.status == .ready || weather.status == .stale else { return nil }
        return weather.weather
    }
}

/// Today's sections in their columns, told whether the text is so large that the page is rebuilt around what needs the
/// person.
private struct TodayNowColumns<Content: View>: View {
    @ViewBuilder let content: (_ large: Bool) -> Content
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        PlaceColumns(groupsOnPhones: true) {
            content(typeSize.isAccessibilitySize)
        }
    }
}
