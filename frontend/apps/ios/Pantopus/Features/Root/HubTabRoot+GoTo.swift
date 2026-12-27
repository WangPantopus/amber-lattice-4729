//
//  HubTabRoot+GoTo.swift
//  Pantopus
//
//  Where a screen named by a search opens ("my receipts", "garbage day"): over the search, so Back is its results. What is
//  a tab of its own, Business Mode, or one of +'s composers opens as its own button opens it.
//

import SwiftUI

extension HubTabRoot {
    /// Whether this build has a way to the place: one it doesn't know, or a feature it was built without, never shows.
    static func opens(_ place: GoToPlace) -> Bool {
        switch place.key {
        case "messages", "new_message", "new_group", "profile", "invite_people", "share_profile": true
        case "new_post", "new_moment", "new_plan": true
        case "saved", "saved_posts": true
        default: route(forGoTo: place) != nil || link(forGoTo: place).map(DeepLinkRouter.shared.canResolve(path:)) == true
        }
    }

    /// Its screen on this stack; nil for what opens elsewhere, or for a feature this build has off.
    static func route(forGoTo place: GoToPlace) -> HubRoute? {
        guard isInThisBuild(place.key) else { return nil }
        if let homeId = place.homeId { return homeRoutes[place.key]?(homeId) }
        return routes[place.key]
    }

    /// The features a build can be without (`LaunchFeatures`).
    private static func isInThisBuild(_ key: String) -> Bool {
        switch key {
        case "bookings", "booking_page", "session_packages": LaunchFeatures.publicScheduling
        case "sell", "my_listings", "marketplace": LaunchFeatures.marketplace
        case "post_task", "my_tasks", "tasks": LaunchFeatures.openGigs
        case "mail_search", "hold_mail", "stamps", "stamp_book", "mail_tasks", "mail_records": LaunchFeatures.mailbox
        case "write_letter", "mail_community": LaunchFeatures.mailbox && LaunchFeatures.mailExtras
        case "home_calendar", "home_bills", "home_packages", "home_pets", "home_polls": LaunchFeatures.householdExtras
        default: true
        }
    }

    private static let routes: [String: HubRoute] = [
        // Money, and what they have with businesses.
        "pay": .walletAt(.pay),
        "request_money": .walletAt(.request),
        "scan_qr": .walletAt(.scan),
        "wallet": .wallet,
        "payment_methods": .paymentsSettings,
        "bills_to_pay": .activityHub(segment: .active),
        "receipts": .activityHub(segment: .receipts),
        "orders": .activityHub(segment: .orders),
        "bookings": .activityHub(segment: .bookings),
        "session_packages": .scheduling(.myPackages),
        "booking_page": .scheduling(.hub(owner: .personal)),
        "rewards": .activityHub(segment: .rewards),
        "activity": .activityHub(segment: nil),
        "shop": .orderBookShop,
        "tax_appeal": .taxAppeal(homeId: nil),
        // Their account.
        "edit_profile": .editProfile,
        "settings": .menu,
        "notification_settings": .notificationSettings,
        "privacy": .privacySettings,
        "blocked": .blockedUsers,
        "password": .settingsAt(.password),
        "delete_account": .settingsAt(.deleteAccount),
        "security": .securityDevices,
        "memory": .assistantMemory,
        "taken_care_of": .assistantRules,
        "help": .helpCenter,
        "tips": .guidanceTips,
        "legal": .settingsAt(.legal),
        "data_export": .dataExport,
        "known_businesses": .knownBusinesses,
        // Both are cards of the Privacy page.
        "app_lock": .privacySettings,
        "made_up_name": .privacySettings,
        // "Games and teams" there.
        "teams": .notificationSettings,
        // What Mail holds.
        "mail_search": .mailboxSearch,
        "hold_mail": .vacationHold,
        "stamps": .stamps,
        "stamp_book": .stamps,
        "mail_tasks": .mailTaskList(mailId: nil, mailSubject: nil, mailSender: nil),
        "mail_records": .homeRecords,
        "write_letter": .ceremonialMail(),
        "mail_community": .communityMail,
        // Everything else.
        "support_trains": .supportTrains,
        "crew_days": .crewDay(.mine),
        "support_train_new": .startSupportTrain,
        "sell": .composeListing,
        "my_listings": .myListings,
        "marketplace": .marketplace,
        "tasks": .gigsFeed,
        "post_task": .quickPostGig(category: GigsCategory.all.rawValue),
        "my_tasks": .myTasks,
        "connections": .connections(initialTab: nil),
        "find_people": .universalSearch,
        "verified_homes": .verifiedHomesNearby,
        "other_address": .savePlace,
        // My homes ends with "Rental properties on the web".
        "rentals": .myHomes,
        "notifications": .notifications,
        "my_posts": .myPosts(initialTab: nil),
        "homes": .myHomes,
        "add_home": .addHome,
        "businesses": .myBusinesses,
        "add_business": .createBusiness
    ]

    /// A home's screens, by its id.
    private static let homeRoutes: [String: @Sendable (String) -> HubRoute] = [
        "home_invite": { .homeMembersInvite(homeId: $0) },
        "home_members": { .homeMembers(homeId: $0) },
        "pickup_days": { .placeDetail(homeId: $0, group: .today) },
        "home_tasks": { .homeTasks(homeId: $0) },
        "home_calendar": { .homeCalendar(homeId: $0) },
        "home_documents": { .homeDocs(homeId: $0) },
        "home_emergency": { .homeEmergency(homeId: $0) },
        "home_access": { .accessCodes(homeId: $0, homeName: nil) },
        "home_guests": { .guestPasses(homeId: $0) },
        "home_maintenance": { .homeMaintenance(homeId: $0) },
        "home_bills": { .homeBills(homeId: $0) },
        "home_packages": { .homePackages(homeId: $0) },
        "home_pets": { .homePets(homeId: $0) },
        "home_polls": { .homePolls(homeId: $0) },
        "property_tax": { .placeDetail(homeId: $0, group: .money) },
        "home_value": { .placeDetail(homeId: $0, group: .money) },
        "home_risk": { .placeDetail(homeId: $0, group: .risk) },
        "home_civic": { .placeDetail(homeId: $0, group: .civic) },
        "home_record": { .homeRecord(homeId: $0) },
        "verify_address": { .verifyResidency(homeId: $0) },
        "home_settings": { .homeSettings(homeId: $0) },
        "home_tools": { .homeDashboard(homeId: $0) },
        "home_block": { .placeDetail(homeId: $0, group: .block) },
        "home_seen": { .privacyMirror(homeId: $0) },
        "home_notes": { _ in .neighborInbox },
        "message_homes": { .neighborCompose(homeId: $0, address: "", recipient: nil) },
        "home_transfer": { .homeOwners(homeId: $0) }
    ]

    /// The link that opens it elsewhere: a tab, or a business's screen in Business Mode.
    private static func link(forGoTo place: GoToPlace) -> String? {
        switch place.key {
        case "today": "/today"
        case "place": "/place"
        case "pulse": "/feed"
        case "plans": "/plans"
        case "mail": LaunchFeatures.mailbox ? "/mailbox" : nil
        case "saved": "/saved"
        case "saved_posts": "/saved?category=posts"
        case "assistant": "/assistant"
        // Pages over Today, as from its "Needs you".
        case "your_week": "/app/today/week"
        case "home_away": "/app/at-home"
        default: place.businessId == nil ? nil : place.path
        }
    }

    /// A tap on its row.
    @MainActor
    static func open(_ place: GoToPlace, tabs: RootTabModel, push: @MainActor (HubRoute) -> Void) {
        switch place.key {
        case "messages": tabs.openMessages()
        case "new_message", "new_group":
            NewMessageView.groupAsked = place.key == "new_group"
            tabs.messagesRequest = .newMessage
            tabs.openMessages()
        // Its share button is at the top right.
        case "profile", "invite_people", "share_profile": tabs.selected = .profile
        case "new_post": tabs.createAsked = .post
        case "new_moment": tabs.createAsked = .moment
        case "new_plan": tabs.createAsked = .plan
        case "pickup_days":
            // Today at that home, on its pickup editor: the days are set and read there.
            guard let homeId = place.homeId, let route = route(forGoTo: place) else { return }
            tabs.pickupEditorHomeId = homeId
            push(route)
        default:
            if let route = route(forGoTo: place) {
                push(route)
            } else if let link = link(forGoTo: place) {
                DeepLinkRouter.shared.handle(path: link)
            }
        }
    }

    /// Pantopus AI with the words of a search in its box, not sent.
    @MainActor
    static func ask(_ words: String) {
        AIAssistantLaunchInbox.shared.open(AIAssistantLaunch(compose: words))
    }
}
