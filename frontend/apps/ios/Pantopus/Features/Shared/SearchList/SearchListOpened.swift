//
//  SearchListOpened.swift
//  Pantopus
//
//  What `SearchListShell` keeps of the result open beside its results on a big
//  screen (`opensBeside`).
//

import Foundation

/// The result open beside the results, the same one while its id is.
struct SearchListOpened<Result: Hashable>: Hashable {
    let result: Result
    let id: AnyHashable

    static func == (lhs: SearchListOpened, rhs: SearchListOpened) -> Bool {
        lhs.id == rhs.id
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(id)
    }
}

/// The open result changed from its own screen. A later change, of the same result too, is another one.
struct SearchListOpenedChange: Equatable {
    let id: AnyHashable
    private let token = UUID()
}

/// The results as the screen has them now, with the change they were read again for: seen together, so a change is never
/// judged by the results from before it.
struct SearchListReadResults: Equatable {
    let ids: [AnyHashable]?
    let change: SearchListOpenedChange?
}
