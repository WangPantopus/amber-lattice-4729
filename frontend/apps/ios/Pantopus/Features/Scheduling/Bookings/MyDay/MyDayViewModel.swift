//
//  MyDayViewModel.swift
//  Pantopus
//
//  My day: the signed-in person's own visits at one business, and the other time they are busy. It follows today until
//  a day is picked. A day that can't be read, or may not be any more, leaves nothing of itself on screen.
//

import Foundation
import Observation

@Observable
@MainActor
final class MyDayViewModel {
    enum Phase: Equatable {
        case loading
        case loaded(MyDay)
        case denied
        case failed
    }

    /// What the page reads, and when it reads again at once.
    struct Key: Hashable {
        let day: String
        let tz: String
        let isActive: Bool
    }

    let businessId: String
    private(set) var phase: Phase = .loading
    private(set) var now = Date()
    private(set) var tz = TimeZone.current.identifier
    /// The day picked; nil follows today.
    private var picked: String?
    private let reader: MyDayReader
    private var reads = 0

    init(businessId: String, client: SchedulingClient = .shared) {
        self.businessId = businessId
        reader = MyDayReader(businessId: businessId, client: client)
    }

    var today: String {
        SchedulingTime.isoDay(now, tz: tz)
    }

    var day: String {
        picked ?? today
    }

    /// A day after today: its first visit is "First", not "Next".
    var isLaterDay: Bool {
        day > today
    }

    /// For the month, which picks a moment: noon of the day shown.
    var date: Date {
        get { MyDayTime.noon(of: day, tz: tz) ?? now }
        set { show(SchedulingTime.isoDay(newValue, tz: tz)) }
    }

    func move(by days: Int) {
        if let next = MyDayTime.day(day, adding: days, tz: tz) { show(next) }
    }

    func showToday() {
        tick()
        let before = day
        picked = nil
        if day != before { phase = .loading }
    }

    private func show(_ next: String) {
        guard next != day else { return }
        picked = next
        phase = .loading
    }

    /// The clock went on: "Next" moves, midnight brings the new day, and the phone may be in another time zone.
    func tick() {
        now = Date()
        let here = TimeZone.current.identifier
        if here != tz { (tz, phase) = (here, .loading) }
    }

    /// Nothing of the day stays while the app is away: the seat may be gone by the time it is back.
    func clear() {
        reads += 1
        phase = .loading
    }

    /// Asked for by the person: a page that had nothing to show says that it is trying.
    func retry() async {
        if case .loaded = phase {} else { phase = .loading }
        await read()
    }

    /// The day on screen stays while it is read again.
    func read() async {
        tick()
        reads += 1
        let (mine, day, tz) = (reads, day, tz)
        if case let .loaded(shown) = phase, shown.date != day { phase = .loading }
        let answer = await reader.read(date: day, tz: tz)
        guard mine == reads, day == self.day, tz == self.tz else { return }
        switch answer {
        case let .day(read): phase = .loaded(read)
        case .denied: phase = .denied
        case .missing, .failed: phase = .failed
        case .dropped: break
        }
    }
}

/// One visit, asked for again and again while its page is open. Once it was read, its place stays through a lost signal
/// or a failed read, in memory alone: somebody on the way loses the signal all the time. A clear no takes it away at once.
@Observable
@MainActor
final class MyDayVisitModel {
    enum Phase: Equatable {
        case checking
        /// `checked` is when the server last said so; `isOld` once a read after that failed.
        case shown(MyDayRow, checked: Date, isOld: Bool)
        /// Moved, canceled, or somebody else's now.
        case changed
        case denied
        case failed
    }

    let stop: MyDayStop
    let tz = TimeZone.current.identifier
    private(set) var phase: Phase = .checking
    private let reader: MyDayReader
    private var reads = 0

    init(businessId: String, stop: MyDayStop, client: SchedulingClient = .shared) {
        self.stop = stop
        reader = MyDayReader(businessId: businessId, client: client)
    }

    /// The address goes as soon as the page is left.
    func clear() {
        reads += 1
        phase = .checking
    }

    /// Asked for by the person: a page that had nothing to show says that it is trying.
    func retry() async {
        if case .shown = phase {} else { phase = .checking }
        await read()
    }

    func read() async {
        reads += 1
        let mine = reads
        let answer = await reader.read(date: stop.day, tz: tz, visitId: stop.id)
        guard mine == reads else { return }
        switch answer {
        case let .day(day):
            let same = day.rows.first { $0.id == stop.id && $0.visit != nil && $0.start == stop.start && $0.end == stop.end }
            phase = same.map { .shown($0, checked: Date(), isOld: false) } ?? .changed
        case .denied: phase = .denied
        case .missing: phase = .changed
        case .failed:
            if case let .shown(row, checked, _) = phase {
                phase = .shown(row, checked: checked, isOld: true)
            } else {
                phase = .failed
            }
        case .dropped: break
        }
    }
}
