//
//  PushedPage.swift
//  Pantopus
//
//  A page a stack pushes, known by what it is about. SwiftUI can't tell a page that holds closures from the same page made
//  again until it has worked out how to compare the two, on a thread of the lowest priority. On a busy phone that thread
//  waits, every pass of the stack counts the page as new, and the app lays itself out again and again: the deal agent's
//  pages stood still for more than a minute on a loaded Mac (2026-12-25). Compared by its key, a page is the same at once.
//

import SwiftUI

extension View {
    /// Last on what a `navigationDestination` makes. `key` is everything the page is made from: with the same key it is not
    /// made again, so its closures may only set state or go back.
    func pushedPage(_ key: some Hashable & Sendable) -> some View {
        PushedPage(key: key, page: self).equatable()
    }
}

private struct PushedPage<Key: Hashable & Sendable, Page: View>: View, Equatable {
    let key: Key
    let page: Page

    nonisolated static func == (one: Self, other: Self) -> Bool {
        one.key == other.key
    }

    var body: some View {
        page
    }
}
