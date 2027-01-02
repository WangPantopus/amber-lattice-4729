//
//  WalkInLineParts.swift
//  Pantopus
//
//  The walk-in line's way in from Bookings, its rows, and its two sheets: somebody who came in, and somebody who waits.
//

import SwiftUI

/// Under the tabs of a business's Bookings: only once the line was read, so it never leads to a page this server or this
/// person hasn't got.
struct WalkInLineLink: View {
    let owner: SchedulingOwner
    let isOffered: Bool
    let action: () -> Void
    @State private var line: WalkInLineDTO?

    var body: some View {
        VStack(spacing: Spacing.s0) {
            if let line, isOffered {
                Button(action: action) {
                    HStack(spacing: Spacing.s2) {
                        Icon(.users, size: 16, color: Theme.Color.primaryInk)
                        Text(line.waiting > 0 ? "Walk-in line \u{00B7} \(line.waiting)" : "Walk-in line")
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.primaryInk)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Spacing.s4)
                .accessibilityLabel(line.waiting > 0 ? "Walk-in line, \(line.waiting) waiting" : "Walk-in line")
                .accessibilityIdentifier("scheduling.bookingsInbox.walkInLine")
            }
        }
        .task(id: isOffered) { await read() }
        .onBookingsChanged { await read() }
    }

    private func read() async {
        guard isOffered else { return }
        do {
            line = try await APIClient.shared.request(SchedulingEndpoints.walkInLine(owner: owner, placeId: nil))
        } catch APIError.notFound, APIError.forbidden {
            line = nil
        } catch {
            // Not read: what was known stays.
        }
    }
}

struct LineWords: View {
    let title: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
            Text(text)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// "With Ines", "Drew, since 1:58".
struct LineFact: View {
    let title: String
    let value: String
    var opens = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
            Text(title)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(value)
                .foregroundStyle(opens ? Theme.Color.primaryInk : Theme.Color.appText)
                .multilineTextAlignment(.trailing)
        }
        .scaledFont(15)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}

struct LineProblem: View {
    let text: String

    var body: some View {
        DispatchNote(text: text, icon: .alertCircle, tint: Theme.Color.error)
            .frame(maxWidth: .infinity, alignment: .leading)
            .onAppear { AccessibilityNotification.Announcement(text).post() }
            .accessibilityIdentifier("scheduling.walkInLine.problem")
    }
}

struct LinePersonRow: View {
    let person: WalkInLineDTO.Person
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Spacing.s3) {
                Text("\(person.number)")
                    .scaledFont(14, weight: .bold)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .frame(minWidth: 34, minHeight: 34)
                    .background(Theme.Color.appSurfaceSunken, in: Capsule())
                LineWords(title: person.name, text: person.line)
                if person.state == "here" {
                    Text("Here")
                        .scaledFont(12, weight: .semibold)
                        .foregroundStyle(Theme.Color.success)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 3)
                        .background(Theme.Color.successBg, in: Capsule())
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s3)
            .contentShape(Rectangle())
            .pointerHighlight()
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("scheduling.walkInLine.person.\(person.number)")
    }
}

extension WalkInLineDTO.Person {
    /// "Beard trim, joined 1:48"
    var line: String {
        [service, "joined \(joinedText)"].compactMap(\.self).joined(separator: ", ")
    }
}

// MARK: - Sheets

/// Somebody who waits: call them before their turn, send them back, or take them off.
struct LinePersonSheet: View {
    let model: WalkInLineModel
    let person: WalkInLineDTO.Person
    let onClose: () -> Void
    @State private var asksToRemove = false

    /// As they stand now: the line is read again under the sheet.
    private var current: WalkInLineDTO.Person {
        model.line?.people.first { $0.id == person.id } ?? person
    }

    var body: some View {
        let isLast = current.number >= model.line?.people.count ?? 0
        LineSheet(title: current.name, isBusy: model.isBusy, onClose: onClose) {
            Text(current.line)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let problem = model.problem(at: .sheet) { LineProblem(text: problem) }
            PrimaryButton(title: "Call \(current.name) now", isEnabled: !model.isBusy) {
                if await model.call(current, from: .sheet) { onClose() }
            }
            .accessibilityIdentifier("scheduling.walkInLine.person.call")
            if !isLast {
                GhostButton(title: "Skip", isEnabled: !model.isBusy) {
                    if await model.skipPerson(current, from: .sheet) { onClose() }
                }
                .accessibilityIdentifier("scheduling.walkInLine.person.skip")
            }
            GhostButton(title: "Take off the line", isEnabled: !model.isBusy) { asksToRemove = true }
                .accessibilityIdentifier("scheduling.walkInLine.person.remove")
        }
        .alert("Take \(current.name) off the line?", isPresented: $asksToRemove) {
            Button("Take off", role: .destructive) {
                Task { if await model.remove(current) { onClose() } }
            }
            Button("Keep their place", role: .cancel) {}
        } message: {
            Text("They lose their place. You can add them again, at the end.")
        }
        // Called or taken off on another device meanwhile.
        .onChange(of: model.line?.people.contains { $0.id == person.id }) { _, isThere in
            if isThere == false, model.problem(at: .sheet) == nil, !model.isBusy { onClose() }
        }
    }
}

/// Somebody who came in: a first name, and what they came for.
struct LineAddSheet: View {
    let model: WalkInLineModel
    let onClose: () -> Void
    @State private var name = ""
    @State private var serviceId = ""

    private var firstName: String {
        name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var services: [WalkInLineDTO.Service] {
        model.line?.services ?? []
    }

    private var service: WalkInLineDTO.Service? {
        services.first { $0.id == serviceId } ?? services.first
    }

    var body: some View {
        LineSheet(title: "Add someone at the door", isBusy: model.isBusy, hasWords: !firstName.isEmpty, onClose: onClose) {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                PantopusTextField("First name", text: $name, identifier: "scheduling.walkInLine.name")
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .onChange(of: name) { _, typed in
                        if typed.count > WalkInLineModel.longestName { name = String(typed.prefix(WalkInLineModel.longestName)) }
                    }
                Text("First name only. It's gone the day after.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text("What they came for")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .accessibilityHidden(true)
                Picker("What they came for", selection: Binding(get: { service?.id ?? "" }, set: { serviceId = $0 })) {
                    ForEach(services) { Text("\($0.name), \($0.minutes) min").tag($0.id) }
                }
                .pickerStyle(.menu)
                .tint(Theme.Color.primaryInk)
                .accessibilityIdentifier("scheduling.walkInLine.service")
            }
            if let problem = model.problem(at: .sheet) { LineProblem(text: problem) }
            PrimaryButton(title: "Add to the line", isEnabled: !model.isBusy && !firstName.isEmpty && service != nil) {
                guard let service else { return }
                if await model.add(firstName, serviceId: service.id) { onClose() }
            }
            .accessibilityIdentifier("scheduling.walkInLine.add.send")
        }
        .disabled(model.isBusy)
    }
}

/// A small sheet with a name and a few things under it.
private struct LineSheet<Content: View>: View {
    let title: String
    let isBusy: Bool
    var hasWords = false
    let onClose: () -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s3) {
                    Text(title)
                        .scaledFont(18, weight: .bold)
                        .foregroundStyle(Theme.Color.appText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityAddTraits(.isHeader)
                    Button("Cancel", action: onClose)
                        .scaledFont(15, weight: .medium)
                        .foregroundStyle(Theme.Color.primaryInk)
                        .frame(minHeight: 44)
                        .disabled(isBusy)
                        .accessibilityIdentifier("scheduling.walkInLine.sheet.close")
                }
                content()
            }
            .padding(Spacing.s4)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Theme.Color.appBg)
        .keepsTypedWords(hasWords, isBusy: isBusy)
        .closesOnEscape("Cancel", enabled: !isBusy && !hasWords, perform: onClose)
        .presentationDetentsFittingContentOnIPad([.medium, .large], dragIndicator: .visible)
    }
}
