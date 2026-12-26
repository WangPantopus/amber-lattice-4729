//
//  SettingsPantopusAI.swift
//  Pantopus
//
//  "Pulse, reinvented" phase 2 (CONTRACT 7d; PHASE-2 section 3): the person's own Pantopus AI switch, one row in
//  Settings' Privacy group, drawn only while `pulse_reinvented` is on for them (otherwise nothing is read and Settings is
//  today's). Off: no new field cards for them, and none of their photos go to the model; the safety checks stay on.
//

import Foundation

extension SettingsIndexViewModel {
    static let pantopusAIRow = "pantopusAI"

    var pantopusAIRows: [GroupedListRow] {
        guard PulseReinventedFlags.shared.isOn else { return [] }
        // The Pantopus AI choice couldn't be read (offline, a failed read): its own row waits, but the rows after it
        // don't (I-M14). The evening reminder is kept on this phone and needs no read at all; it was hidden with it.
        guard let on = pantopusAI else { return strandsChoiceRows }
        return [
            GroupedListRow(
                id: Self.pantopusAIRow,
                label: "Pantopus AI",
                subtext: "Answers, drafts and names things in photos. Runs on Claude, made by Anthropic. Safety checks stay on.",
                control: .toggle(isOn: on),
                accessibilityIdentifier: "settings.pantopusAI"
            )
        ] + strandsChoiceRows // 8c: "Tell people when their post led me somewhere" (ReinventedStrandsMine.swift)
    }

    /// The choice, read only while the switch is on (nil otherwise, or when it can't be read: no row). On only once the
    /// person agreed to the notice before the first use too (`AINotice`).
    static func readPantopusAI() async -> Bool? {
        guard PulseReinventedFlags.shared.isOn else { return nil }
        async let strands = ReinventedStrandsChoice.shared.read() // 8c: the strands row's choice, read beside it
        async let agreed = AINotice.shared.isAgreed()
        guard let on = await (MomentsStudioAI.shared.read(force: true), strands).0 else { return nil }
        return await agreed && on
    }

    /// The row's switch flipped: saved, or put back when the server says no. True when the rows should be drawn again.
    func togglePantopusAI(_ rowId: String, isOn: Bool) async -> Bool {
        if await toggleStrandsChoice(rowId, isOn: isOn) { return true } // 8c: the strands row
        guard rowId == Self.pantopusAIRow else { return false }
        // On asks first, where nobody has agreed yet ("Not now" leaves it off); off takes the answer back.
        if isOn, await !AINotice.shared.allows() { return true }
        guard let saved = await MomentsStudioAI.shared.set(isOn) else { return true }
        if !saved { await AINotice.shared.takeBack() }
        pantopusAI = saved
        return true
    }
}
