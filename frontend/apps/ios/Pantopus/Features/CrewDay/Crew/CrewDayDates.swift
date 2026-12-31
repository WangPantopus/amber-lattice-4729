//
//  CrewDayDates.swift
//  Pantopus
//
//  Dates and hours a crew picks. The server reads a day as "2027-01-14" and an hour as "08:00", both on the street's own
//  clock, so they are kept as they are picked and never moved between time zones. And the form that offers new dates: two
//  or three for a whole day, one to three for one home. Each home answers for itself.
//

import SwiftUI

enum CrewDayClock {
    private static let days: DateFormatter = formatter("yyyy-MM-dd")
    private static let hours: DateFormatter = formatter("HH:mm")

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = format
        return formatter
    }

    static func day(_ date: Date) -> String {
        days.string(from: date)
    }

    /// The day it is where the street is; by this phone's clock where the server named no zone.
    static func day(_ date: Date, in zone: String?) -> String {
        guard let there = zone.flatMap(TimeZone.init(identifier:)) else { return day(date) }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = there
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func date(_ day: String?) -> Date? {
        day.flatMap { days.date(from: String($0.prefix(10))) }
    }

    static func hour(_ date: Date) -> String {
        hours.string(from: date)
    }

    static func time(_ hour: String) -> Date {
        hours.date(from: String(hour.prefix(5))) ?? hours.date(from: "08:00") ?? Date()
    }

    /// Minutes past midnight.
    static func minutes(_ date: Date) -> Int {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        return (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
    }

    static func fromToday(_ days: Int) -> Date {
        let today = Calendar.current.startOfDay(for: Date())
        return Calendar.current.date(byAdding: .day, value: days, to: today) ?? today
    }

    /// "Thursday, Jan 14".
    static func words(_ date: Date) -> String {
        date.formatted(.dateTime.weekday(.wide).month(.abbreviated).day())
    }

    /// "8 AM", "8:30 AM".
    static func words(hour date: Date) -> String {
        minutes(date) % 60 == 0 ? date.formatted(.dateTime.hour()) : date.formatted(.dateTime.hour().minute())
    }
}

/// A day, picked from a month that opens under the field.
struct CrewDayDateBox: View {
    let label: String
    @Binding var date: Date?
    let range: ClosedRange<Date>
    var hint: String?
    var problem: String?
    let identifier: String
    @State private var picks = false

    var body: some View {
        CrewDayField(label: label, hint: hint, problem: problem) {
            Button {
                Keyboard.close()
                picks = true
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(.calendar, size: 17, color: Theme.Color.appTextSecondary)
                    Text(date.map(CrewDayClock.words(_:)) ?? "Pick a date")
                        .scaledFont(16)
                        .foregroundStyle(date == nil ? Theme.Color.appTextMuted : Theme.Color.appText)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 11)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(Theme.Color.appSurface, in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(problem == nil ? Theme.Color.appBorderStrong : Theme.Color.error, lineWidth: 1)
                )
                .contentShape(Rectangle())
                .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
            .accessibilityValue(date.map(CrewDayClock.words(_:)) ?? "None")
            .accessibilityIdentifier(identifier)
            .pickerPopover(isPresented: $picks, idealWidth: DayPickerSheet.width) {
                DayPickerSheet(title: label, date: picked, range: range.lowerBound..., last: range.upperBound) { finish() }
            }
        }
    }

    /// Until one is picked the month stands on the first day it may be.
    private var picked: Binding<Date> {
        Binding(
            get: { date ?? min(max(range.lowerBound, CrewDayClock.fromToday(7)), range.upperBound) },
            set: { date = $0 }
        )
    }

    private func finish() {
        if date == nil { date = picked.wrappedValue }
        picks = false
    }
}

struct CrewDayTimeBox: View {
    let label: String
    @Binding var time: Date

    var body: some View {
        CrewDayField(label: label) {
            DatePicker(label, selection: $time, displayedComponents: .hourAndMinute)
                .labelsHidden()
                .datePickerStyle(.compact)
                .tint(Theme.Color.business)
                .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                .accessibilityLabel(label)
        }
    }
}

/// New dates to offer, and a short note with them.
struct CrewDayDatesForm: View {
    struct Offer: Identifiable {
        let id = UUID()
        var date: Date?
        var from: Date
        var until: Date
    }

    let least: Int
    let windowStart: String
    let windowEnd: String
    let button: String
    let isSending: Bool
    let problem: String?
    let onSend: @MainActor (CrewDayDatesBody) -> Void
    @State private var offers: [Offer]
    @State private var note: String

    init(
        least: Int,
        windowStart: String,
        windowEnd: String,
        note: String,
        button: String,
        isSending: Bool,
        problem: String?,
        onSend: @escaping @MainActor (CrewDayDatesBody) -> Void
    ) {
        self.least = least
        self.windowStart = windowStart
        self.windowEnd = windowEnd
        self.button = button
        self.isSending = isSending
        self.problem = problem
        self.onSend = onSend
        _note = State(initialValue: note)
        _offers = State(initialValue: (0..<least).map { _ in Self.offer(windowStart, windowEnd) })
    }

    private static func offer(_ start: String, _ end: String) -> Offer {
        Offer(from: CrewDayClock.time(start), until: CrewDayClock.time(end))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            ForEach(offers) { offer in
                let number = (offers.firstIndex { $0.id == offer.id } ?? 0) + 1
                CrewDayPanel {
                    CrewDayDateBox(
                        label: "Date \(number)",
                        date: $offers.row(offer).date,
                        range: CrewDayClock.fromToday(1)...CrewDayClock.fromToday(21),
                        identifier: "crewDay.dates.\(number)"
                    )
                    CrewDayBeside(spacing: Spacing.s3, alignment: .top) {
                        CrewDayTimeBox(label: "From", time: $offers.row(offer).from)
                        CrewDayTimeBox(label: "Until", time: $offers.row(offer).until)
                    }
                    if offers.count > least {
                        CrewDayQuietButton(title: "Remove date \(number)", icon: .trash2) { $offers.remove(offer) }
                    }
                }
            }
            if offers.count < 3 {
                CrewDayIconButton(title: "Add a date", icon: .plus) { offers.append(Self.offer(windowStart, windowEnd)) }
                    .accessibilityIdentifier("crewDay.dates.add")
            }
            CrewDayTextBox(label: "A short note (optional)", text: $note, limit: 300, lines: 2...5, identifier: "crewDay.dates.note")
            CrewDayProblemNote(text: problem)
            PrimaryButton(title: button, isLoading: isSending, isEnabled: offers.allSatisfy { $0.date != nil }) {
                let words = note.trimmingCharacters(in: .whitespacesAndNewlines)
                onSend(CrewDayDatesBody(
                    dates: offers.compactMap { offer in
                        offer.date.map { date in
                            .init(
                                date: CrewDayClock.day(date),
                                windowStart: CrewDayClock.hour(offer.from),
                                windowEnd: CrewDayClock.hour(offer.until)
                            )
                        }
                    },
                    note: words.isEmpty ? nil : words
                ))
            }
            .accessibilityIdentifier("crewDay.dates.send")
        }
    }
}
