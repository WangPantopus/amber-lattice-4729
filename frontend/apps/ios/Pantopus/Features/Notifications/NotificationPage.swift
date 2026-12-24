//
//  NotificationPage.swift
//  Pantopus
//
//  The page a notification leads to, for the ones a big screen opens beside the
//  list: a single post, task, listing, train, Home or person. Anything else (a
//  chat, a plan, a form, another list) opens where a phone opens it.
//

import Foundation

enum NotificationPage: Equatable {
    case post(String)
    case task(String)
    case listing(String)
    case supportTrain(String)
    case home(String)
    case householdTask(homeId: String, taskId: String)
    case person(String)

    /// Nil for a link to anything else, or into a feature that isn't out yet.
    @MainActor
    init?(path: String) {
        let router = DeepLinkRouter.shared
        guard !path.isEmpty, router.canResolve(path: path),
              let url = URL(string: DeepLinkRouter.normalizeIncoming(path)) else { return nil }
        switch router.resolve(url: url) {
        case let .post(id): self = .post(id)
        case let .gig(id) where id != "new": self = .task(id)
        case let .listing(id): self = .listing(id)
        case let .supportTrain(id): self = .supportTrain(id)
        case let .homeDetail(id), let .homeDashboard(id): self = .home(id)
        case let .homeTask(homeId, taskId, false): self = .householdTask(homeId: homeId, taskId: taskId)
        case let .user(id, nil): self = .person(id)
        default: return nil
        }
    }

    var hubRoute: HubRoute {
        switch self {
        case let .post(id): .pulsePost(postId: id)
        case let .task(id): .gigDetail(gigId: id)
        case let .listing(id): .listingDetail(listingId: id)
        case let .supportTrain(id): .supportTrainDetail(supportTrainId: id)
        case let .home(id): .homeDashboard(homeId: id)
        case let .householdTask(homeId, taskId): .householdTaskDetail(homeId: homeId, taskId: taskId)
        case let .person(id): .publicProfile(userId: id)
        }
    }

    var youRoute: YouRoute {
        switch self {
        case let .post(id): .pulsePost(postId: id)
        case let .task(id): .gigDetail(gigId: id)
        case let .listing(id): .listingDetail(listingId: id)
        case let .supportTrain(id): .supportTrainDetail(supportTrainId: id)
        case let .home(id): .homeDashboard(homeId: id)
        case let .householdTask(homeId, taskId): .householdTaskDetail(homeId: homeId, taskId: taskId)
        case let .person(id): .publicProfile(userId: id)
        }
    }
}
