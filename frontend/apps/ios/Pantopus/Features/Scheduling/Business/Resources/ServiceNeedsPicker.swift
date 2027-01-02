//
//  ServiceNeedsPicker.swift
//  Pantopus
//
//  What a service needs of the business's rooms and equipment: the choice
//  itself, in the service's editor and in its online booking. What there is, how
//  many, and every refusal are the server's; customers never see any of it.
//

import SwiftUI

/// What the person chose for a service, over what is saved.
struct NeedsChoice: Equatable {
    var needs: ServiceNeedsDTO
    /// Nil while nothing was touched.
    var changed: [ServiceNeedDTO]?
    /// Several people share one start: its words say "class".
    var isClass = false

    /// What is chosen now; a thing that left the list meanwhile isn't.
    var value: [ServiceNeedDTO] {
        (changed ?? needs.needs).filter { thing($0.id) != nil }
    }

    /// The person chose something else. Of a service that moved, any choice is one, "nothing" too, and only theirs.
    var isNew: Bool {
        guard needs.available, changed != nil else { return false }
        return needs.moved ? isNothing || !value.isEmpty : Set(value) != Set(needs.needs)
    }

    /// Of a service that moved: the person said that it needs nothing at its new place.
    var isNothing: Bool {
        needs.moved && changed?.isEmpty == true
    }

    private var place: String? {
        value.first.flatMap { thing($0.id) }?.locationId
    }

    private func thing(_ id: String) -> BusinessResourceDTO? {
        needs.resources.first { $0.id == id }
    }

    func count(of thing: BusinessResourceDTO) -> Int? {
        value.first { $0.id == thing.id }?.count
    }

    /// Once one is chosen, a thing of another place can't be.
    func isElsewhere(_ thing: BusinessResourceDTO) -> Bool {
        place != nil && place != thing.locationId
    }

    /// Nil takes it out of the choice.
    mutating func set(_ count: Int?, of thing: BusinessResourceDTO) {
        var next = value
        let at = next.firstIndex { $0.id == thing.id }
        switch (count, at) {
        case let (count?, at?): next[at].count = min(max(1, count), thing.count)
        case let (count?, nil): next.append(ServiceNeedDTO(id: thing.id, count: count))
        case let (nil, at?): next.remove(at: at)
        case (nil, nil): return
        }
        // Of one that moved, the last one taken out again is no choice: "nothing" is a row of its own.
        changed = needs.moved && next.isEmpty ? nil : next
    }

    /// How many visits, or classes, fit at once, when what there is limits them.
    var atOnce: String? {
        let most = value.compactMap { need in thing(need.id).map { $0.count / max(1, need.count) } }.min()
        guard let most, most >= 1 else { return nil }
        return most == 1
            ? "One \(isClass ? "class" : "visit") at a time, even when more people are free."
            : "Up to \(most) \(isClass ? "classes" : "visits") at the same time, even when more people are free."
    }
}

extension ServiceNeedsDTO {
    /// "Room 1, 2 × Chair", or what to show for nothing.
    var summary: String {
        if moved { return "Choose again: it’s done at another place now" }
        let names = needs.compactMap { need in
            resources.first { $0.id == need.id }.map { need.count > 1 ? "\(need.count) × \($0.name)" : $0.name }
        }
        return names.isEmpty ? "Nothing" : names.joined(separator: ", ")
    }
}

struct ServiceNeedsPicker: View {
    @Binding var choice: NeedsChoice
    let isEnabled: Bool
    let onOpenResources: @MainActor () -> Void

    private var needs: ServiceNeedsDTO {
        choice.needs
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if needs.available {
                if needs.moved {
                    words(
                        """
                        This service is done at another place now. Choose what it needs there, or “Nothing at this place”, \
                        and save. Until then customers see no times.
                        """,
                        color: Theme.Color.warning
                    )
                }
                ForEach(needs.resources) { row($0) }
                if needs.moved { nothingRow }
                words(note)
                Button { onOpenResources() } label: {
                    Text(needs.resources.isEmpty ? "Add a room or equipment" : "Rooms & equipment")
                        .scaledFont(14, weight: .semibold)
                        .foregroundStyle(Theme.Color.business)
                        .pointerHighlight(outset: Spacing.s1)
                        .hitArea(horizontal: 4, vertical: 12)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("serviceNeeds.resources")
            } else if let whyNot = needs.whyNot {
                words(whyNot)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("serviceNeeds")
    }

    private var note: String {
        guard !needs.resources.isEmpty else {
            return "If this service needs a room, a chair or a tool you have only so many of, people see only the times it is free."
        }
        return [choice.atOnce, "People see a time only when everything chosen is free. They never see why it isn’t."]
            .compactMap { $0 }
            .joined(separator: " ")
    }

    @ViewBuilder
    private func row(_ thing: BusinessResourceDTO) -> some View {
        let count = choice.count(of: thing)
        let canChoose = isEnabled && (count != nil || !choice.isElsewhere(thing))
        checkRow(thing.name, about: about(thing), isOn: count != nil, canChoose: canChoose) {
            choice.set(count == nil ? 1 : nil, of: thing)
        }
        .accessibilityIdentifier("serviceNeeds.\(thing.id)")
        if let count, thing.count > 1 {
            LabeledStepper(
                title: "How many each \(choice.isClass ? "class" : "visit") needs",
                value: Binding(get: { count }, set: { choice.set($0, of: thing) }),
                range: 1...thing.count
            ) { "\($0)" }
                .disabled(!isEnabled)
                .padding(.leading, Spacing.s8)
                .accessibilityIdentifier("serviceNeeds.count.\(thing.id)")
        }
    }

    private var nothingRow: some View {
        checkRow("Nothing at this place", about: nil, isOn: choice.isNothing, canChoose: isEnabled) {
            choice.changed = choice.isNothing ? nil : []
        }
        .accessibilityIdentifier("serviceNeeds.nothing")
    }

    private func checkRow(
        _ name: String,
        about: String?,
        isOn: Bool,
        canChoose: Bool,
        onTap: @escaping @MainActor () -> Void
    ) -> some View {
        Button { onTap() } label: {
            HStack(spacing: Spacing.s3) {
                BizCheckbox(on: isOn)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name)
                        .scaledFont(15)
                        .foregroundStyle(Theme.Color.appText)
                    if let about { words(about) }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: Spacing.s0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .pointerRowHover(outset: Spacing.s2)
        }
        .buttonStyle(.plain)
        .disabled(!canChoose)
        .opacity(canChoose || isOn ? 1 : 0.5)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }

    private func about(_ thing: BusinessResourceDTO) -> String? {
        let parts = [thing.place, thing.count > 1 ? "You have \(thing.count)" : nil].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private func words(_ text: String, color: Color = Theme.Color.appTextSecondary) -> some View {
        Text(text)
            .scaledFont(13)
            .foregroundStyle(color)
            .fixedSize(horizontal: false, vertical: true)
    }
}
