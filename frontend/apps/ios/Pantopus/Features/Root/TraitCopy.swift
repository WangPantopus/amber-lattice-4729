//
//  TraitCopy.swift
//  Pantopus
//
//  Copies a trait that UIKit only hands over in a list
//  (`UITraitCollection.systemTraitsAffecting…`), some of them its own, from
//  one trait collection to another. UIKit keeps a trait's value as a number
//  or as an object and stops the app when it is read as the other. Swift
//  settles which by the value's type where the trait is written out in the
//  code; a plain generic `traits[trait] = now[trait]` always asks for an
//  object, and crashed on the iPhone Duo's (iOS 27.1). So the kind is looked
//  up here, and a trait of a kind that isn't here is left alone.
//

import UIKit

/// Sets `trait` in `traits` to what it is in `now`.
func copyTrait(_ trait: UITrait, from now: UITraitCollection, to traits: inout any UIMutableTraits) {
    copier(of: trait)?.copy(from: now, to: &traits)
}

private protocol CopiesTrait {
    static func copy(from now: UITraitCollection, to traits: inout any UIMutableTraits)
}

private enum NumberTrait<Trait: UITraitDefinition> {}
private enum YesNoTrait<Trait: UITraitDefinition> {}
private enum ChoiceTrait<Trait: UITraitDefinition> {}

extension NumberTrait: CopiesTrait where Trait.Value == Int {
    static func copy(from now: UITraitCollection, to traits: inout any UIMutableTraits) {
        traits[Trait.self] = now[Trait.self]
    }
}

extension YesNoTrait: CopiesTrait where Trait.Value == Bool {
    static func copy(from now: UITraitCollection, to traits: inout any UIMutableTraits) {
        traits[Trait.self] = now[Trait.self]
    }
}

extension ChoiceTrait: CopiesTrait where Trait.Value: RawRepresentable, Trait.Value.RawValue == Int {
    static func copy(from now: UITraitCollection, to traits: inout any UIMutableTraits) {
        traits[Trait.self] = now[Trait.self]
    }
}

private func copier<Trait: UITraitDefinition>(of _: Trait.Type) -> (any CopiesTrait.Type)? {
    (NumberTrait<Trait>.self as? any CopiesTrait.Type)
        ?? (YesNoTrait<Trait>.self as? any CopiesTrait.Type)
        ?? (ChoiceTrait<Trait>.self as? any CopiesTrait.Type)
}
