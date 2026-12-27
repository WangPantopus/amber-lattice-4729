//
//  DesignedGallery.swift
//  Pantopus
//
//  Debug builds only: every designed screen by the caption of its picture
//  (`docs/product/autopilot-v2/08-ui-sketches-all-devices.html`), opened with made-up content. The first part's own
//  screens are real and opened in the app; this has what waits for its server. Reached from the token gallery, or by
//  launching with `PANTOPUS_DESIGNED=<number>` to open one at once.
//

#if DEBUG

import SwiftUI

struct DesignedGallery: View {
    /// The picture's number, in the order of the file.
    struct Entry: Identifiable, Hashable {
        let id: Int
        let title: String
    }

    struct Group: Identifiable {
        let title: String
        let entries: [Entry]

        var id: String {
            title
        }
    }

    static let groups: [Group] = [
        group("The first minute", [(0, "First visit"), (1, "One question, only if it helps"), (2, "One good answer")]),
        group("Today", [
            (3, "One thing needs you"), (4, "A very busy day: everything, by when"), (5, "A good idea"), (6, "Nothing to do"),
            (7, "Around you: one pick, then the news")
        ]),
        group("Every decision is the same sheet", [
            (8, "Buying something"), (9, "Telling people"), (10, "Booking help"), (11, "Sending a card"), (12, "Asking a caf\u{E9}"),
            (13, "After a few times: every weekday?")
        ]),
        group("Taken care of", [
            (14, "Everything, in one list"), (15, "One thing: a sentence you can edit"), (16, "Change it"),
            (17, "What Pantopus remembers")
        ]),
        group("When something goes wrong", [
            (18, "A receipt"), (19, "Something was wrong"), (20, "Then one clear next step"), (21, "Refund requested"),
            (22, "Only once the refund is confirmed")
        ]),
        group("The week, and time away", [
            (23, "Your week, ready on Sunday"), (24, "Added, with Undo"), (25, "A trip looks after home, too"), (26, "Away and offline")
        ]),
        group("Asking and permission", [(27, "Or just ask"), (28, "Permission, only when it helps")]),
        group("The caf\u{E9}\u{2019}s own Home", [(53, "The same card"), (54, "The same sheet, for the caf\u{E9}")]),
        group("On the lock screen (lock the phone within five seconds)", [
            (55, "7:00: it tells you first"), (56, "7:42: the same notification, updated"), (93, "The caf\u{E9} said no")
        ]),
        group("Loading and errors", [
            (74, "First opening: the page takes shape"), (75, "A slow refresh"), (76, "Opening the list"), (77, "Finding something"),
            (78, "Sending your order"), (79, "Today couldn\u{2019}t open"), (80, "One part couldn\u{2019}t load"), (81, "Nothing fits"),
            (82, "Nothing here yet"), (84, "It didn\u{2019}t go through"), (85, "We don\u{2019}t know yet"), (86, "The price changed"),
            (87, "The card was declined"), (88, "Offline: you can look, not order"), (89, "A skip that didn\u{2019}t go through"),
            (90, "7:31: the same card, and you can still skip"), (91, "Accepted: the only \u{201C}too late\u{201D}"),
            (92, "We couldn\u{2019}t tell you first"), (94, "The table fell through"), (95, "One person didn\u{2019}t get it")
        ])
    ]

    private static func group(_ title: String, _ entries: [(Int, String)]) -> Group {
        Group(title: title, entries: entries.map { Entry(id: $0.0, title: $0.1) })
    }

    /// Asked for at launch.
    static var asked: Int? {
        ProcessInfo.processInfo.environment["PANTOPUS_DESIGNED"].flatMap(Int.init)
    }

    @State private var path: [Entry] = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                ForEach(Self.groups) { group in
                    Section(group.title) {
                        ForEach(group.entries) { entry in
                            NavigationLink(value: entry) { Text("\(entry.id). \(entry.title)") }
                                .accessibilityIdentifier("designed.\(entry.id)")
                        }
                    }
                }
            }
            .navigationTitle("Designed screens")
            .readableColumn()
            .navigationDestination(for: Entry.self) { entry in
                DesignedScreen(number: entry.id) { path = [] }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
            }
        }
        .onAppear {
            if path.isEmpty, let asked = Self.asked, let entry = Self.groups.flatMap(\.entries).first(where: { $0.id == asked }) {
                path = [entry]
            }
        }
    }
}

extension View {
    /// The designed screen asked for at launch, in place of the app.
    @ViewBuilder
    func opensDesignedScreen() -> some View {
        if DesignedGallery.asked != nil { DesignedGallery() } else { self }
    }
}

/// One of them.
struct DesignedScreen: View {
    let number: Int
    let onBack: () -> Void
    @State private var sent = false

    /// The ones that are a sheet over the made-up Today.
    private static let sheets: [Int: Decision] = [
        8: DesignedDecisions.lunch, 9: DesignedDecisions.tellGroup, 10: DesignedDecisions.booking, 11: DesignedDecisions.card,
        12: DesignedDecisions.table, 28: DesignedDecisions.calendar, 78: DesignedDecisions.lunchSending,
        84: DesignedDecisions.lunchRefused, 85: DesignedDecisions.lunchUnknown, 86: DesignedDecisions.lunchPrice,
        87: DesignedDecisions.cardDeclined, 88: DesignedDecisions.lunchOffline, 94: DesignedDecisions.tableFell,
        95: DesignedDecisions.sentToFive
    ]
    private static let morningSheets: [Int: Decision] = [
        13: DesignedDecisions.everyWeekday, 16: DesignedDecisions.change, 89: DesignedDecisions.notSkipped, 91: DesignedDecisions.tooLate
    ]
    private static let receipts: [Int: Decision] = [
        18: DesignedDecisions.receipt, 19: DesignedDecisions.whatWasWrong, 20: DesignedDecisions.askRefund,
        21: DesignedDecisions.refundRequested, 22: DesignedDecisions.refunded
    ]

    var body: some View {
        if let decision = Self.sheets[number] {
            DesignedTodayView(day: DesignedDay(sky: .sunny, middle: .idea(DesignedDays.ideas[0])), decision: decision)
        } else if let decision = Self.morningSheets[number] {
            DesignedTodayView(day: DesignedDay(middle: .needs(DesignedDays.busy)), decision: decision)
        } else if let decision = Self.receipts[number] {
            DesignedCareView(decision: decision, waitsForRefund: number == 21)
        } else {
            page
        }
    }

    @ViewBuilder private var page: some View {
        switch number {
        case 0: DesignedFirstVisit()
        case 1: DesignedFirstVisit(asksWhere: true)
        case 2: OneAnswerView(answer: DesignedDays.answer, onBack: onBack, onYes: {}, onAnother: {})
        case 4: DesignedNeedsList()
        case 14: DesignedCareView()
        case 15: RegularThingView(thing: DesignedDays.coffee, onBack: onBack) { _ in }
        case 17: DesignedRemembered(onBack: onBack)
        case 23: YourWeekView(model: YourWeekModel(showing: DesignedDays.week()), onBack: onBack)
        case 24: YourWeekView(model: YourWeekModel(showing: DesignedDays.week(added: true)), onBack: onBack)
        case 25: TripHomeView(trip: DesignedDays.trip, onBack: onBack) { _ in }
        case 27: DesignedAskView(answer: .card)
        case 77: DesignedAskView(answer: .looking)
        case 81: DesignedAskView(answer: .nothingFits)
        case 53: DesignedCafeHome()
        case 54: DesignedCafeHome(opens: DesignedDecisions.tableForCafe)
        case 55: notice(DesignedNotices.first)
        case 56: notice(DesignedNotices.ready)
        case 93: notice(DesignedNotices.refused)
        case 76: DesignedEmptyCare(isLoading: true, onBack: onBack)
        case 82: DesignedEmptyCare(isLoading: false, onBack: onBack)
        default: DesignedTodayView(day: day)
        }
    }

    private var day: DesignedDay {
        switch number {
        case 5: DesignedDay(sky: .sunny, middle: .idea(DesignedDays.ideas[0]))
        case 6: DesignedDay(sky: .partly, middle: .needs(DesignedDays.quiet), comingUp: true)
        case 7: DesignedDay(sky: .sunny, middle: .none, around: true)
        case 26: DesignedDay(
                sky: .snow,
                middle: .away,
                place: "Union Station, Denver",
                date: "Wed, Mar 10",
                age: "You\u{2019}re offline. This is from 8:02 AM.",
                takingCare: "Pantopus is taking care of 2 things"
            )
        case 74: DesignedDay(sky: .none, middle: .loading, takingCare: nil)
        case 75: DesignedDay(middle: .needs(DesignedDays.busy), age: "Updating. This is from 6:58 AM.", isUpdating: true, takingCare: nil)
        case 79: DesignedDay(sky: .broken, middle: .couldNotLoad, takingCare: nil)
        case 80: DesignedDay(
                sky: .partly,
                middle: .unread(NeedsYouAnswer.Words(
                    title: NeedsYouSentences.unread.title,
                    line: "Something may be waiting. Things you\u{2019}ve set up, like weekday coffee, may still go ahead."
                )),
                comingUp: true
            )
        case 90: DesignedDay(middle: .needs(DesignedDays.sent))
        case 92: DesignedDay(middle: .notOrdered)
        default: DesignedDay(middle: .needs(DesignedDays.busy), showsHours: true, comingUp: true)
        }
    }

    private func notice(_ notice: DesignedNotices.Notice) -> some View {
        VStack(spacing: Spacing.s4) {
            Text(sent ? "Lock the phone now." : "Sends this notice to this phone in five seconds.")
                .scaledFont(17, weight: .semibold)
                .multilineTextAlignment(.center)
            TakenCareWideButton(title: "Send it", style: .filled, identifier: "designed.send") {
                sent = true
                Task { await DesignedNotices.send(notice) }
            }
            TakenCareWideButton(title: "Back", identifier: "designed.back", action: onBack)
        }
        .padding(Spacing.s5)
        .frame(maxWidth: 420, maxHeight: .infinity)
        .frame(maxWidth: .infinity)
        .background(Theme.Color.appBg)
    }
}

/// The first visit, and its one question.
private struct DesignedFirstVisit: View {
    var asksWhere = false
    @State private var decision: Decision?
    @State private var shows = false

    var body: some View {
        VStack(spacing: 0) {
            DesignedHeader(place: "No address yet")
            FirstVisitView(choices: DesignedDays.firstVisit, onChoose: { _ in decision = DesignedDecisions.whereAreYou }, onAsk: {})
        }
        .background(Theme.Color.appBg)
        .decision($decision) { _, _ in
            decision = nil
            shows = true
        }
        .navigationDestination(isPresented: $shows) {
            OneAnswerView(answer: DesignedDays.answer, onBack: { shows = false }, onYes: {}, onAnother: {})
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
        }
        .opensDesigned(asksWhere ? DesignedDecisions.whereAreYou : nil, in: $decision)
    }
}

/// "Taken care of" before its first answer, and with nothing on it.
private struct DesignedEmptyCare: View {
    let isLoading: Bool
    let onBack: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            TakenCareTopBar(title: TakenCareSentences.title, onBack: onBack)
            ScrollView {
                if isLoading {
                    TakenCareSkeleton().padding(.horizontal, Spacing.s4)
                } else {
                    EmptyState(
                        icon: .sparkles,
                        headline: TakenCareSentences.emptyTitle,
                        subcopy: TakenCareSentences.emptyLine,
                        cta: EmptyState.CTA(title: TakenCareSentences.ask) {},
                        tint: Theme.Color.magicBg,
                        accent: Theme.Color.magic
                    )
                    .padding(.top, Spacing.s16)
                }
            }
        }
        .background(Theme.Color.appBg)
    }
}

#endif
