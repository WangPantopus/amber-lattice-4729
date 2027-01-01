//
//  TakenCareOfCount.swift
//  Pantopus
//
//  How many things Pantopus is taking care of for the person: the number beside "Taken care of" in the side menu, none
//  while everything is paused. Today and the page itself say it each time they read; the menu reads nothing for it.
//

import Observation

@Observable
@MainActor
final class TakenCareOfCount {
    static let shared = TakenCareOfCount()

    private(set) var number = 0
    /// Everything was paused in the last answer.
    @ObservationIgnored private(set) var isPaused = false

    func keep(_ number: Int, isPaused: Bool) {
        self.isPaused = isPaused
        let shown = isPaused ? 0 : max(0, number)
        if self.number != shown { self.number = shown }
    }

    /// Sign-out: the next account starts from nothing.
    func reset() {
        number = 0
        isPaused = false
    }
}
