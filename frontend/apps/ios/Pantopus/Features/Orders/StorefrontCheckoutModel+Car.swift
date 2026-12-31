//
//  StorefrontCheckoutModel+Car.swift
//  Pantopus
//
//  "Bring it to my car", where the shop does that: chosen in the bag and kept with it. A shop that stopped it
//  since the page was read says so, and only a tap makes it an order to pick up inside.
//

import Foundation

extension StorefrontCheckoutModel {
    /// Where to park at the location it is picked up at, while it can be chosen.
    var carParkAt: String? {
        carOff ? nil : pickupPlace?.words.map(\.parkAt) ?? parkAt
    }

    var goesToCar: Bool {
        bag?.toCar == true && carParkAt != nil && !isBringing
    }

    /// They chose it, and the shop doesn't do it any more: that is said, and waits for their yes to come inside.
    var carGone: Bool {
        bag?.toCar == true && carParkAt == nil && !isBringing
    }

    func setToCar(_ on: Bool) {
        bags.setToCar(on, businessId: businessId)
        changed(after: .zero)
    }

    /// The shop stopped it, whatever else is wrong with the bag: said where it was chosen, and what is left is said as ever.
    func warningsBesideCar(_ answer: StorefrontPreviewDTO) -> [StorefrontPreviewDTO.Warning] {
        let others = answer.warnings.filter { $0.code != StorefrontRefusalCode.carSideOff.rawValue }
        if others.count < answer.warnings.count { carOff = true }
        return others
    }

    /// The server's word on it, said where it was chosen and not among the other refusals.
    func takeCar() {
        guard problem?.code == .carSideOff else { return }
        carOff = true
        problem = nil
    }
}
