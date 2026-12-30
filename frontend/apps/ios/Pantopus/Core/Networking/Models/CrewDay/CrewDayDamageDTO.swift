//
//  CrewDayDamageDTO.swift
//  Pantopus
//
//  Damage a crew noted before it touched anything (`existing_damage` on a home and on a visit).
//

import Foundation

/// Damage that was there before the crew touched anything. Both sides read it.
struct CrewDayDamageDTO: Decodable, Hashable {
    @Kept var note: String
    @KeptList var photos: [CrewDayPhotoDTO]
}
