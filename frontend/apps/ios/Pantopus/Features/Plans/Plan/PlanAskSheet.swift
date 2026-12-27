//
//  PlanAskSheet.swift
//  Pantopus
//
//  Boards J3 "Ask to join" and J4 "Ask to join a playdate": who's coming
//  (or the kids and their ages, with "I'll stay with my kids the whole
//  time"), an optional hello with quick phrases, what the host will see,
//  and "Send request".
//

import SwiftUI

struct PlanAskSheet: View {
    let card: PlanCardDTO
    /// The request being changed (J5 "Change who's coming").
    let previous: PlanAskPrefill?
    /// The host invited them: saying they're in lets them in, no request (planInvites.js).
    var invited = false
    /// Sends the request: nil when it went through, else why not (the server's sentence, as on Android).
    let onSend: (AskToJoinBody) async -> String?

    @Environment(\.dismiss) private var dismiss
    @State private var partySize = 1
    @State private var note = ""
    @State private var kidsCount = 1
    @State private var ages: Set<PlanKidsAgeBand> = []
    @State private var staysWithKids = false
    @State private var isSending = false
    @State private var failed: String?
    @FocusState private var noteFocused: Bool
    /// The content's height, so the sheet opens just tall enough (J3, J4).
    @State private var contentHeight: CGFloat = 0

    private static let noteLimit = 280

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s4) {
                header
                if card.kind == .playdate { kids } else { whoIsComing }
                // No "Say hi" on a business's plan that lets people in right away (board G4).
                if !joinsRightAway { hello }
                PlanScopeLine(text: scopeSentence)
                if let failed {
                    Text(failed)
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.error)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("planAskError")
                }
                Button(action: send) {
                    PlanButtonLabel(title: sendTitle, kind: .primary, isLoading: isSending)
                }
                .planButton(.primary)
                .disabled(!canSend || isSending)
                .accessibilityIdentifier("planAskSend")
                .sendsOnCommandReturn(enabled: canSend, isSending: isSending, perform: send)
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.top, Spacing.s5)
            .padding(.bottom, Spacing.s6)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
        }
        .scrollDismissesKeyboard(.interactively)
        // Just tall enough for everything, Send request included; taller than
        // the screen (large text) opens fully and scrolls.
        .presentationDetentsFittingContentOnIPad(
            contentHeight > 0 ? [.height(contentHeight), .large] : [.large],
            dragIndicator: .visible
        )
        .presentationCornerRadius(26)
        // Opaque, as the boards draw the modal: the plan behind must not show through.
        .presentationBackground(Theme.Color.appSurface)
        .keepsTypedWords(isChanged || isSending)
        .onAppear(perform: prefill)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("planAskSheet")
    }

    private var hostFirst: String {
        PlanCardLines.hostName(card)
    }

    /// A business's plan that lets anyone in right away.
    private var joinsRightAway: Bool {
        PlanFooter.joinsRightAway(card)
    }

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 0) {
                Text(invited || joinsRightAway ? "Join \(hostFirst)'s plan" : "Ask \(hostFirst) to join")
                    .planFont(.h3)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text(subtitle)
                    .planFont(.small)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            Spacer()
            Button { dismiss() } label: {
                Icon(.x, size: 16, color: Theme.Color.appText)
                    .frame(width: 36, height: 36)
                    .background(Circle().fill(Theme.Color.appSurfaceSunken))
                    .pointerLift(cornerRadius: Radii.pill)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
            .closesOnEscape(enabled: !isChanged && !isSending) { dismiss() }
        }
    }

    /// "Seahawks game · Sun 1:25 PM", or the part of the day for a playdate.
    private var subtitle: String {
        let short = card.details?.game.map { "\($0.label) game" } ?? card.title
        let calendar = PlanFormat.calendar(for: card.timezone)
        guard let start = card.startsAtDate else {
            return "\(short) · \(PlanFormat.dayPartPhrase(card.dayPart, day: card.startsOnDate, calendar: calendar))"
        }
        let time = PlanFormat.rowWhen(
            state: card.state == .live ? .live : .upcoming,
            start: start,
            end: card.endsAtDate,
            calendar: calendar
        ) ?? PlanFormat.time(start, calendar: calendar)
        return "\(short) · \(time)"
    }

    // MARK: - J3: who's coming

    private var whoIsComing: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text.planOverline("Who's coming")
            PlanChoiceChips(
                options: (1...4).map { size in
                    PlanChoiceOption(
                        id: size,
                        label: size == 1 ? "Just me" : "Me + \(size - 1)",
                        isEnabled: card.isFull || size <= max(card.spotsLeft, 1)
                    )
                },
                isSelected: { $0 == partySize },
                onTap: { partySize = $0 },
                groupLabel: "Who's coming",
                identifier: "planAskParty"
            )
        }
    }

    // MARK: - J4: kids

    private var kids: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            HStack {
                VStack(alignment: .leading, spacing: 0) {
                    Text("Kids coming").planFont(.bodyStrong).foregroundStyle(Theme.Color.appText)
                    Text("With you, the whole time").planFont(.small).foregroundStyle(Theme.Color.appTextSecondary)
                }
                Spacer()
                PlanStepper(value: $kidsCount, range: 1...8, label: "Kids coming")
            }
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text.planOverline("Their ages")
                PlanChoiceChips(
                    options: PlanKidsAgeBand.allCases.map { PlanChoiceOption(id: $0, label: PlanComposerOptions.ageLabel($0)) },
                    isSelected: { ages.contains($0) },
                    onTap: { band in
                        if ages.contains(band) { ages.remove(band) } else { ages.insert(band) }
                    },
                    groupLabel: "Their ages",
                    identifier: "planAskAges"
                )
            }
            Button { staysWithKids.toggle() } label: {
                HStack(spacing: Spacing.s3) {
                    PlanCheckbox(isOn: staysWithKids)
                    Text("I'll stay with my kids the whole time")
                        .planFont(.small)
                        .foregroundStyle(Theme.Color.appTextStrong)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, Spacing.s3)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Theme.Color.appSurfaceSunken))
                .contentShape(Rectangle())
                .pointerCardHover(cornerRadius: 14)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("I'll stay with my kids the whole time")
            .accessibilityAddTraits(staysWithKids ? .isSelected : [])
            .accessibilityIdentifier("planAskStays")
        }
    }

    // MARK: - Hello

    private var hello: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text.planOverline("Say hi · optional")
            TextField("Add a short hello", text: $note, axis: .vertical)
                .accessibilityLabel("Say hi, optional")
                .planFont(.body)
                .lineLimit(3...6)
                .focused($noteFocused)
                .padding(.horizontal, 14)
                .padding(.vertical, Spacing.s3)
                .frame(minHeight: 78, alignment: .topLeading)
                .typesInFieldOnTap($noteFocused)
                .background(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).fill(Theme.Color.appSurface))
                .overlay(RoundedRectangle(cornerRadius: Radii.md, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
                .onChange(of: note) { _, new in
                    if new.count > Self.noteLimit { note = String(new.prefix(Self.noteLimit)) }
                }
                .accessibilityLabel("Say hi, optional")
                .accessibilityIdentifier("planAskNote")
            if card.kind != .playdate {
                PlanChoiceChips(
                    options: ["First time", "Bringing a snack", "Can help set up"].map { PlanChoiceOption(id: $0, label: $0) },
                    isSelected: { note.contains($0) },
                    onTap: append,
                    groupLabel: "Quick hellos"
                )
            }
        }
    }

    private func append(_ phrase: String) {
        guard !note.contains(phrase) else { return }
        note = note.isEmpty ? "\(phrase)." : "\(note.trimmingCharacters(in: .whitespaces)) \(phrase)."
    }

    private var scopeSentence: String {
        // A business's team sees less than a neighbor host (design, principle 6).
        if card.isBusiness {
            return joinsRightAway
                ? "\(hostFirst) sees your first name and how many are coming. Never your address."
                : "\(hostFirst) sees your first name, how many are coming and your note. Never your address."
        }
        // Nobody travels to an online plan: the server keeps no distance for it.
        if card.isOnline { return "\(hostFirst) sees your first name and last initial, and your verified badge. Never your address." }
        return card.kind == .playdate
            ? "\(hostFirst) sees your first name and last initial, your verified badge, about how far away you live and "
            + "your kids' ages. Never their names."
            : "\(hostFirst) sees your first name and last initial, your verified badge and about how far away you live. Never your address."
    }

    // MARK: - Sending

    private var sendTitle: String {
        if previous != nil { return "Update request" }
        if card.isFull { return "Join the waitlist" }
        if joinsRightAway, !invited { return "Join" }
        return invited ? "I'm in" : "Send request"
    }

    private var canSend: Bool {
        guard card.kind == .playdate else { return true }
        return !ages.isEmpty && staysWithKids
    }

    /// Something is typed or picked that isn't sent yet: only this sheet has it.
    private var isChanged: Bool {
        note != (previous?.note ?? "")
            || partySize != (previous?.partySize ?? 1)
            || kidsCount != (previous?.kidsCount ?? 1)
            || ages != Set(previous?.kidsAgeBands ?? [])
            || staysWithKids != (previous != nil && card.kind == .playdate)
    }

    private func prefill() {
        guard let previous else { return }
        partySize = previous.partySize
        note = previous.note ?? ""
        if let kids = previous.kidsCount { kidsCount = kids }
        ages = Set(previous.kidsAgeBands)
        if card.kind == .playdate { staysWithKids = true }
    }

    private func send() {
        guard !isSending else { return }
        isSending = true
        failed = nil
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = card.kind == .playdate
            ? AskToJoinBody(
                partySize: 1,
                note: trimmed.isEmpty ? nil : trimmed,
                kidsCount: kidsCount,
                kidsAgeBands: PlanKidsAgeBand.allCases.filter(ages.contains),
                staysWithKids: staysWithKids
            )
            : AskToJoinBody(partySize: partySize, note: trimmed.isEmpty ? nil : trimmed)
        Task {
            if let failure = await onSend(body) {
                failed = failure
                isSending = false
            } else {
                // Still sending while the sheet goes, so the request goes once.
                dismiss()
            }
        }
    }
}

/// Board P2 stepper: 48 pt, a minus and a plus around the value. With `holdStep`, holding the plus steps by
/// that many (Plans for the holidays, board 3: "Room for" up to 100 steps by 5).
struct PlanStepper: View {
    @Binding var value: Int
    let range: ClosedRange<Int>
    let label: String
    var holdStep: Int?

    /// The plus is held down: after a moment it steps by `holdStep` until let go.
    @State private var holding: Task<Void, Never>?
    @State private var heldSteps = false

    var body: some View {
        HStack(spacing: Spacing.s1) {
            stepButton(.minus, "One fewer", enabled: value > range.lowerBound) { value -= 1 }
            Text("\(value)")
                .planFont(.h4)
                .monospacedDigit()
                .foregroundStyle(Theme.Color.appText)
                .frame(minWidth: 36)
            if let holdStep {
                plusButton(holdStep: holdStep)
            } else {
                stepButton(.plus, "One more", enabled: value < range.upperBound) { value += 1 }
            }
        }
        .padding(.horizontal, Spacing.s1)
        .frame(minHeight: 48)
        .overlay(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous).stroke(Theme.Color.appBorderStrong, lineWidth: 1))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue("\(value)")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: if value < range.upperBound { value += 1 }
            case .decrement: if value > range.lowerBound { value -= 1 }
            @unknown default: break
            }
        }
        .accessibilityActions {
            if let holdStep, value < range.upperBound {
                Button("\(holdStep) more") { value = min(range.upperBound, value + holdStep) }
            }
        }
    }

    /// A tap adds one; holding adds `holdStep` at a time, to the next multiple of it (14, 15, 20, 25...).
    private func plusButton(holdStep: Int) -> some View {
        let enabled = value < range.upperBound
        return Button {
            if !heldSteps, value < range.upperBound { value += 1 }
            heldSteps = false
        } label: {
            Icon(.plus, size: 16, color: Theme.Color.appText)
                .frame(width: 40, height: 40)
                .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Theme.Color.appSurfaceSunken))
                .pointerLift(cornerRadius: 9)
        }
        .buttonStyle(PlanPressReportingStyle { pressed in
            holding?.cancel()
            guard pressed else { return }
            heldSteps = false
            holding = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(450))
                while !Task.isCancelled, value < range.upperBound {
                    heldSteps = true
                    value = min(range.upperBound, (value / holdStep + 1) * holdStep)
                    try? await Task.sleep(for: .milliseconds(280))
                }
            }
        })
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.4)
        .accessibilityLabel("One more")
    }

    private func stepButton(_ icon: PantopusIcon, _ label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Icon(icon, size: 16, color: Theme.Color.appText)
                .frame(width: 40, height: 40)
                .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Theme.Color.appSurfaceSunken))
                .pointerLift(cornerRadius: 9)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.4)
        .accessibilityLabel(label)
    }
}

/// A plain button that says when it is pressed and let go (the stepper's hold).
private struct PlanPressReportingStyle: ButtonStyle {
    let onPress: (Bool) -> Void

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .onChange(of: configuration.isPressed) { _, pressed in onPress(pressed) }
    }
}

/// Board P2 checkbox: 24 pt, sky when on.
struct PlanCheckbox: View {
    let isOn: Bool

    var body: some View {
        RoundedRectangle(cornerRadius: 7, style: .continuous)
            .fill(isOn ? Theme.Color.primary600 : Color.clear)
            .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).stroke(
                isOn ? Theme.Color.primary600 : Theme.Color.appTextSecondary,
                lineWidth: 2
            ))
            .overlay {
                if isOn { Icon(.check, size: 14, strokeWidth: 3, color: Theme.Color.appTextInverse) }
            }
            .frame(width: 24, height: 24)
            .accessibilityHidden(true)
    }
}
