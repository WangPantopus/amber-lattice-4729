//
//  TakenCareResume.swift
//  Pantopus
//
//  Something was turned on while everything is paused: a card in Ask Pantopus, or a plan set to repeat. It is saved, and
//  starts once the person resumes, so this asks at once
//  (`docs/product/autopilot-v2/10-first-part-contract.md`, section 5). It opens over whatever is on the screen, a sheet
//  included, since the thing was turned on there.
//

import UIKit

@MainActor
enum TakenCareResume {
    /// An answer's `"paused": true`, which the server adds only while everything is paused.
    static func askIfPaused(_ reply: Any?) {
        guard TakenCareOfFlags.shared.isOn, (reply as? [String: Any])?["paused"] as? Bool == true else { return }
        ask()
    }

    /// A plan set to repeat was posted: its answer says nothing, so the last one from "Taken care of" decides. Once the
    /// composer has made way for the posted plan.
    static func askAfterRepeating() {
        guard TakenCareOfCount.shared.isPaused else { return }
        Task {
            try? await Task.sleep(for: .milliseconds(700))
            ask()
        }
    }

    static func ask() {
        guard TakenCareOfFlags.shared.isOn, let host = AppWindow.topViewController else { return }
        let alert = UIAlertController(
            title: TakenCareSentences.pausedTitle,
            message: TakenCareSentences.pausedBody,
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: TakenCareSentences.resumeAll, style: .default) { _ in
            Task { @MainActor in await resume() }
        })
        alert.addAction(UIAlertAction(title: TakenCareSentences.notNow, style: .cancel))
        host.present(alert, animated: true)
    }

    private static func resume() async {
        if let answer: AITakenCareOfResponse = try? await APIClient.shared.request(AIEndpoints.takenCareOf(paused: false)) {
            took(answer)
        } else {
            await look()
        }
    }

    /// No answer: what the page says now decides.
    private static func look() async {
        guard let now: AITakenCareOfResponse = try? await APIClient.shared.request(AIEndpoints.takenCareOf()) else {
            return say(TakenCareSentences.unsure, again: true)
        }
        if now.paused == nil { took(now) } else { say(TakenCareSentences.notSaved) }
    }

    private static func took(_ answer: AITakenCareOfResponse) {
        TakenCareOfCount.shared.keep(answer.count, isPaused: answer.paused != nil)
        TakenCareOfViewModel.forgetKept(.shared)
        say(TakenCareSentences.resumed)
    }

    private static func say(_ words: String, again: Bool = false) {
        guard let host = AppWindow.topViewController else { return }
        let alert = UIAlertController(title: nil, message: words, preferredStyle: .alert)
        if again {
            alert.addAction(UIAlertAction(title: TakenCareSentences.checkAgain, style: .default) { _ in
                Task { @MainActor in await look() }
            })
        }
        alert.addAction(UIAlertAction(title: "OK", style: again ? .cancel : .default))
        host.present(alert, animated: true)
    }
}
