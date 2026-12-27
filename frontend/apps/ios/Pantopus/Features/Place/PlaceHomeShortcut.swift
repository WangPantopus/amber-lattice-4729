//
//  PlaceHomeShortcut.swift
//  Pantopus
//
//  The household shortcuts of Home tools on Your Place's home card: those the
//  person's access at this Home allows.
//

/// A household shortcut under Home tools. Each shows only when the person's
/// access at the Home carries the permission Home tools gates it on.
enum PlaceHomeShortcut: String, CaseIterable, Hashable {
    case tasks, members, documents, emergency

    var title: String {
        switch self {
        case .tasks: "Tasks"
        case .members: "Members"
        case .documents: "Documents"
        case .emergency: "Emergency"
        }
    }

    var icon: PantopusIcon {
        switch self {
        case .tasks: .listChecks
        case .members: .users
        case .documents: .fileText
        case .emergency: .siren
        }
    }

    var permission: String {
        switch self {
        case .tasks: "tasks.view"
        case .members: "members.view"
        case .documents: "docs.view"
        case .emergency: "emergency.view"
        }
    }

    /// The shortcuts `access` allows, in this order; none without access.
    static func allowed(by access: HomeAccessDTO?) -> [PlaceHomeShortcut] {
        guard let access else { return [] }
        return allCases.filter { access.can($0.permission) }
    }
}
