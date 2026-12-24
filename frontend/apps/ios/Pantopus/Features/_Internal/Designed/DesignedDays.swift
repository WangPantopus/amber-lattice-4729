//
//  DesignedDays.swift
//  Pantopus
//
//  Debug builds only: the made-up days, the week, the trip and the regular coffee the designed screens are shown with,
//  and what a tap leads to. A release build has none of it.
//

#if DEBUG

import SwiftUI

enum DesignedWeather {
    static func data(_ sky: DesignedDay.Sky) -> PlaceWeatherData? {
        switch sky {
        case .morning: make(53, .partlyCloudy, "Clearing", 61, 44)
        case .sunny: make(60, .clear, "Sunny", 61, 44)
        case .partly: make(61, .partlyCloudy, "Partly sunny", 61, 44)
        case .snow: make(38, .snow, "Light snow", 40, 29)
        case .none, .broken: nil
        }
    }

    /// The pictures show a morning or a midday sky, whatever the hour is now.
    static func calendar(_ sky: DesignedDay.Sky) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let now = calendar.dateComponents([.hour, .minute], from: Date())
        let wanted = sky == .morning ? 7 * 60 + 15 : 12 * 60 + 15
        let minutes = wanted - (now.hour ?? 0) * 60 - (now.minute ?? 0)
        let offset = minutes < -12 * 60 ? minutes + 24 * 60 : minutes
        calendar.timeZone = TimeZone(secondsFromGMT: offset * 60) ?? .autoupdatingCurrent
        return calendar
    }

    private static func make(
        _ now: Double, _ code: WeatherConditionCode, _ label: String, _ high: Double, _ low: Double
    ) -> PlaceWeatherData {
        PlaceWeatherData(
            currentTempF: now,
            conditionCode: code,
            conditionLabel: label,
            feelsLikeF: nil,
            highF: high,
            lowF: low,
            windMph: nil,
            windDirection: nil,
            hourly: [],
            daily: []
        )
    }
}

enum DesignedDays {
    static let coffeeThing = NeedsYouThing(
        id: "coffee",
        kind: "designed_coffee",
        title: "Oat cortado, pickup 7:42",
        subtitle: "Mill Caf\u{E9} \u{00B7} $6.25",
        line: "We\u{2019}ll order it unless you skip by 7:25",
        group: "Before 8:00",
        acts: [act("Skip today"), act("Change")],
        look: DesignedDecisions.coffee
    )

    /// The same coffee as a row: "Skip by 7:25".
    private static let coffeeRow: NeedsYouThing = {
        var row = coffeeThing
        row.line = "Skip by 7:25"
        return row
    }()

    private static func act(_ label: String, isMain: Bool = false) -> NeedsYouAct {
        NeedsYouAct(kind: .open(link: "designed"), label: label, isMain: isMain)
    }

    private static func thing(_ id: String, _ kind: String, _ title: String, _ line: String, _ group: String) -> NeedsYouThing {
        NeedsYouThing(id: id, kind: kind, title: title, line: line, group: group, acts: [act("Open")])
    }

    static let busy = NeedsYouAnswer(
        standing: .items,
        things: [
            coffeeThing,
            thing("bag", "task", "Put out Sam\u{2019}s sports bag", "By the door by 7:40", "Before 8:00"),
            thing("friends", "plan_requests", "2 friends want to join Saturday", "Lee and Marcus", "Today")
        ],
        moreLine: "2 more, next by 7:40"
    )

    static let veryBusy = NeedsYouAnswer(
        standing: .items,
        things: [
            thing("orders", "business_orders", "2 new orders at Chen Ceramics", "Waiting 4 minutes", "Before 8:00"),
            coffeeRow,
            thing("bag", "task", "Put out Sam\u{2019}s sports bag", "By the door by 7:40", "Before 8:00"),
            thing("friends", "plan_requests", "2 friends want to join Saturday", "Lee and Marcus", "Today"),
            thing("gutter", "dispatch_quotes", "New day for the gutter crew", "Monday, March 8 \u{00B7} $145", "Today"),
            thing("water", "bill", "Water bill", "$61.20, due today", "Today")
        ],
        moreLine: "5 more, next by 7:25",
        pageLine: "3 before 8:00. The rest can wait."
    )

    static let sent: NeedsYouAnswer = {
        var coffee = coffeeThing
        coffee.line = "Sent. You can skip until the caf\u{E9} accepts"
        coffee.acts = [act("Skip today")]
        return NeedsYouAnswer(standing: .items, things: [coffee, busy.things[1]], moreLine: "1 more, next by 7:40")
    }()

    static let quiet = NeedsYouAnswer(
        standing: .quiet, things: [], quiet: NeedsYouAnswer.Words(title: "You\u{2019}re all set.", line: "Enjoy your afternoon.")
    )

    static let ideas = [
        RightNowIdea(
            id: "lunch",
            look: DesignedDecisions.food,
            title: "45 minutes free. Lunch?",
            lines: ["Ginger bowl at Pier Kitchen, $12.40", "6-minute walk from work"],
            yes: "See lunch",
            no: "Not today"
        ),
        RightNowIdea(
            id: "soup",
            look: DesignedDecisions.food,
            title: "45 minutes free. Soup?",
            lines: ["Tomato soup at Harbor Deli, $9.50", "8-minute walk from work"],
            yes: "See lunch",
            no: "Not today"
        )
    ]

    static let walk = NeedsYouLook(.mapPin, Theme.Color.home, Theme.Color.homeBg)

    static let walks = [
        RightNowIdea(
            id: "loop",
            look: walk,
            title: "Riverfront loop",
            lines: ["18-minute walk \u{00B7} Free", "Starts 4 minutes from work"],
            yes: "Take me there",
            no: "Another idea"
        ),
        RightNowIdea(
            id: "garden",
            look: walk,
            title: "Mill Road garden",
            lines: ["12-minute walk \u{00B7} Free", "Starts 6 minutes from work"],
            yes: "Take me there",
            no: "Another idea"
        )
    ]

    static let news: [(title: String, line: String)] = [
        ("Waterfront market opens an hour later this spring", "Events \u{00B7} 4 replies"),
        ("Mill Road repaving starts Thursday at 8", "Roads & safety \u{00B7} 2 replies"),
        ("School board picks a new start time", "Kids & schools \u{00B7} 11 replies")
    ]

    static let firstVisit = [
        FirstVisitChoice(id: "lunch", look: DesignedDecisions.food, title: "Lunch nearby"),
        FirstVisitChoice(id: "do", look: walk, title: "Something to do"),
        FirstVisitChoice(id: "done", look: DesignedDecisions.work, title: "Get something done"),
        FirstVisitChoice(id: "friends", look: DesignedDecisions.people, title: "See friends")
    ]

    static let answer = OneAnswer(
        heading: "Something to do",
        near: "Near Waterfront Way, Vancouver",
        title: "Riverfront loop",
        line: "An 18-minute walk. Free. It starts 4 minutes away.",
        path: [
            OneAnswer.Point(latitude: 45.6226, longitude: -122.6800),
            OneAnswer.Point(latitude: 45.6236, longitude: -122.6785),
            OneAnswer.Point(latitude: 45.6238, longitude: -122.6755),
            OneAnswer.Point(latitude: 45.6231, longitude: -122.6737),
            OneAnswer.Point(latitude: 45.6223, longitude: -122.6750),
            OneAnswer.Point(latitude: 45.6224, longitude: -122.6776),
            OneAnswer.Point(latitude: 45.6226, longitude: -122.6800)
        ],
        yes: "Take me there",
        another: "Another idea"
    )

    static let coffee = RegularThing(
        title: "Oat cortado",
        sentence: [
            RegularThing.Piece(words: "Order an "), RegularThing.Piece(words: "oat cortado", changes: "drink"),
            RegularThing.Piece(words: " from "), RegularThing.Piece(words: "Mill Caf\u{E9}", changes: "place"),
            RegularThing.Piece(words: " for "), RegularThing.Piece(words: "7:42 pickup", changes: "time"),
            RegularThing.Piece(words: " on "), RegularThing.Piece(words: "weekdays", changes: "days"),
            RegularThing.Piece(words: ", until "), RegularThing.Piece(words: "March 31", changes: "end"),
            RegularThing.Piece(words: ". Never more than "), RegularThing.Piece(words: "$7 a day", changes: "limit"),
            RegularThing.Piece(words: ".")
        ],
        next: "Next: tomorrow, pickup 7:42",
        nextLine: "We tell you at 7:00. Skip by 7:25, or we order it at 7:30.",
        skip: "Skip tomorrow",
        lately: [
            RegularThing.Time(id: "today", title: "Today", line: "Picked up at 7:42 \u{00B7} $6.25", opens: true),
            RegularThing.Time(id: "monday", title: "Monday", line: "Picked up at 7:44 \u{00B7} $6.25", opens: true),
            RegularThing.Time(id: "friday", title: "Friday", line: "You skipped it")
        ]
    )

    static let trip = TripHome(
        title: "Denver",
        dates: "March 9 to 12",
        moments: [
            TripHome.Moment(id: "fly", day: "TUE", number: 9, title: "Fly at 2:10 PM", line: "PDX to Denver \u{00B7} $284"),
            TripHome.Moment(id: "meet", day: "WED", number: 10, title: "Meeting at 10:00", line: "12-minute walk from your hotel"),
            TripHome.Moment(
                id: "dinner", day: "THU", number: 11, title: "Dinner with the team", line: "7:00 PM \u{00B7} near Union Station"
            ),
            TripHome.Moment(id: "home", day: "FRI", number: 12, title: "Home by 6:30 PM", line: "Denver to PDX")
        ],
        care: [
            TripHome.Care(
                id: "dog",
                look: NeedsYouLook(.dog, Theme.Color.warning, Theme.Color.warningBg),
                title: "Biscuit",
                line: "Sam is feeding and walking"
            ),
            TripHome.Care(
                id: "packages",
                look: NeedsYouLook(.package, Theme.Color.primaryInk, Theme.Color.primary100),
                title: "Packages",
                line: "Priya next door is picking up"
            ),
            TripHome.Care(id: "coffee", look: DesignedDecisions.coffee, title: "Weekday coffee", line: "Off until Monday the 15th")
        ],
        whoKnows: "We\u{2019}ve told only Sam and Priya."
    )

    /// The drawn week; `added`: once its three jobs are on the list.
    static func week(added: Bool = false) -> WeekDTO {
        func day(_ number: Int, _ name: String, _ high: Int, _ condition: String, _ has: [WeekDTO.Day.Thing] = []) -> WeekDTO.Day {
            WeekDTO.Day(date: "2027-03-0\(number)", label: name, high: high, condition: condition, has: has)
        }
        func thing(_ title: String, _ line: String) -> WeekDTO.Day.Thing {
            WeekDTO.Day.Thing(title: title, line: line, link: nil)
        }
        func job(_ id: String, _ number: Int, _ name: String, _ high: Int, _ title: String, _ reason: String) -> WeekDTO.Row {
            WeekDTO.Row(
                id: id,
                title: title,
                reason: reason,
                date: "2027-03-0\(number)",
                label: name,
                high: high,
                ticked: true,
                state: added ? "added" : "open",
                note: nil
            )
        }
        return WeekDTO(
            state: "ready",
            id: "week",
            title: "Your week",
            line: "March 1 to 7",
            closesAt: nil,
            days: [
                day(1, "Mon", 52, "Sunny"),
                day(2, "Tue", 61, "Sunny"),
                day(3, "Wed", 57, "Partly sunny"),
                day(4, "Thu", 49, "Rain", [thing("Garbage and recycling", "From your pickup days")]),
                day(5, "Fri", 54, "Partly sunny", [thing("Golf?", "If a 4:00 spot opens. We\u{2019}ll ask first.")]),
                day(6, "Sat", 51, "Rain", [thing("Walk with friends", "9:00 AM")]),
                day(7, "Sun", 53, "Cloudy", [thing("Brunch with Dana", "11:00 AM")])
            ],
            house: WeekDTO.House(
                title: "For the house",
                rows: [
                    job("mow", 2, "Tue", 61, "Mow the front lawn", "Dry until Thursday\u{2019}s rain"),
                    job("smoke", 3, "Wed", 57, "Test the smoke alarms", "It\u{2019}s been six months"),
                    job("filter", 6, "Sat", 51, "Swap the furnace filter", "It\u{2019}s been three months")
                ],
                seenBy: "Sam will see these too.",
                added: added
                    ? WeekDTO.Added(id: "added", line: "3 added for the house", seenLine: "Sam sees them too", canUndo: true, problem: nil)
                    : nil
            ),
            questions: weekQuestions,
            questionsLine: "These send a message, so we ask you one at a time.",
            problem: nil,
            end: nil
        )
    }

    private static let weekQuestions = [
        WeekDTO.Question(
            id: "join",
            type: "plan_request",
            title: "Lee and Marcus want to join Saturday",
            line: "That makes 7 of you.",
            message: nil,
            people: [person("Lee"), person("Marcus")],
            actions: [
                action("plan_requests_accept", "Say yes", isMain: true),
                action("plan_requests_decline", "Not this time")
            ]
        ),
        WeekDTO.Question(
            id: "bins",
            type: "ask_home",
            title: "Ask Sam to take the bins?",
            line: "You\u{2019}re back late on Wednesday",
            message: WeekDTO.Question.Message(
                label: "Sam gets:",
                text: "Can you put the bins out on Wednesday by 8:00 PM? Just this once. "
                    + "Please answer by 6:00 PM that day, or Maya will do it."
            ),
            people: [person("Sam")],
            actions: [action("week_ask", "Ask Sam", isMain: true), action("week_mine", "I\u{2019}ll do it")]
        )
    ]

    private static func person(_ name: String) -> WeekDTO.Question.Person {
        WeekDTO.Question.Person(userId: name, name: name, pictureURL: nil)
    }

    private static func action(_ kind: String, _ label: String, isMain: Bool = false) -> WeekDTO.Question.Action {
        WeekDTO.Question.Action(
            kind: kind,
            label: label,
            style: isMain ? "filled" : "plain",
            link: nil,
            planId: "plan",
            requestIds: ["request"]
        )
    }
}

/// Where a tap on a made-up decision leads, so the way through can be tried.
enum DesignedFlow {
    static func next(_ shown: Decision, _ tap: DecisionTap) -> Decision? {
        switch tap {
        case let .act(id, _): step(shown.id, id)
        case .answer: DesignedDecisions.askRefund
        case .offer: nil
        }
    }

    private static func step(_ shown: String, _ act: String) -> Decision? {
        switch (shown, act) {
        case ("lunch", "order"): DesignedDecisions.lunchSending
        case ("lunch.price", "order"): DesignedDecisions.lunchSending
        case ("lunch.refused", "other"), ("lunch.declined", "card"): DesignedDecisions.lunch
        case ("receipt", "wrong"): DesignedDecisions.whatWasWrong
        case ("refund", "ask"): DesignedDecisions.refundRequested
        case ("tell", "send"): DesignedDecisions.sentToFive
        case ("table.fell", "tell"): DesignedDecisions.tellGroup
        case ("skip.failed", "again"): DesignedDecisions.tooLate
        default: nil
        }
    }
}

#endif
