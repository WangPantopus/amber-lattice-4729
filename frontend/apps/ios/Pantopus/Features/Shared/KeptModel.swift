//
//  KeptModel.swift
//  Pantopus
//
//  A screen's model, made when the screen first draws and kept for as long as
//  it is on the stack. A tab's root makes its screens again on every pass of
//  its body; it hands over how to make a model, so no pass builds another that
//  reads the kept copies only to be thrown away.
//

import Foundation

@MainActor
final class KeptModel<Model: AnyObject> {
    private let make: @MainActor () -> Model
    private(set) lazy var model: Model = make()

    init(_ make: @escaping @MainActor () -> Model) {
        self.make = make
    }
}
