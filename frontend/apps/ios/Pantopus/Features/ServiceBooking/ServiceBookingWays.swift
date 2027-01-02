//
//  ServiceBookingWays.swift
//  Pantopus
//
//  The part of "Online booking" that says what else customers can do with a service: a switch for each way, why one
//  isn't shown and where that is mended, and what customers see now. The choices wait for Save with the rest.
//

import SwiftUI

/// The ways as the sheet opened with them, and what was switched here since.
struct ServiceWaysDraft: Equatable {
    let saved: ServiceWaysSheetDTO
    private(set) var wanted: Set<String>

    /// `kept`: a draft whose switches stay, over what the server says now.
    init(_ saved: ServiceWaysSheetDTO, keeping kept: ServiceWaysDraft? = nil) {
        self.saved = saved
        wanted = kept.flatMap { $0.isNew ? $0.wanted : nil } ?? Set(saved.chosen ?? [])
    }

    /// Something differs from what is saved. Never for someone who may only look.
    var isNew: Bool {
        guard let chosen = saved.chosen else { return false }
        return wanted != Set(chosen)
    }

    /// In the sheet's order.
    var request: ServiceWaysRequest {
        ServiceWaysRequest(ways: (saved.choices ?? []).map(\.key).filter(wanted.contains), seen: saved.chosen ?? [])
    }

    mutating func set(_ key: String, _ isOn: Bool) {
        if isOn { wanted.insert(key) } else { wanted.remove(key) }
    }
}

extension ServiceBookingModel {
    /// True when it is saved (the sheet closes). The ways are saved apart, after the rest: pressed again after one of the
    /// two failed, only that one is sent.
    func save() async -> Bool {
        if ways?.isNew != true || !bookingIsUntouched {
            guard await saveBooking() else { return false }
            (heldNote, note) = (note, nil)
        }
        if ways?.isNew == true {
            // Refused, the sheet stays open and says why.
            guard await saveWays() else { return false }
        }
        (note, heldNote) = (heldNote, nil)
        return true
    }

    private func saveWays() async -> Bool {
        guard !isSaving, canChange, let request = ways?.request else { return false }
        error = nil
        visits = []
        isSaving = true
        defer { isSaving = false }
        do {
            let answer: ServiceBookingResponse = try await api.request(
                ServiceBookingEndpoints.setWays(businessId: businessId, itemId: itemId, body: request)
            )
            saved = answer.booking
            ways = answer.booking.ways.map { ServiceWaysDraft($0) }
            return true
        } catch {
            self.error = MoneyErrorBody.message(for: error, fallback: "Couldn't save this. Try again.")
            await readWaysAgain(after: MoneyErrorBody.from(error)?.code)
            return false
        }
    }

    /// Somebody else changed them meanwhile: theirs show. One now lacks what it needs: it says so, and the switches stay.
    private func readWaysAgain(after code: String?) async {
        guard code == "WAYS_CHANGED" || code == "WAY_UNAVAILABLE", let answer: ServiceBookingResponse = try? await api.request(
            ServiceBookingEndpoints.booking(businessId: businessId, itemId: itemId)
        ) else { return }
        ways = answer.booking.ways.map { ServiceWaysDraft($0, keeping: code == "WAYS_CHANGED" ? nil : ways) }
    }
}

/// Where what a way lacks is mended; a place the sheet can't lead to from here has no button.
struct ServiceWayFixes {
    /// The address and opening hours.
    var places: (@MainActor () -> Void)?
    /// The page's phone and website.
    var page: (@MainActor () -> Void)?

    init() {}

    /// `closing` comes first: what opens would be under it.
    init(places: (@MainActor () -> Void)?, page: (@MainActor () -> Void)?, closing: @escaping @MainActor () -> Void) {
        func after(_ open: (@MainActor () -> Void)?) -> (@MainActor () -> Void)? {
            guard let open else { return nil }
            return {
                closing()
                open()
            }
        }
        self.places = after(places)
        self.page = after(page)
    }

    func button(for fix: String?) -> (title: String, open: @MainActor () -> Void)? {
        switch fix {
        case "hours": places.map { ("Add your hours", $0) }
        case "location": places.map { ("Add your address", $0) }
        case "phone": page.map { ("Add your phone", $0) }
        case "website": page.map { ("Add your website", $0) }
        default: nil
        }
    }
}

struct ServiceWaysPanels: View {
    @Binding var draft: ServiceWaysDraft
    let isSaving: Bool
    /// Other changes here, or to the service under the sheet, aren't saved.
    let hasUnsaved: Bool
    let fixes: ServiceWayFixes

    /// Asked before unsaved changes are left for the page that mends something.
    @State private var leaving: Leaving?

    private struct Leaving {
        let open: @MainActor () -> Void
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s4) {
            if let choices = draft.saved.choices, draft.saved.chosen != nil, !choices.isEmpty {
                switches(choices)
            }
            if !draft.saved.signedOut.isEmpty { preview }
        }
        .alert(
            "Leave without saving?",
            isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }),
            presenting: leaving,
            actions: { leaving in
                Button("Leave", role: .destructive) { leaving.open() }
                Button("Stay", role: .cancel) {}
            },
            message: { _ in Text("What you changed here isn’t saved yet.") }
        )
    }

    private func switches(_ choices: [ServiceWaysSheetDTO.Choice]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            VStack(alignment: .leading, spacing: 2) {
                Text("What else customers can do")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .accessibilityAddTraits(.isHeader)
                Text("With or without online booking. What you switch on takes the place of “Ask for a quote” on this service.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(choices) { choice in
                row(choice)
            }
        }
        .quotePanel()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("serviceBookingSheet.ways")
    }

    private func row(_ choice: ServiceWaysSheetDTO.Choice) -> some View {
        let isOn = draft.wanted.contains(choice.key)
        // One that lacks what it needs can't be switched on; one that is on can always be switched off, and back again.
        let isLocked = choice.whyNot != nil && !choice.isOn && !isOn
        return VStack(alignment: .leading, spacing: Spacing.s1) {
            Toggle(isOn: Binding(get: { isOn }, set: { draft.set(choice.key, $0) })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(choice.label)
                        .scaledFont(15)
                        .foregroundStyle(isLocked ? Theme.Color.appTextMuted : Theme.Color.appText)
                    if let detail = choice.detail {
                        Text(detail)
                            .scaledFont(13)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
            }
            .tint(Theme.Color.business)
            .disabled(isLocked || isSaving)
            .accessibilityIdentifier("serviceBookingSheet.ways.\(choice.key)")
            if let why = choice.whyNot {
                Text(choice.isOn ? "Customers don’t see it now. \(why)" : why)
                    .scaledFont(13)
                    .foregroundStyle(choice.isOn ? Theme.Color.warning : Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                if let button = fixes.button(for: choice.fix) {
                    Button {
                        if hasUnsaved { leaving = Leaving(open: button.open) } else { button.open() }
                    } label: {
                        Text(button.title)
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.business)
                            .pointerHighlight(outset: Spacing.s1)
                            .hitArea(horizontal: 4, vertical: 12)
                    }
                    .buttonStyle(.plain)
                    .disabled(isSaving)
                    .accessibilityIdentifier("serviceBookingSheet.ways.\(choice.key).fix")
                }
            }
        }
        .frame(minHeight: 44)
    }

    /// The same words as on the page, as it is saved now.
    private var preview: some View {
        let askedFirst = Set(draft.saved.signedOut.filter(\.needsSignIn).map(\.key))
            .subtracting(draft.saved.signedIn.filter(\.needsSignIn).map(\.key))
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("What customers see")
                .scaledFont(14, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            if draft.isNew {
                Text("As it is saved now. Save to see your changes.")
                    .scaledFont(13)
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
            ForEach(draft.saved.signedOut) { way in
                VStack(alignment: .leading, spacing: 0) {
                    ServiceWayLine(
                        label: way.label,
                        detail: way.detail,
                        isBooking: ["book", "request_time"].contains(way.key),
                        leavesPantopus: way.key == "provider_page"
                    )
                    if askedFirst.contains(way.key) {
                        Text("Someone who isn’t signed in is asked to sign in first.")
                            .scaledFont(12)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
        .quotePanel()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("serviceBookingSheet.ways.preview")
    }
}
