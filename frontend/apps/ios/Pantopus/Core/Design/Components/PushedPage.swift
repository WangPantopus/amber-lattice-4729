//
//  PushedPage.swift
//  Pantopus
//
//  A page a stack pushes, known by what it is about. SwiftUI can't tell a page that holds closures from the same page made
//  again until it has worked out how to compare the two, on a thread of the lowest priority. Until then it compares their
//  bytes, and a closure made again has other bytes. On a busy phone that thread waits: a page that opens pages of its own
//  tells its stack so, the stack makes the page again, the page tells it again, and the app stood still for up to 100
//  seconds on a loaded Mac (2026-12-25). `equatable()` waits for the same thread. So the page is kept in a box, and what is
//  handed on is the box and a number: the same bytes for as long as the key is the same.
//

import SwiftUI

extension View {
    /// Last on what a `navigationDestination` makes, and on a page that has a `navigationDestination(item:)` of its own.
    /// `key` is everything the page is made from: with the same key it is not made again, so its closures may only set state
    /// or go back.
    func pushedPage(_ key: some Hashable & Sendable) -> some View {
        PushedPage(key: key, page: self)
    }
}

extension Bool {
    /// A page a flag opens, for `navigationDestination(item: $flag.asPage)`. Never `navigationDestination(isPresented:)`: that
    /// one compares the page itself at every pass, and opened soon after the app started it made the page under it anew for
    /// up to eight seconds, while the phone stood still (2026-12-26).
    var asPage: OpenedPage? {
        get { self ? OpenedPage() : nil }
        set { self = newValue != nil }
    }
}

/// The one page there is to open: always equal to itself.
struct OpenedPage: Hashable {}

private struct PushedPage<Key: Hashable & Sendable, Page: View>: View {
    let key: Key
    let page: Page
    @State private var kept: KeptPage<Key, Page>

    init(key: Key, page: Page) {
        self.key = key
        self.page = page
        _kept = State(initialValue: KeptPage(key: key, page: page))
    }

    var body: some View {
        KeptPageView(kept: kept, number: kept.number(for: key, page: page))
    }
}

/// The page as it was first made for its key. Not observed: `number` is what tells the view that there is another one.
@MainActor
private final class KeptPage<Key: Hashable & Sendable, Page: View> {
    private(set) var page: Page
    private var key: Key
    private var number = 0

    init(key: Key, page: Page) {
        self.key = key
        self.page = page
    }

    func number(for key: Key, page: Page) -> Int {
        if key != self.key {
            self.key = key
            self.page = page
            number += 1
        }
        return number
    }
}

private struct KeptPageView<Key: Hashable & Sendable, Page: View>: View {
    let kept: KeptPage<Key, Page>
    let number: Int

    var body: some View {
        kept.page
    }
}
