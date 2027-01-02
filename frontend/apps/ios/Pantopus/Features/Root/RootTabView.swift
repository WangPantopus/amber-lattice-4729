//
//  RootTabView.swift
//  Pantopus
//
//  The bottom bar — Place · Today · Pulse · Plans · Messages — that sits
//  above every signed-in screen (Pulse S3, founder decision 2026-10-13: the
//  Nearby tab is gone; its Pulse, Connections and neighborhood meter live in
//  the Pulse tab). Place is selected at launch. Today is the daily briefing.
//  (Since 2026-11-21 a person with a Home gets Today first and opens on it:
//  the note at the end of this header.)
//  Plans shows only while the `plans` switch is on, so the bar has four
//  tabs or five and follows the switch while the app runs. The last tab is
//  Messages, the conversation list with the unread badge.
//
//  While the Pulse redesign is off (launch cut #11, `LaunchFeatures.pulseRedesign`,
//  founder decision 2026-10-15) the bar is the October 13 one: Place · Today ·
//  Nearby · Messages, with Pulse and Connections opened from Nearby. Plans
//  is its own tab there too (founder decision 2026-10-17): Place · Today ·
//  Nearby · Plans · Messages while the `plans` switch is on.
//
//  Founder decision 2026-10-20: Nearby is two segments, Pulse (the October 13
//  feed, where the tab opens) and Neighborhood (the density map and meter),
//  with no door page between; Connections lives in the side menu. The side
//  menu (the navigation drawer) is hosted here, above every tab, and the top
//  screen of every tab has its menu button (`NavigationMenuButton`).
//
//  With the Mailbox on (launch cut #10, `LaunchFeatures.mailbox`; Mail tab,
//  founder decisions 2026-10-26/27) Mail is a tab of its own before Messages:
//  Place · Today · Nearby · Plans · Mail · Messages. Mail opens on the
//  Mailbox and its red badge counts unopened mail. SwiftUI's TabView moves a
//  sixth tab under "More", so these tabs live in `RootTabContainer` under a
//  drawn bar (`RootTabBar`).
//
//  Founder decision 2026-11-08 (Moments): Messages leaves the bar. ☰ sits at
//  the top left of every tab's first screen and a chat button
//  (`MessagesButton`) at the top right of every one but Mail's, carrying the
//  unread count. Messages stays a tab of the container, off the bar: the
//  chat button opens it over the tab you were on, which stays lit on the bar,
//  and its Back returns there. The drawn bar is the only bar, with the
//  Mailbox on or off, because the system bar can't host a tab it doesn't show.
//
//  Moments (founder, 2026-11-08) takes the tab Messages left, between Pulse
//  and Plans, while the `moments` switch is on: Place · Today · Pulse ·
//  Moments · Plans · Mail.
//
//  Founder decision 2026-11-13: Mail is third. With the Mailbox on the bar is
//  Place · Today · Mail · Pulse · Moments · Plans (yours first, then what's
//  around you), Moments and Plans while their switches are on; with it off,
//  Place · Today · Pulse · Moments · Plans. Only Mail moved: the chat button,
//  the side menu, the badges, the tab the app opens on (Place) and every
//  tab's id stay. From November 1 to Christmas, while cards are open, Mail's
//  icon is a red envelope with a gold seal (`HolidayCardDoors`).
//
//  The drawn bar looks like the system's (founder, 2026-10-30): on iOS 26
//  and later the floating Liquid Glass capsule. It slides away while a page
//  scrolls down, for more room to read, and comes back on a scroll up
//  (`RootTabBarScrollWatcher`).
//
//  Founder decision 2026-11-21: a person with a Home gets Today · Place as the
//  first two tabs and the app opens on Today; without one the bar keeps
//  Place · Today and opens on Place. Only those two swap. The order is read
//  once, when the tabs are made, from what the phone kept (`RootTabOrder`), so
//  the bar never moves while the app is in use.
//
//  Founder decision 2026-12-03: Profile is the bar's last tab, right after
//  Plans (after Pulse while Plans is off). It is the person's own profile,
//  the page the side menu's name opens, with ☰ where the cover has ✕.
//

// swiftlint:disable file_length

import Logging
import SwiftUI

/// A tab in the primary bottom bar. Encoded as an enum so call sites never
/// reach for stringly-typed paths.
public enum RootTab: Hashable, CaseIterable {
    case place, today, nearby, pulse, moments, plans, mail, messages, profile
    /// Business Mode's five tabs (Navigation & UX Simplification, founder 2026-12-20, spec 3.2): `BusinessMode.swift`.
    case businessHome, businessOrders, businessCatalog, businessMoney, businessCustomers

    /// Human-readable label rendered under each tab icon. `.nearby` is the
    /// bar's Pulse tab while the Pulse redesign is off (named Nearby until the
    /// founder's November 7 decision; its id stays `nearby`).
    public var label: String {
        switch self {
        case .place: "Place"
        case .today: "Today"
        case .nearby: "Pulse"
        case .pulse: "Pulse"
        case .moments: "Moments"
        case .plans: "Plans"
        case .mail: "Mail"
        case .messages: "Messages"
        case .profile: "Profile"
        case .businessHome: "Home"
        case .businessOrders: "Orders"
        case .businessCatalog: "Catalog"
        case .businessMoney: "Money"
        case .businessCustomers: "Customers"
        }
    }

    /// Stable accessibility / test identifier suffix (`tab.<id>`).
    public var id: String {
        switch self {
        case .place: "place"
        case .today: "today"
        case .nearby: "nearby"
        case .pulse: "pulse"
        case .moments: "moments"
        case .plans: "plans"
        case .mail: "mail"
        case .messages: "messages"
        case .profile: "profile"
        case .businessHome: "businessHome"
        case .businessOrders: "businessOrders"
        case .businessCatalog: "businessCatalog"
        case .businessMoney: "businessMoney"
        case .businessCustomers: "businessCustomers"
        }
    }

    /// Design-system icon token for the tab.
    public var icon: PantopusIcon {
        switch self {
        case .place: .home
        case .today: .sun
        case .nearby: .activity
        case .pulse: .activity
        case .moments: .circleDashed
        case .plans: .calendar
        case .mail: .mail
        case .messages: .messageCircle
        case .profile: .user
        case .businessHome: .layoutGrid
        case .businessOrders: .shoppingBag
        case .businessCatalog: .tag
        case .businessMoney: .wallet
        case .businessCustomers: .users
        }
    }

    /// The Moments tab's badge is a dot with no number: something new near you.
    var badgeIsDot: Bool {
        self == .moments
    }

    /// Where Pulse opens: its own tab, or Nearby's door while the Pulse
    /// redesign is off (launch cut #11), as on October 13.
    static var pulseHome: RootTab {
        LaunchFeatures.pulseRedesign ? .pulse : .nearby
    }

    /// The bar's tabs in order: Place and Today, Today first for a person
    /// with a Home (`todayFirst`; founder decision 2026-11-21); Mail third
    /// while the Mailbox is on (launch cut #10; founder decision 2026-11-13),
    /// then Pulse, and Moments and Plans while their switches are on. Pulse
    /// goes first instead for a person with no Home while "Pulse, reinvented"
    /// is on for them (`pulseFirst`; founder decision 2026-11-30). Profile,
    /// the person's own, is always last (founder decision 2026-12-03). Messages
    /// isn't on the bar: the chat button opens it (founder, 2026-11-08).
    static func barTabs(plans: Bool, moments: Bool = false, todayFirst: Bool = false, pulseFirst: Bool = false) -> [RootTab] {
        var tabs: [RootTab] = pulseFirst ? [pulseHome] : []
        tabs += todayFirst ? [.today, .place] : [.place, .today]
        if LaunchFeatures.mailbox { tabs.append(.mail) }
        if !pulseFirst { tabs.append(pulseHome) }
        if moments { tabs.append(.moments) }
        if plans { tabs.append(.plans) }
        tabs.append(.profile)
        return tabs
    }

    /// The tabs the container keeps: the bar's and Messages.
    static func hostedTabs(plans: Bool, moments: Bool = false, todayFirst: Bool = false, pulseFirst: Bool = false) -> [RootTab] {
        barTabs(plans: plans, moments: moments, todayFirst: todayFirst, pulseFirst: pulseFirst) + [.messages]
    }
}

/// What the Mail tab's stack (`HubTabRoot` in its mailbox mode) is asked to
/// show from another tab: the side menu's Mailbox row and the You screen's
/// mail tile open its top, a Place card a screen on it.
enum MailTabRequest: Equatable {
    case top
    case route(HubRoute)
    /// Mail's search, over what is open there (⌘F).
    case search
}

/// Observable state for the root tab view. Holds the selected tab and a
/// cached count for the chat button's badge.
@Observable
@MainActor
public final class RootTabModel {
    /// Today is the bar's first tab and the one the app opened on: the person
    /// had a Home when these tabs were made (`RootTabOrder`). Fixed for the
    /// life of the tabs, so the bar doesn't move while the app is in use.
    public let todayFirst: Bool
    /// Pulse is the bar's first tab and the one the app opened on: the person
    /// had no Home and "Pulse, reinvented" was on for them when these tabs
    /// were made (`RootTabOrder`, 2026-11-30). Fixed for the life of the tabs.
    public let pulseFirst: Bool

    /// The tab the app opens on: the bar's first.
    public var openingTab: RootTab {
        pulseFirst ? RootTab.pulseHome : todayFirst ? .today : .place
    }

    /// Currently selected tab. Starts at `openingTab`.
    public var selected: RootTab = .place {
        didSet {
            if selected != oldValue { comeToRest() }
            // Messages opens over the tab it was opened from (the chat
            // button, a link, a "Message" button): Back returns there.
            if selected == .messages, oldValue != .messages { messagesReturnTab = oldValue }
            // Another tab opened from there: Back is that tab's own.
            if selected != .place, selected != .messages { placeReturn = nil }
            if let back = chatReturn, selected != back.opensIn { chatReturn = nil }
            if selected != .messages, oldValue == .messages { linkedChat = nil }
        }
    }

    /// The tab on screen, but nil for the moment its stack needs to come to rest (`comeToRest()`): a page asked for from
    /// another tab opens then.
    var restingTab: RootTab? {
        isComingToRest ? nil : selected
    }

    /// Set by `comeToRest()` alone.
    var isComingToRest = false
    @ObservationIgnored var comingToRest: Task<Void, Never>?

    /// The chat a tap on another tab opened, while it shows: Back from it returns there (`PlaceReturn.swift`).
    var linkedChat: LinkedChat?

    /// The tab a screen in the Place stack was opened from (🔍, Pay, a menu row, a "Needs you" row), while it shows:
    /// Back from it returns there (`PlaceReturn.swift`).
    var placeReturn: PlaceReturn?

    /// The chat whose card opened what shows: Back from it returns there (`ChatReturn.swift`).
    var chatReturn: ChatReturn?
    /// The tab about to open a card's screen on top of the chat it was tapped in, on that tab's own stack.
    var cardOpensOnTop: RootTab?

    /// The tab Messages was opened from: it stays lit on the bar while
    /// Messages shows, and Messages' Back returns to it.
    public private(set) var messagesReturnTab: RootTab = .place
    /// Unread Messages count rendered as the chat button's badge.
    public var messagesBadge: Int = 0
    /// The Place stack is on its root (kept current by `HubTabRoot`).
    public var placeAtRoot = false
    /// Place is opening or showing "Verify you live here" for a Home just added in two steps (kept current by
    /// `HubTabRoot`): the first-run notices wait until it is closed, or they would take its place.
    public var placeVerifySheetUp = false
    /// Changes each time the Place tab is tapped again while already on its
    /// root, so the root scrolls back to the top.
    public var placeReselectedAtRoot: UUID?
    /// Changes each time the Today tab is tapped again: its page scrolls back to the top.
    public var todayReselected: UUID?
    /// Changes each time the tab with the feed (Nearby, or Pulse) is tapped again.
    public var pulseHomeReselected: UUID?
    /// Changes each time the Profile tab is tapped again: your own page scrolls back to the top.
    public var profileReselected: UUID?
    /// "Open your ballot" (Today, or Place's Today page): this Home's Your
    /// Place scrolls to its ballot card once, then clears it (as on Android).
    public var placeBallotHomeId: String?
    /// "Add radon test information" (Place's risk list): Today opens its
    /// home setup on this Home's radon question once, then clears it (as on Android).
    public var todayRadonHomeId: String?
    /// "Set pickup day" on the tip card "Your home is set up": this Home's Today page on
    /// Place opens with its pickup editor once, then clears it (JOURNEYS 1).
    public var pickupEditorHomeId: String?
    /// "See it in Today" after a pickup schedule is saved on Place: the Today tab shows
    /// "Coming up at home" with this Home's next pickup lit once, then clears it.
    public var todayPickupLitHomeId: String?
    /// A link asked for "Your week": Today opens it, once it knows whose week it is.
    public var todayOpensWeek = false
    /// `pantopus://away`: the same, for "Home while you're away", and which of two trips.
    public var todayOpensAway = false
    var todayAwayTrip: String?
    /// The window these tabs are in (`\.appSceneID`, handed on to each tab's own hosting controller): with more than
    /// one window on an iPad, a link opens in the one the person is using (`AppScenes`).
    var sceneID: String?
    /// The side menu is open (each tab's menu button sets it; the drawer,
    /// hosted by `RootTabView`, clears it when it closes). Where the menu is a sidebar, ☰ folds that instead.
    public var showsNavigationMenu = false {
        didSet {
            guard showsNavigationMenu, sidebarFits else { return }
            showsNavigationMenu = false
            sidebarFolded.toggle()
        }
    }

    /// The home the side menu is on, whose own page has ☰ too; nil for Personal and a business.
    var menuHomeId: String?

    /// The window has the room for the side menu as a sidebar beside the tabs (kept current by `RootSideMenuHost`).
    var sidebarFits = false {
        didSet {
            // Open over the tabs as the window widened: it is the sidebar now.
            if sidebarFits, showsNavigationMenu { showsNavigationMenu = false }
        }
    }

    /// ☰ or a swipe folded the sidebar away; kept on this iPad.
    var sidebarFolded = UserDefaults.standard.bool(forKey: "navSidebar.folded") {
        didSet { UserDefaults.standard.set(sidebarFolded, forKey: "navSidebar.folded") }
    }

    /// A pick in the menu, or a second tap on a tab, that would take an unfinished screen away, while the person is asked.
    var heldSidebarPick: HeldSidebarPick?
    /// The tabs' container, for what their stacks hold (`RootTabContainerController` sets it).
    @ObservationIgnored weak var container: RootTabContainerController?
    /// The sub-tabs of the Business Mode tab the sidebar lists (`businessSidebarTab`), given by that tab's screen.
    var businessSidebar: BusinessSidebarSection?
    /// What is open in the Place, Mail and Business Mode tabs' stacks: the sidebar lights the row of the screen on view.
    var openRoutes: [RootTab: [HubRoute]] = [:]
    /// "Create or ask" is up (+ on Today and Pulse, Today's Post pill, the menu's "Post or ask"): `RootTabView` presents
    /// it above every tab (spec 2.1, 2026-12-20).
    public var showsCreateSheet = false
    /// Business Mode (spec 3.1, R6): the business the bar's five tabs act for; nil in Personal.
    public var businessMode: BusinessModeState? {
        didSet {
            // The sidebar's sub-tabs go with it, and the tab screen they hold on to.
            if businessMode == nil, businessSidebar != nil { businessSidebar = nil }
        }
    }

    /// A sub-tab or screens asked for in a Business Mode tab, taken by that tab's stack.
    var businessRequest: BusinessTabRequest?
    /// A business Business Mode is asked to open, until `RootTabView` has.
    var businessModeAsked: String?
    /// The person's businesses are read. Until then a business's link (a push or a link that opened the app) stays pending,
    /// so it can open in Business Mode once they are known (spec 3.1), for about 4 s; then it opens there all the same.
    var businessesKnown = false
    /// What a "Create or ask" tile opens once the sheet has gone.
    var pendingCreate: CreateOrAskTile?
    /// "Post to Pulse": the composer every other "post" opens, above every tab.
    var composingPost = false
    /// "Find help or quotes" while "What do you need?" is on for the person.
    var askingForHelp = false
    /// A "Create or ask" tile picked elsewhere (the new Pulse's own + chooser): `RootTabView` opens it.
    var createRequest: CreateOrAskTile?
    /// A draft the assistant wrote, its button tapped in the Pantopus AI thread: `RootTabView` opens its composer.
    var assistantDraft: AIComposerDraft?
    /// The business "Posting for <Business>?" names, as the side menu's chip does: the one picked last, else the first.
    var ownerBusiness: NavigationDrawerSwitchTarget?
    /// The businesses the person has a seat in: their links are Business Mode's, never the Place stack's.
    var ownBusinessIds: Set<String> = []
    /// Changes when a Business Mode tab asks to read again what the person may open there.
    var businessAccessRetry: UUID?
    /// A side-menu choice waiting for the Place tab's stack (`HubTabRoot`),
    /// where the menu's screens open.
    var pendingMenuAction: NavigationMenuAction?
    /// A screen for the Mail tab's stack, taken when the Mail tab shows.
    var pendingMailRequest: MailTabRequest?
    /// A key pressed in Messages, taken by its stack (`RootTabView.Keys`).
    var messagesRequest: MessagesTabRequest?
    /// What the pages that are showing do on ⌘F and ⌘N, the newest last (`offersKeys(search:create:)`).
    var pageKeys: [RootTabPageKeys] = []
    /// Screens showing that hide the drawn bar (`hidesTabBar()`).
    var barHiders: [UUID: RootTabBarHider] = [:]
    /// The drawn bar has slid away while a page scrolls down
    /// (`RootTabBarScrollWatcher`); only `RootTabBar` reads it.
    var barScrolledAway = false
    /// The screen whose header has slid away while its page scrolls down,
    /// until the page is back near its top (`RootTabBarScrollWatcher`, founder
    /// request 2026-11-07); nil while every header shows. A screen opening
    /// over it, or a sheet, keeps its own header. Read through
    /// `navigationBarScrollsAway()` and `scrollAwayHeader(_:)`.
    var headerAwayScreen: ObjectIdentifier?
    /// The selected tab tapped again, for the drawn bar's container.
    var reselection: RootTabReselection?
    /// A search asked for one of +'s own ("write a post"): it opens as a tap on its tile does.
    var createAsked: CreateOrAskTile?
    /// A screen from your own profile's "Your account" list, asked for where
    /// the profile was pushed in another tab: the profile cover opens on it.
    var profileCoverDestination: ProfileOwnerDestination?
    /// Saved, asked for while your profile is in front: it opens there, then clears this.
    var savedRequest: SavedRequest?
    public init(todayFirst: Bool = false, pulseFirst: Bool = false) {
        self.todayFirst = todayFirst
        self.pulseFirst = pulseFirst && !todayFirst
        if self.pulseFirst || todayFirst {
            selected = openingTab
            messagesReturnTab = openingTab
        }
    }

    /// The chat button: Messages over the tab you're on.
    func openMessages() {
        linkedChat = nil
        selected = .messages
    }

    /// 🔍 on Today and Pulse and Today's Order & Book pill: "Order, book & shop", in the Place stack where the side
    /// menu's screens open (spec 2.1b).
    func openOrderBookShop() {
        showsNavigationMenu = false
        comesBackHere()
        pendingMenuAction = .open(.orderBookShop)
        selected = .place
    }

    /// Today's Pay pill: Pay & Wallet, in the Place stack (spec 2.1).
    func openPayAndWallet() {
        showsNavigationMenu = false
        comesBackHere()
        pendingMenuAction = .open(.walletAndPayments)
        selected = .place
    }

    /// A business of the person's, from My businesses or just made: Business Mode, as the side menu's switcher opens it.
    func openBusinessMode(_ businessId: String) {
        businessModeAsked = businessId
    }

    /// A link under Today's Ask bar ("Buy something", `TodayStarts`): the page it names, in the Place stack.
    func openStart(_ route: HubRoute) {
        comesBackHere()
        pendingMenuAction = .start(route)
        selected = .place
    }

    /// The bell on Today: the notices, in the Place stack.
    func openNotifications() {
        comesBackHere()
        pendingMenuAction = .notifications
        selected = .place
    }

    /// The person has a Home on their list, verified or not.
    var hasHome: Bool {
        HomesStoreReads.peekMyHomes()?.value.homes.isEmpty == false
    }

    /// From "What do you need?", which needs a verified home: adding one, or My homes, where theirs is verified.
    func openHomeToVerify() {
        comesBackHere()
        pendingMenuAction = .open(hasHome ? .myHomes : .addHome)
        selected = .place
    }

    /// The send flow of a Christmas card, as Mail's own row opens it; with
    /// `toUserId`, that person already chosen (as "Send one back" does).
    /// Today's countdown, a person's page, a chat's details and the side menu
    /// open it (TABCARD), over the screen it was asked for on: Back returns there.
    /// `draft` is a card the assistant wrote.
    func openChristmasCard(toUserId: String? = nil, toName: String? = nil, draft: AIChristmasCardDraft? = nil) {
        guard LaunchFeatures.mailbox, LaunchFeatures.holidayCards else { return }
        comesBackHere()
        pendingMenuAction = .christmasCard(toUserId: toUserId, toName: toName, draft: draft)
        selected = .place
    }

    /// Messages shows again after a screen it opened: its Back is still the tab it was opened from.
    func restoreMessagesReturnTab(_ tab: RootTab) {
        messagesReturnTab = tab
    }

    /// Messages' Back: the tab Messages was opened from.
    func closeMessages() {
        selected = messagesReturnTab == .messages ? .place : messagesReturnTab
    }

    /// The tab the bar lights: while Messages shows, the one it was opened from; in Business Mode what a chat's card
    /// opened keeps the tab that was lit under the chat.
    var barSelection: RootTab {
        if businessMode != nil, let chatReturn { return chatReturn.underneath }
        return selected == .messages ? messagesReturnTab : selected
    }

    /// The signed-in account's tabs, in the order its last reads on this phone decide (`RootTabOrder`).
    static func forSignedInAccount() -> RootTabModel {
        RootTabModel(
            todayFirst: RootTabOrder.todayFirstForSignedInAccount(),
            pulseFirst: RootTabOrder.pulseFirstForSignedInAccount()
        )
    }

    /// The bar's tabs in this model's order; Business Mode's tabs while it is on.
    func barTabs(plans: Bool, moments: Bool) -> [RootTab] {
        if let businessMode { return businessMode.barTabs }
        return RootTab.barTabs(plans: plans, moments: moments, todayFirst: todayFirst, pulseFirst: pulseFirst)
    }

    /// A tab of Personal's own is on screen: not Messages or what a chat's card opened, which show over a business's tabs.
    var showsPersonalTab: Bool {
        !selected.isBusinessTab && selected != .messages && chatReturn == nil
    }

    /// The tabs the container keeps, in this model's order; the Personal ones stay kept in Business Mode, so coming
    /// back finds them as they were.
    func hostedTabs(plans: Bool, moments: Bool) -> [RootTab] {
        let personal = RootTab.hostedTabs(plans: plans, moments: moments, todayFirst: todayFirst, pulseFirst: pulseFirst)
        return businessMode == nil ? personal : personal + RootTab.businessTabs
    }

    /// A Business Mode tab, on a sub-tab or with screens on its stack.
    func openBusinessTab(
        _ tab: RootTab,
        subTab: BusinessSubTab? = nil,
        routes: [HubRoute] = [],
        orderId: String? = nil,
        waiting: Bool = false
    ) {
        showsNavigationMenu = false
        businessRequest = BusinessTabRequest(
            businessId: businessMode?.id, tab: tab, subTab: subTab, routes: routes, orderId: orderId, waiting: waiting
        )
        selected = tab
    }

    /// A Business Mode tab under Messages, which stays on screen: Messages' Back comes to it.
    func openBusinessTabUnderMessages(_ tab: RootTab) {
        businessRequest = BusinessTabRequest(businessId: businessMode?.id, tab: tab)
        messagesReturnTab = tab
    }
}

/// Root tab container for signed-in users. Each tab hosts its own
/// NavigationStack so deep navigation within a tab survives tab switches.
public struct RootTabView: View {
    /// Made once, for the signed-in account, in the order its last home list on this phone decides (`RootTabOrder`).
    @State private var model = RootTabModel.forSignedInAccount()
    private let chatBadgeStore = ChatBadgeStore.shared
    @State private var router = DeepLinkRouter.shared
    @State private var pendingInviteToken: InviteSheetToken?
    @State private var showProfile = false
    /// Set by the `monthly_receipt` push deep link so the profile opens with
    /// the Monthly Receipt card already expanded (RN parity —
    /// `/(tabs)/profile?tab=receipt`).
    @State private var expandMonthlyReceipt = false
    /// A notification link to a screen inside the profile cover (persona
    /// inboxes, "Your audience") opens the cover on that screen.
    @State private var profileInitialRoute: YouRoute?
    @State private var addHomeRequest: UUID?
    @Environment(AuthManager.self) private var auth
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.layoutDirection) private var layoutDirection
    /// This window, for the tabs' model: which window opens a link (`AppScenes`).
    @Environment(\.appSceneID) private var appSceneID
    /// Nearby Plans' two server flags, read at launch and on foreground.
    @State private var plansFlags = PlansFlags.shared
    /// The Moments switch, read the same way.
    @State private var momentsFlags = MomentsFlags.shared
    /// The dot on the Moments tab: someone near you added one since the tab was last open.
    @State private var momentsDot = MomentsTabDot.shared
    /// Christmas cards open or closed: Mail's red envelope and the other ways into a card.
    @State private var cardDoors = HolidayCardDoors.shared
    /// The side menu's model, made once (a view model made in `body` can
    /// write observed state while the bar draws: the Xcode 16.4 render loop).
    @State private var drawerModel = NavigationDrawerViewModel(context: .personal(name: ""))
    /// A personal link or push opened a screen in a tab (not Messages) since launch: a relaunch kept in Business Mode
    /// doesn't come back over it.
    @State private var openedLink = false
    /// The first 4 seconds are over: what comes later no longer takes the person anywhere.
    @State private var openingIsOver = false
    private let mailBadgeStore = MailBadgeStore.shared

    public init() {}

    public var body: some View {
        tabs
            // A profile picture's Moments ring plays from here, above every tab's pages (`MomentsProfileRing`).
            .momentsRingStage()
            // The app-wide tint also reaches the dialogs UIKit presents; primaryTint resolves for dark mode there.
            .tint(Theme.Color.primaryTint)
            .environment(model)
            // A tapped link to pay a business or book with one opens in the app (PA-13), not in the browser.
            .environment(\.openURL, CheckoutLinks.openURL)
            // The side menu, above every tab and the bar (founder, 2026-10-20); a sidebar beside them on a wide iPad window.
            .modifier(sideMenuHost)
            .background {
                if signedInUserID != nil, !AppLockManager.shared.isLocked,
                   !showProfile, pendingInviteToken == nil {
                    BriefingNoticeView(mayShow: briefingNoticeMayShow, tab: model.selected).id(signedInUserID)
                }
            }
            .task {
                // Live updates (sync:changed, notification:new, reconnects) for every screen.
                ScreenStoreLive.start()
                if LaunchFeatures.mailbox { mailBadgeStore.start() }
                await chatBadgeStore.start()
                model.messagesBadge = chatBadgeStore.unreadMessages
                await TabWarmer.warm()
            }
            .task(id: signedInUserID) {
                await plansFlags.refresh(account: signedInUserID)
                await momentsFlags.refresh(account: signedInUserID)
                await cardDoors.refresh(account: signedInUserID)
                // A Moment the app was closed in the middle of posting carries on.
                if momentsFlags.moments { MomentsUploader.shared.resume(account: signedInUserID) }
                // Every invite shares the person's own link; read it before anyone taps one.
                await PersonalInviteLink.shared.load(account: signedInUserID)
            }
            // The answer to signing in has no photo: one read brings it for the menu's card (a later launch has it itself).
            .task(id: signedInUserID) {
                guard auth.lastInteractiveSignInAt != nil, signedInUserPhoto == nil else { return }
                await auth.refreshCurrentUser()
            }
            // "Pulse, reinvented" (founder, 2026-11-26): its one server switch, read beside the others, never ahead of them.
            .task(id: signedInUserID) { await PulseReinventedFlags.shared.refresh(account: signedInUserID) }
            // Fast business onboarding (founder plan, 2026-12-02): `business_claim` and `business_file`.
            .task(id: signedInUserID) { await BusinessClaimFlags.shared.refresh(account: signedInUserID) }
            // The business map (founder, 2026-12-09): `business_map` shows "Discover businesses" in the side menu.
            .task(id: signedInUserID) { await BusinessMapFlags.shared.refresh(account: signedInUserID) }
            // Wave E: `business_mail_campaigns` shows a business's "Mail & Offers" and "Scan coupon".
            .task(id: signedInUserID) { await MailCampaignFlags.shared.refresh(account: signedInUserID) }
            // The simpler Today and "Taken care of" (founder, 2026-12-24): `taken_care_of`.
            .task(id: signedInUserID) { await TakenCareOfFlags.shared.refresh(account: signedInUserID) }
            // The parts with a switch of their own, read only while the one above is on.
            .task(id: "\(signedInUserID ?? "")|\(TakenCareOfFlags.shared.isOn)") {
                await TodaySwitch.followAll(account: signedInUserID)
            }
            // "What do you need?" (Track A dispatch): `real_world_dispatch`, per person; nothing of it is drawn while off.
            .task(id: signedInUserID) { await DispatchFlags.shared.refresh(account: signedInUserID) }
            // The server's `public_scheduling`: whether bookings that take money are open.
            .task(id: signedInUserID) { await PaidSchedulingFlag.shared.refresh(account: signedInUserID) }
            // The guidance cards for new accounts (founder, 2026-11-16): this account's, read on each sign-in.
            .task(id: signedInUserID) { await GuidanceCenter.shared.start(account: signedInUserID) }
            .onChange(of: model.showsNavigationMenu) { _, open in GuidanceCenter.shared.sideMenuOpen = open }
            .onChange(of: signedInUserName, initial: true) { _, name in
                drawerModel.updatePersonalName(name)
            }
            // The side menu's switcher: this account's Homes and Businesses, and the one it was on.
            .task(id: signedInUserID) {
                drawerModel.signedIn(account: signedInUserID)
                BusinessReviewModel.signedIn(account: signedInUserID)
                StorefrontBags.shared.signedIn(account: signedInUserID)
                await drawerModel.loadSwitchTargets()
                // A review's photos whose upload the app's closing cut short.
                await ReviewPhotoOutbox.sendWaiting(account: signedInUserID)
            }
            .onChange(of: scenePhase) { _, phase in
                guard phase == .active else { return }
                // Plans change while the app is away (a yes, a moved time, a removal,
                // a cancel) and their pushes don't reach the app in the background:
                // coming back re-checks every Plans screen on view.
                if plansFlags.plans { PlansStoreReads.changed() }
                Task { await plansFlags.refresh(account: signedInUserID) }
                Task { await momentsFlags.refresh(account: signedInUserID) }
                Task { await PulseReinventedFlags.shared.refresh(account: signedInUserID) }
                Task { await BusinessClaimFlags.shared.refresh(account: signedInUserID) }
                Task { await BusinessMapFlags.shared.refresh(account: signedInUserID) }
                Task { await MailCampaignFlags.shared.refresh(account: signedInUserID) }
                Task {
                    await TakenCareOfFlags.shared.refresh(account: signedInUserID)
                    await TodaySwitch.followAll(account: signedInUserID)
                }
                Task { await DispatchFlags.shared.refresh(account: signedInUserID) }
                Task { await PaidSchedulingFlag.shared.refresh(account: signedInUserID) }
                Task { await cardDoors.refresh(account: signedInUserID) }
                // Mail may have come while the app was away.
                mailBadgeStore.refresh()
                if model.showsSidebar { readSidebar() }
                // So may an order's or a task's last word, on its card on the Lock Screen.
                ActiveNowStore.shared.cameBack()
                // In Business Mode what the person may open may have changed while the app was away: its tabs follow the
                // read, on every width (the wide side menu above reads it itself). Entered without a signal, it is read now.
                if model.businessMode != nil {
                    if model.businessMode?.access == nil {
                        readBusinessAccessAgain()
                    } else if !model.showsSidebar {
                        Task { await drawerModel.loadAccess() }
                    }
                }
            }
            .onChange(of: plansFlags.plans) { _, isOn in
                // The Plans tab goes with the switch; a reader on it lands on Pulse
                // (Nearby while the Pulse redesign is off).
                if !isOn, model.selected == .plans { model.selected = RootTab.pulseHome }
            }
            .onChange(of: momentsOnBar) { _, isOn in
                // The Moments tab goes with its switch (and while "Pulse, reinvented" is on, every Moment is in
                // Pulse); a reader on it lands on Pulse.
                if !isOn, model.selected == .moments { model.selected = RootTab.pulseHome }
            }
            .modifier(MomentsDotUpdates(account: signedInUserID, isOn: momentsOnBar, onTab: model.selected == .moments))
            // "Mail it" from a Moment's options, whichever tab its viewer was opened on (I-M7): hung on the new Pulse
            // alone, the form never opened from a profile's ring on another tab.
            .modifier(MomentMailItHost())
            // A new account's first look: the Christmas card it joined for, once.
            .modifier(WaitingCardLanding(account: signedInUserID, tabs: model) {
                linkIsOpening || PlanFirstOpen.shared.planId != nil
            })
            .modifier(shareInLanding)
            // "Set your Home once" (2026-11-30): offered once, after a post near where the person posted before.
            .modifier(ReinventedHomePromptModifier(onSetHome: startAddingHome))
            // And the plan that brought the person, once (JOURNEYS section 2, change 3).
            .modifier(PlanFirstOpenLanding(account: signedInUserID, tabs: model) { linkIsOpening || model.selected != model.openingTab })
            .onChange(of: model.selected) { _, selected in
                // A tab that isn't kept (Plans or Moments switched off, Mail
                // without the Mailbox) lands on the nearest one that is.
                // Messages is always kept, off the bar.
                let hosted = model.hostedTabs(plans: plansFlags.plans, moments: momentsOnBar)
                if !hosted.contains(selected) { model.selected = Self.nearestTab(to: selected, on: hosted) }
            }
            .onChange(of: chatBadgeStore.unreadMessages) { _, unread in
                model.messagesBadge = unread
            }
            .onChange(of: appSceneID, initial: true) { _, id in model.sceneID = id }
            .onChange(of: pendingLink) { _, pending in
                // No guidance card over a link or notification that is opening.
                GuidanceCenter.shared.noteLinkOpening()
                clearCheckout(for: pending)
                consumeInviteDeepLinkIfNeeded(pending: pending)
            }
            .modifier(MenuFollowsPages(model: model, drawer: drawerModel, openBusiness: openBusinessMode))
            .onChange(of: model.profileCoverDestination) { _, destination in
                guard let destination else { return }
                model.profileCoverDestination = nil
                presentProfile(at: YouTabRoot.route(for: destination))
            }
            .task {
                clearCheckout(for: pendingLink)
                consumeInviteDeepLinkIfNeeded(pending: pendingLink)
            }
            .fullScreenCover(
                isPresented: $showProfile,
                onDismiss: {
                    expandMonthlyReceipt = false
                    profileInitialRoute = nil
                },
                content: {
                    // Your own profile (the 11-01 redesign); it reads through the
                    // screen store, so it shows its last content at once.
                    YouTabRoot(
                        expandMonthlyReceipt: expandMonthlyReceipt,
                        initialRoute: profileInitialRoute
                    ) {
                        showProfile = false
                    }
                    // A cover doesn't see the tab view's environment; the profile can switch tabs under it.
                    .environment(model)
                }
            )
            .fullScreenCover(item: $pendingInviteToken) { item in
                TokenAcceptView(
                    viewModel: TokenAcceptViewModel(
                        token: item.token,
                        leaseInvitation: item.leaseInvitation,
                        onAccepted: { _ in pendingInviteToken = nil },
                        onDeclined: { pendingInviteToken = nil }
                    )
                )
                .readableColumn()
                // A newer link while this one is open must load its own token, not keep the first link's state.
                .id(item.id)
            }
    }
}

// MARK: - Links

extension RootTabView {
    // A flat switch over every destination: one case per tab hand-off is
    // clearer than a lookup table for the reader chasing a mis-routed link.
    // swiftlint:disable:next cyclomatic_complexity
    private func dispatchLink(_ pending: DeepLinkRouter.Destination) {
        // The profile cover sits above every tab: close it for a link that
        // lands in a tab (or presents its own cover), or the destination
        // opens hidden underneath.
        if !Self.keepsProfileOpen(pending) { showsTheTabs() }
        // A chat's task or thing for sale opens on its own, not in Tasks or the Marketplace: Back is the chat.
        if router.pendingFromChat, pending.tabFromChat == .place { return model.selected = .place }
        // Root owns cross-tab dispatch. Concrete drill-down links stay
        // pending so the selected tab can push them into its own
        // NavigationStack.
        switch pending {
        case let .invite(token, leaseInvitation):
            pendingInviteToken = InviteSheetToken(token: token, leaseInvitation: leaseInvitation)
            _ = router.consume()
        case .joinInvite:
            // A friend's invite link (pantopus.com/join/…) is for someone new to
            // Pantopus. Signed in, there is nothing to accept: the link just opens
            // the app. It is never a Home invitation, so no invitation sheet.
            _ = router.consume()
        // The Pulse tab consumes feed, post and Pulse links itself (back to
        // its root, or the post pushed on it). Tasks and Marketplace present
        // as sheets from the Pulse tab, whose surface root consumes the
        // pending destination as before.
        case .feed, .post, .pulse:
            if LaunchFeatures.pulseRedesign {
                model.selected = .pulse
            } else {
                openNearby(pending)
            }
        case .gig:
            if LaunchFeatures.openGigs {
                model.selected = RootTab.pulseHome
                NeighborhoodDoorStore.shared.pendingSurface = .tasks
            } else {
                // Launch cut #4 (Open gigs): no Tasks surface, so the task's
                // detail opens in the Place stack (`HubTabRoot`).
                model.selected = .place
            }
        case .listing:
            model.selected = RootTab.pulseHome
            NeighborhoodDoorStore.shared.pendingSurface = .marketplace
        // Mailbox-cluster destinations resolve in the Mail tab's stack
        // (a mailbox-rooted HubTabRoot sharing the same destinations), from
        // any tab. While Mailbox is off for launch, the Place stack shows its
        // "not in the app yet" placeholder for them instead.
        case .vacationHold, .mailDay,
             .stamps, .mailTask, .mailTranslation, .unboxing, .packageGig, .earn,
             .mailbox, .mailItem, .mailOffer, .mailSentCard:
            model.selected = LaunchFeatures.mailbox ? .mail : .place
        // `mailCards` too: writing a card shows no mail, so it opens outside the Mail tab, which asks who's holding the phone.
        case .supportTrain, .supportTrainManage, .user, .beaconProfile, .mailCards,
             .connections, .beacons, .discoverHub,
             .homeDetail, .homeDashboard, .homeTask, .homeTasks, .homeMemberRequests, .homeResidency,
             .homeMembers, .homeOwners, .homeClaimReview, .homeOwnersTransfer, .gigTalk, .visitRequest,
             .verifyLandlord, .postcardVerification, .homeRecord, .homeClaimOwnership, .homeVerifyResidency,
             .notifications, .createBusiness, .businessProfile, .businessListing, .businessPage,
             .editBusinessPage, .taxAppeal, .findItem, .listingPart, .homeSearch, .dealRecap, .wallet, .paymentsSettings, .securityDevices,
             .accountSettings, .notificationSettings, .assistantMemory, .memoryPage, .assistantRules, .businessOwner, .businessOwnerSection,
             .businessConversation, .viewAs, .waitingRoom, .homeOwnerNotice, .neighborMessage, .bookingDetail, .myBookings,
             .myPackages, .order, .myOrders, .activityHub, .businessOrders, .invoiceDetail, .dispatch, .businessDispatch, .table,
             .businessTables, .cards, .gigBids, .deal, .findWork, .dealStart, .crewDays, .crewDayAsk, .businessCrewDay,
             .crewDayInvitation, .crewDayVisit:
            model.selected = .place
        // Morning/Evening Briefing push — the Today tab consumes it.
        case .hubToday, .todayTab, .yourWeek, .homeAway, .todayStory:
            model.selected = .today
        // `pantopus://place` — the address dashboard is the Place tab's
        // landing surface; its stack consumes the concrete destination.
        case .place:
            model.selected = .place
        case .monthlyReceipt:
            // `monthly_receipt` push — open the profile cover with the
            // receipt card expanded.
            expandMonthlyReceipt = true
            showProfile = true
            _ = router.consume()
        case let .saved(category): openSaved(category)
        case .creatorInbox:
            openProfile(at: .creatorInbox)
        case let .fanInbox(personaId):
            openProfile(at: .fanInbox(personaId: personaId))
        case .creatorAudienceMembers:
            openProfile(at: .creatorAudienceMembers)
        case .conversation, .assistant:
            // Chat, and the Pantopus AI thread with it, lives in the Messages tab.
            model.selected = .messages
        case .home:
            model.selected = .place
            _ = router.consume()
        // The Plans tab: a plan, the requests or the composer open on its
        // stack. While the `plans` switch is off the link is dropped.
        case .plans:
            openPlansTab()
        case let .plan(id, invite, open, spot):
            openPlans(.plan(id: id, intent: PlanOpenIntent(invite: invite, open: open, spot: spot)))
        case let .planRequests(id):
            openPlans(.requests(planId: id))
        case .planGuests, .planCheck, .planChange: openPlans(PlansRoute.screen(over: pending))
        case let .planNew(agreed):
            startPlan(agreed: agreed)
        // The Moments tab, and one Moment in the viewer over it (the "added a
        // Moment" push). While the `moments` switch is off the link is dropped.
        case .moments:
            openMoments(nil)
        case let .moment(id):
            openMoments(id)
        // Paying a business or booking with one opens over whatever is on screen.
        case .payLink, .counterPay, .bookPage, .bookService, .bookOnce, .manageBooking, .claimReceipt:
            _ = router.consume()
            CheckoutLinks.present(pending, in: model.sceneID)
        case .resetPassword, .verifyEmail, .unknown:
            _ = router.consume()
        }
    }

    /// Hands a Plans link to the Plans tab's stack (`route` nil: the composer).
    /// Right after a first sign-in the switch isn't known yet: wait for it rather
    /// than dropping the plan someone was sent.
    /// The composer, or the one filled from a time two people agreed on in their chat.
    private func startPlan(agreed: String?) {
        guard let agreed else { return openPlans(nil) }
        _ = router.consume()
        Task {
            switch await PlanAgreedStart.open(messageId: agreed) {
            case .form: model.chatReturn?.opensForm = true
            case .plan: break
            // What Plans says stays there, and Back is its own.
            case .nothing: model.chatReturn = nil
            }
        }
    }

    private func openPlans(_ route: PlansRoute?) {
        _ = router.consume()
        AppScenes.shared.handsOver { [account = signedInUserID] in
            await plansFlags.ready(account: account)
            // Signed out meanwhile: the plan isn't the next person's.
            guard plansFlags.plans, signedInUserID == account else { return }
            if let route {
                PlansNavigator.shared.pending = route
            } else {
                PlansNavigator.shared.pendingHost = PlansHostRequest(start: nil)
            }
            model.selected = .plans
        }
    }

    /// Opens the Moments tab, and the viewer on one Moment when the link names it. The switch is read
    /// first (a tap on a push can be the app's first moment after a cold start).
    private func openMoments(_ id: String?) {
        _ = router.consume()
        Task { @MainActor in
            await momentsFlags.refresh(account: signedInUserID)
            guard momentsFlags.moments else { return }
            if let id { MomentsNavigator.shared.pending = id }
            model.selected = .moments
        }
    }

    /// `/plans`: the Plans tab itself, while the switch is on.
    private func openPlansTab() {
        _ = router.consume()
        Task { @MainActor in
            await plansFlags.ready(account: signedInUserID)
            guard plansFlags.plans else { return }
            model.selected = .plans
        }
    }

    /// With the Pulse redesign off (launch cut #11): a feed or post link opens
    /// the bar's Pulse tab, whose stack then consumes it. `/nearby` (the
    /// neighborhood milestone push among them) opens "Verified homes nearby"
    /// in the Place stack, which consumes it (founder decision 2026-11-07).
    private func openNearby(_ destination: DeepLinkRouter.Destination) {
        model.selected = destination == .pulse ? .place : .nearby
    }

    /// The side menu's "Send a Christmas card": the send flow, over the tab on screen.
    private func sendChristmasCardFromMenu() {
        model.showsNavigationMenu = false
        model.openChristmasCard()
    }

    /// The menu's screens live in the Place stack, as the account links
    /// (`/connections`, `/wallet` …) do: from any tab, Place shows them. The
    /// Mailbox rows open the Mail tab, on its top.
    private func openFromMenu(_ action: NavigationMenuAction) {
        model.showsNavigationMenu = false
        if LaunchFeatures.mailbox, case let .open(destination, _) = action,
           destination == .mailbox || destination == .homeMailbox {
            model.pendingMailRequest = .top
            model.selected = .mail
            return
        }
        // A row's screen comes back to this tab; a Home or Business picked in the switcher, and "Back to Place", are Place's.
        if case let .open(destination, _) = action, destination != .homeOverview, destination != .businessOverview {
            model.comesBackHere()
        }
        model.pendingMenuAction = action
        model.selected = .place
    }

    /// A link is waiting to open in the signed-in tabs, or its invitation is showing.
    private var linkIsOpening: Bool {
        pendingLink.map(WaitingCardLanding.opens) == true || pendingInviteToken != nil
    }

    /// What sits above the tabs steps aside for a link: the profile, the side menu and "Create or ask". The post
    /// composer and "What do you need?" stay: they hold what the person typed.
    private func showsTheTabs() {
        showProfile = false
        model.showsNavigationMenu = false
        model.showsCreateSheet = false
    }

    /// Links that leave the profile cover in place: the monthly receipt
    /// opens inside it, and auth / unknown links navigate nowhere.
    private static func keepsProfileOpen(_ destination: DeepLinkRouter.Destination) -> Bool {
        switch destination {
        case .monthlyReceipt, .resetPassword, .verifyEmail, .saved, .unknown: true
        default: false
        }
    }

    private var signedInUserID: String? {
        if case let .signedIn(user) = auth.state { user.id } else { nil }
    }

    /// Persona screens live in the profile cover's own stack.
    private func openProfile(at route: YouRoute) {
        presentProfile(at: route)
        _ = router.consume()
    }

    /// Saved opens on the profile in front, the tab's or the one over the screen; from anywhere else, in the profile
    /// over the screen it is asked from. An open profile takes its first screen once, so it is asked through the model.
    private func openSaved(_ category: String?) {
        model.showsNavigationMenu = false
        model.showsCreateSheet = false
        guard showProfile || model.selected == .profile else { return openProfile(at: .saved(category: category)) }
        model.savedRequest = SavedRequest(category: category, inCover: showProfile)
        _ = router.consume()
    }

    /// Opens the profile cover on one of its own screens.
    private func presentProfile(at route: YouRoute) {
        profileInitialRoute = route
        showProfile = true
    }

    /// The briefings notice waits until nothing else is asking: the Place tab
    /// on its own root (not under "Keep this address handy", nor a plan or post
    /// opened by a link, nor the verify sheet a new Home opens with, nor while
    /// "Set up a home" is on its way there), or Today.
    private var briefingNoticeMayShow: Bool {
        // A new account's plan may still open over the first screen: the notice waits for the answer.
        guard !PlanFirstOpen.shared.deciding else { return false }
        // Not while the Christmas card they joined for is on screen (cards-next 4.1): the next visit outside it.
        guard !GuidanceCenter.shared.joinedForCardOnScreen else { return false }
        // Not over the side menu, nor before the row chosen there has opened.
        guard !model.showsNavigationMenu, model.pendingMenuAction == nil else { return false }
        // Not over what + opened: this sheet would close it, and what they typed there.
        guard !model.showsCreateSheet, !model.composingPost, !model.askingForHelp else { return false }
        return switch model.selected {
        case .place: model.placeAtRoot && !model.placeVerifySheetUp && addHomeRequest == nil
        case .today: true
        default: false
        }
    }
}

private extension RootTabView {
    /// The waiting link, while this window is the one to open it.
    var pendingLink: DeepLinkRouter.Destination? {
        router.pending(in: model.sceneID)
    }

    /// First-launch scope: a link (URL, push tap, in-app) into a feature hidden for the first launch is dropped, and
    /// the app stays where it is. A booking page while booking isn't in this build opens on the web, which has it.
    func isInThisBuild(_ pending: DeepLinkRouter.Destination) -> Bool {
        guard !pending.isAvailableAtLaunch else { return true }
        _ = router.consume()
        CheckoutLinks.openOnWeb(pending)
        return false
    }

    /// A checkout that is open steps aside for any other screen: its window is above the tabs. Also when the tab below has
    /// taken the link by now, whose screen would open there unseen.
    func clearCheckout(for pending: DeepLinkRouter.Destination?) {
        guard let pending, pending.isAvailableAtLaunch, !CheckoutLinks.isCheckout(pending) else { return }
        CheckoutWindow.shared.stepAside(in: model.sceneID)
    }
}

// MARK: - The side menu

extension RootTabView {
    private var sideMenuHost: some ViewModifier {
        RootSideMenuHost(
            model: model,
            sidebar: { sideMenu(asSidebar: true) },
            menu: { sideMenu(asSidebar: false) },
            readSidebar: { readSidebar(appearing: $0) }
        )
    }

    /// The side menu over every tab (founder decision 2026-10-20). Its pill
    /// drops down the switcher (founder, 2026-12-03): Personal, each Home and
    /// each Business. A Home or Business opens its overview in the Place
    /// stack and the menu's rows become that Home's or Business's; Personal
    /// returns to Place. The person's own profile is the Profile tab's.
    /// As a sidebar it is the same menu, beside the tabs and always open (`RootSideMenuHost`).
    private func sideMenu(asSidebar: Bool) -> some View {
        // "Send a Christmas card" above Manage while cards are open (TABCARD).
        let sendCard: (@MainActor () -> Void)? = cardDoors.isOpen && !cardDoors.menuRowHidden ? sendChristmasCardFromMenu : nil
        return NavigationDrawerView(
            viewModel: drawerModel,
            isPresented: Binding(
                get: { asSidebar || model.showsNavigationMenu },
                set: { if !asSidebar { model.showsNavigationMenu = $0 } }
            ),
            onSelect: selectFromMenu,
            onSwitch: switchFromMenu,
            onBackToHub: {
                // "← Back to Personal", in Business Mode (spec 3.3) and in a Home, which lands on Your Place.
                if model.businessMode != nil {
                    leaveBusiness()
                } else {
                    drawerModel.pick(.personal)
                    openFromMenu(.backToPlace)
                }
            },
            onSwitcherOpened: { Task { await drawerModel.loadSwitchTargets() } },
            onSendChristmasCard: sendCard,
            personalPhoto: signedInUserPhoto,
            onOpenLivePage: openLivePage,
            pinned: asSidebar,
            litRow: asSidebar ? model.litMenuRow(of: drawerModel) : nil,
            onBusinessSubTab: { subTab in
                if let section = model.listedBusinessSidebar { model.openFromSidebar(subTab, of: section) }
            },
            businessSubTabs: asSidebar ? model.listedBusinessSidebar : nil,
            onClearing: model.pickInMenu
        )
    }

    /// "Live page" under the business's name (spec 3.3): its page as people see it, over the tab on screen, or the one
    /// Messages is open over.
    private func openLivePage() {
        guard let id = model.businessMode?.id else { return }
        let tab = model.barSelection.isBusinessTab ? model.barSelection : .businessHome
        model.openBusinessTab(tab, routes: [.businessProfile(businessId: id)])
    }

    /// A row of the menu. "Post or ask" opens the same sheet as + (spec 2.2) and "Add your home" starts adding one;
    /// every other row opens its screen in the Place stack.
    private func selectFromMenu(_ destination: NavigationDrawerDestination) {
        switch destination {
        case .postOrAsk:
            model.showsNavigationMenu = false
            model.showsCreateSheet = true
        case .addHome:
            model.showsNavigationMenu = false
            startAddingHome()
        default:
            // Business Mode's setup rows open in the tab on screen (spec 3.3), or the one Messages is open over.
            if model.businessMode != nil, case .business = drawerModel.context,
               let route = HubTabRoot.route(forDrawer: destination, context: drawerModel.context) {
                let tab = model.barSelection.isBusinessTab ? model.barSelection : .businessHome
                model.openBusinessTab(tab, routes: [route])
                return
            }
            openFromMenu(.open(destination, context: drawerModel.context))
        }
    }

    /// The menu opened: More starts folded, and what it shows is read again (a Support Train going on, what is
    /// active now, the businesses for the chip).
    private func menuOpened() {
        drawerModel.isMoreOpen = false
        readMenu()
    }

    /// The sidebar has no opening to read on: it reads when it comes into view, and when the app comes back.
    /// `appearing`: the sidebar has just come into view, and reads what the person may open there by itself.
    private func readSidebar(appearing: Bool = false) {
        // While the launch reads the rest itself: Business Mode comes back on its read of the businesses. A read that
        // failed then is made again here once the launch has stopped waiting for it (`openingIsOver`).
        guard drawerModel.homesLoaded || drawerModel.businessesLoaded || openingIsOver else {
            drawerModel.signedIn(account: signedInUserID)
            Task { await drawerModel.loadSupportTrains() }
            return
        }
        readMenu()
        ToPayCountStore.shared.refresh()
        // Coming into view, it reads its rights and "Open for orders" itself.
        if !appearing {
            Task { await drawerModel.loadAccess() }
            Task { await drawerModel.loadOrdersNow() }
        }
        Task { await RewardsOffer.shared.refresh(account: signedInUserID) }
    }

    private func readMenu() {
        ActiveNowStore.shared.refresh()
        Task {
            async let trains: Void = drawerModel.loadSupportTrains()
            async let targets: Void = drawerModel.loadSwitchTargets()
            _ = await (trains, targets)
        }
    }

    /// A pick in the menu's switcher.
    private func switchFromMenu(_ choice: NavigationDrawerSwitchChoice) {
        switch choice {
        case .personal:
            if model.businessMode != nil { leaveBusiness() } else { openFromMenu(.backToPlace) }
        case .home:
            model.businessMode = nil
            openFromMenu(.open(.homeOverview, context: drawerModel.context))
        // A business: Business Mode (spec 3.1).
        case let .business(target): enterBusiness(target)
        case .addHome:
            model.showsNavigationMenu = false
            startAddingHome()
        case .addBusiness: openFromMenu(.open(.createBusiness))
        }
    }
}

// MARK: - Business Mode

extension RootTabView {
    /// Into Business Mode for `target` (spec 3.1): the bar becomes its tabs, the side menu its setup menu (the menu's
    /// kept context is the mode a relaunch comes back to, R6), and the tab asked for shows; `underMessages`, a chat that
    /// is open stays over it.
    func enterBusiness(
        _ target: NavigationDrawerSwitchTarget,
        tab: RootTab = .businessHome,
        subTab: BusinessSubTab? = nil,
        routes: [HubRoute] = [],
        orderId: String? = nil,
        underMessages: Bool = false
    ) {
        drawerModel.pick(.business(target))
        // "Posting for" names it once its name is read (`keepBusinessFacts`).
        if model.businessesKnown { model.ownerBusiness = target }
        model.businessMode = BusinessModeState(
            id: target.id,
            name: target.title,
            access: drawerModel.accessByContext["business:\(target.id)"],
            sellsFood: target.sellsFood,
            isPublished: target.isPublished,
            username: target.username,
            isVerified: target.isVerified
        )
        if underMessages, model.selected == .messages {
            model.openBusinessTabUnderMessages(tab)
        } else {
            model.openBusinessTab(tab, subTab: subTab, routes: routes, orderId: orderId)
        }
        Task { await refreshBusinessAccess(target.id) }
    }

    /// Business Mode for one of the person's businesses by its id. One made a moment ago is in the list only after it is read
    /// again; while the list can't be read, Business Mode asks the server itself what the person may open.
    private func openBusinessMode(_ id: String) async {
        if !drawerModel.businesses.contains(where: { $0.id == id }) { await drawerModel.loadSwitchTargets() }
        showsTheTabs()
        enterBusiness(drawerModel.businesses.first { $0.id == id } ?? .unread(businessId: id))
    }

    /// "Try again" on a Business Mode tab, or back in the app before anything was read.
    private func readBusinessAccessAgain() {
        guard let id = model.businessMode?.id else { return }
        Task { await refreshBusinessAccess(id) }
    }

    /// The business whose new orders the bar's Orders badge counts: the one Business Mode is in, for someone who may
    /// open its orders.
    private var ordersToFollow: String? {
        guard let business = model.businessMode, business.access?.allows(.orders) == true else { return nil }
        return business.id
    }

    /// The person's businesses were read again: which are theirs, the one "Posting for" names, and Business Mode's own
    /// facts (its name, whether its page is published); one the person no longer has ends it.
    private func keepBusinessFacts() {
        let businesses = drawerModel.businesses
        model.ownBusinessIds = Set(businesses.map(\.id))
        model.ownerBusiness = drawerModel.chipBusiness ?? businesses.first
        guard drawerModel.businessesLoaded, var business = model.businessMode else { return }
        guard let target = businesses.first(where: { $0.id == business.id }) else {
            leaveBusiness()
            return
        }
        business.name = target.title
        business.sellsFood = target.sellsFood
        business.isPublished = target.isPublished
        business.username = target.username
        business.isVerified = target.isVerified
        if business != model.businessMode { model.businessMode = business }
    }

    /// What the person may open in the business, read again; a failed read is said by its tabs, which offer to try again.
    private func refreshBusinessAccess(_ id: String) async {
        model.businessMode?.accessFailed = false
        let answered = await drawerModel.loadAccess()
        guard model.businessMode?.id == id else { return }
        if !answered { model.businessMode?.accessFailed = true }
        keepBusinessAccess()
        // A link opened it before the person's businesses could be read: its name and its page are read now.
        if answered, !drawerModel.businessesLoaded { await drawerModel.loadSwitchTargets() }
    }

    /// The bar follows the last read of what the person may open, Business Mode's own or the menu's: a refusal (no seat
    /// any more) goes back to Personal, and a tab they may not open to the business's Home.
    private func keepBusinessAccess() {
        guard let id = model.businessMode?.id, let read = drawerModel.accessByContext["business:\(id)"] else { return }
        guard read.hasAccess else {
            leaveBusiness()
            return
        }
        if model.businessMode?.access != read { model.businessMode?.access = read }
        guard let onBar = model.businessMode?.barTabs else { return }
        if model.selected.isBusinessTab, !onBar.contains(model.selected) { model.openBusinessTab(.businessHome) }
        if model.messagesReturnTab.isBusinessTab, !onBar.contains(model.messagesReturnTab) {
            model.restoreMessagesReturnTab(.businessHome)
        }
    }

    /// "← Back to Personal" (spec 3.3): the Personal bar, on the tab the app opens on.
    func leaveBusiness() {
        model.businessMode = nil
        model.businessRequest = nil
        model.showsNavigationMenu = false
        drawerModel.pick(.personal)
        model.selected = model.openingTab
    }

    /// The launch is as it opened, and just now: no link took the person to a screen, and they went nowhere themselves (a
    /// chat a push opened stays over the business).
    private var isAtItsOpening: Bool {
        guard !openingIsOver, !openedLink, !model.showsNavigationMenu, !model.showsCreateSheet, !model.composingPost,
              !model.askingForHelp else { return false }
        return model.selected == .messages
            || model.selected == model.openingTab && (model.selected != .place || model.placeAtRoot)
    }

    /// A cold launch kept on a business: Business Mode again only while the person still has access there (R6); while
    /// that is read the app is in Personal. A refusal leaves the business, and so does a link or push that opened a
    /// personal screen, as with the app open. A launch whose answers came after its wait (`openingIsOver`), whose read
    /// failed or in which the person already went somewhere stays Personal, so nothing pulls them out of what they are
    /// doing, and the next one tries again.
    private func restoreBusinessMode() async {
        guard model.businessMode == nil, case let .business(id, _, _) = drawerModel.context else { return }
        guard !openedLink, let target = drawerModel.businesses.first(where: { $0.id == id }) else {
            drawerModel.pick(.personal)
            return
        }
        guard isAtItsOpening else {
            drawerModel.stayPersonalForNow()
            return
        }
        let read = await NavigationDrawerAccess.read(for: drawerModel.context)
        guard model.businessMode == nil, case .business = drawerModel.context else { return }
        guard !openedLink, read?.hasAccess != false else {
            drawerModel.pick(.personal)
            return
        }
        guard isAtItsOpening, let read else {
            drawerModel.stayPersonalForNow()
            return
        }
        drawerModel.accessByContext["business:\(id)"] = read
        // A chat a push opened stays on screen, as with the app open; its Back comes to the business's Home.
        enterBusiness(target, underMessages: true)
    }

    /// A link or push waiting in the router: a business's link waits for the person's businesses (as the app opens, about
    /// 4 s), then opens in Business Mode where they have a seat (spec 3.1); any other is handed to its tab, and one that
    /// opened a screen there (not a chat, nor what opens over the tabs) keeps a relaunch kept in Business Mode in Personal:
    /// a business's link only this time, as with the app open.
    func consumeInviteDeepLinkIfNeeded(pending: DeepLinkRouter.Destination?) {
        guard let pending, pending == pendingLink else { return }
        guard isInThisBuild(pending), model.businessesKnown || openingIsOver || !pending.isBusinessLink,
              !opensInBusinessMode(pending) else { return }
        let fromChat = router.pendingFromChat
        dispatchLink(pending)
        guard !pending.opensOverTabs, model.selected != .messages else { return }
        if !pending.isBusinessLink { openedLink = true } else if !fromChat { drawerModel.stayPersonalForNow() }
    }

    /// The person's businesses are read: a business link held for them opens in Business Mode where the person has a seat,
    /// before the tabs may take it the old way; any other then opens as before.
    func businessesAreKnown() {
        guard !model.businessesKnown else { return }
        model.businessesKnown = true
        openHeldBusinessLink()
    }

    /// Only a business's link was held for the person's businesses. Any other was handed to its tab when it came, and may
    /// still wait there (for Face ID): handed over again, it would take the person back from where they went meanwhile.
    private func openHeldBusinessLink() {
        guard let pending = pendingLink, pending.isBusinessLink else { return }
        consumeInviteDeepLinkIfNeeded(pending: pending)
    }

    /// A business's link (a push, a notice, a universal link) for a business the person has a seat in opens Business
    /// Mode on the tab and sub-tab it is about, with the screen it names on top (NAV-6); any other opens as before. While
    /// their businesses couldn't be read (a slow or failed read) it opens there too: Business Mode asks the server itself
    /// what the person may open, and goes back to Personal where that is nothing.
    func opensInBusinessMode(_ pending: DeepLinkRouter.Destination) -> Bool {
        // A chat's card opens over the chat's own tabs, and Back returns to the chat.
        guard !router.pendingFromChat, let request = Self.businessLink(pending),
              let target = drawerModel.businesses.first(where: { $0.id == request.businessId })
              ?? (model.businessesKnown ? nil : .unread(businessId: request.businessId)) else { return false }
        _ = router.consume()
        // Business Mode would open hidden under what sits above the tabs.
        showsTheTabs()
        enterBusiness(target, tab: request.tab, subTab: request.subTab, routes: request.routes, orderId: request.orderId)
        if let roomId = request.chatRoomId { openBusinessChat(roomId, businessId: target.id) }
        return true
    }

    /// A chat of the business's, named after the customer as its inbox names it, over the Inbox.
    private func openBusinessChat(_ roomId: String, businessId: String) {
        Task { @MainActor in
            let thread = await HubTabRoot.businessThread(businessId: businessId, roomId: roomId)
            guard model.businessMode?.id == businessId, model.selected == .businessOrders else { return }
            model.openBusinessTab(.businessOrders, subTab: .inbox, routes: [.chatConversation(thread)])
        }
    }

    /// Where a business link lands in Business Mode.
    private struct BusinessLink {
        let businessId: String
        let tab: RootTab
        var subTab: BusinessSubTab?
        var routes: [HubRoute] = []
        var orderId: String?
        /// A chat to open over the Inbox, once it is known whose it is.
        var chatRoomId: String?
    }

    private static func businessLink(_ pending: DeepLinkRouter.Destination) -> BusinessLink? {
        switch pending {
        case let .businessOwner(id):
            BusinessLink(businessId: id, tab: .businessHome)
        case let .businessOrders(id, orderId):
            BusinessLink(businessId: id, tab: .businessOrders, subTab: .orders, orderId: orderId)
        case let .businessDispatch(id, dispatchId):
            BusinessLink(businessId: id, tab: .businessOrders, subTab: .quotes, routes: [.dispatchDetail(id: dispatchId, businessId: id)])
        case let .businessTables(id, requestId):
            BusinessLink(businessId: id, tab: .businessOrders, routes: [.businessTables(businessId: id, requestId: requestId)])
        case let .businessCrewDay(id, dayId, homeId):
            BusinessLink(businessId: id, tab: .businessOrders, subTab: .crewDays, routes: HubTabRoot.crewDayRoutes(id, dayId, homeId))
        case let .businessConversation(id, roomId):
            BusinessLink(businessId: id, tab: .businessOrders, subTab: .inbox, chatRoomId: roomId)
        case let .bookingDetail(bookingId, .business(id)):
            BusinessLink(businessId: id, tab: .businessOrders, subTab: .bookings, routes: [
                .scheduling(.bookingDetail(owner: .business(id: id), bookingId: bookingId))
            ])
        case let .editBusinessPage(id):
            BusinessLink(businessId: id, tab: .businessHome, routes: [.editBusinessPage(businessId: id)])
        case let .businessOwnerSection(id, section, opens):
            businessSection(id, section, opens: opens)
        default:
            nil
        }
    }

    // `?tab=` on a business's dashboard link: its tab, sub-tab and screen.
    // swiftlint:disable:next cyclomatic_complexity
    private static func businessSection(_ id: String, _ section: DeepLinkRouter.BusinessOwnerSection, opens: String?) -> BusinessLink {
        switch section {
        case .payments: BusinessLink(businessId: id, tab: .businessMoney, routes: [.businessPaymentsOwner(businessId: id)])
        case .invoices: BusinessLink(businessId: id, tab: .businessMoney, routes: [.businessInvoicesOwner(businessId: id)])
        case .money: BusinessLink(businessId: id, tab: .businessMoney)
        case .quotes: BusinessLink(businessId: id, tab: .businessOrders, subTab: .quotes)
        case .legal: BusinessLink(businessId: id, tab: .businessHome, routes: [.businessLegal(businessId: id)])
        case .file: BusinessLink(businessId: id, tab: .businessHome, routes: [.businessFile(businessId: id)])
        case .mail:
            BusinessLink(
                businessId: id,
                tab: .businessCustomers,
                subTab: .loyalty,
                routes: [.businessMailOffers(businessId: id, starts: opens)]
            )
        case .reviews: BusinessLink(businessId: id, tab: .businessCustomers, subTab: .reviews)
        case .bookings: BusinessLink(businessId: id, tab: .businessOrders, subTab: .bookings)
        case .crewDays: BusinessLink(businessId: id, tab: .businessOrders, subTab: .crewDays)
        case .inbox: BusinessLink(businessId: id, tab: .businessOrders, subTab: .inbox)
        case .catalog:
            BusinessLink(
                businessId: id,
                tab: .businessCatalog,
                subTab: .items,
                routes: opens.map { [.businessCatalog(businessId: id, itemId: $0)] } ?? []
            )
        case .customers: BusinessLink(businessId: id, tab: .businessCustomers, subTab: .customers)
        case .loyalty: BusinessLink(businessId: id, tab: .businessCustomers, subTab: .loyalty)
        case .insights: BusinessLink(businessId: id, tab: .businessCustomers, subTab: .insights)
        case .team: BusinessLink(businessId: id, tab: .businessHome, routes: [.businessTeam(businessId: id)])
        case .activity: BusinessLink(businessId: id, tab: .businessHome, routes: [.businessActivity(businessId: id)])
        case .profile, .settings: BusinessLink(businessId: id, tab: .businessHome, routes: [.editBusinessPage(businessId: id)])
        case .pages: BusinessLink(businessId: id, tab: .businessHome, routes: [.businessPages(businessId: id)])
        case .locations: BusinessLink(businessId: id, tab: .businessCatalog, subTab: .hours)
        case .registers: BusinessLink(businessId: id, tab: .businessCatalog, subTab: .registers)
        }
    }
}

// MARK: - Create or ask

extension RootTabView {
    /// The sheet and the screens its tiles open, hosted above the tabs (a sheet inside a tab's stack is rebuilt on
    /// iOS 27, #6136).
    private var createOrAskHost: CreateOrAskHost {
        CreateOrAskHost(model: model, business: model.ownerBusiness, onOpen: openCreated)
    }

    /// A tile was picked and the sheet has gone: what it opens.
    private func openCreated(_ tile: CreateOrAskTile) {
        switch tile {
        case .post:
            model.composingPost = true
        case .moment:
            if ShareInCoordinator.studioIsPulse {
                // Moments are in Pulse: its Studio, which the Pulse tab presents.
                model.selected = RootTab.pulseHome
                Task { @MainActor in
                    await Task.yield()
                    ReinventedCreateSwitch.shared.openMoment()
                }
            } else {
                MomentsNavigator.shared.pendingCompose = true
                model.selected = .moments
            }
        case .plan:
            Task { @MainActor in
                await plansFlags.ready(account: signedInUserID)
                guard plansFlags.plans else { return }
                PlansNavigator.shared.pendingHost = PlansHostRequest(start: nil)
                model.selected = .plans
            }
        case .card:
            // Every occasion on one sheet; Back from it is the tab it was asked on.
            model.openLink("pantopus://cards")
        case .task:
            // The composer over the task list, as a `/gigs/new` link opens it.
            DeepLinkRouter.shared.handle(path: "/gigs/new")
        case .help:
            if DispatchFlags.shared.isOn {
                model.askingForHelp = true
            } else {
                model.openOrderBookShop()
            }
        case let .business(id, _):
            if let target = drawerModel.businesses.first(where: { $0.id == id }) { enterBusiness(target) }
        }
    }

    /// "Open in Moments", "Open in Mail" or "Open the card" on a draft the assistant wrote: the app's own composer with
    /// the draft filled in, where the person sends it. A Moment opens where Moments are for this person: Pulse's Studio
    /// while "Pulse, reinvented" is on, else the composer over the Moments tab. A letter opens in the Mail tab, behind its
    /// Face ID, as every way into Mail does; a card, which shows no mail, opens outside it. Choosing one of those tabs closes
    /// Business Mode.
    private func openAssistantDraft(_ draft: AIComposerDraft) {
        // The profile cover sits above every tab: it closes, or the composer would open hidden under it.
        showProfile = false
        switch draft {
        case let .moment(moment) where ShareInCoordinator.studioIsPulse:
            model.selected = RootTab.pulseHome
            Task { @MainActor in
                await Task.yield()
                ReinventedCreateSwitch.shared.openMoment(from: moment)
            }
        case let .moment(moment):
            MomentsNavigator.shared.pendingDraft = moment
            model.selected = .moments
        case let .letter(letter):
            model.pendingMailRequest = .route(.ceremonialMail(draft: letter))
            model.selected = .mail
        case let .christmasCard(card):
            model.openChristmasCard(draft: card)
        }
    }
}

/// "Create or ask" and the screens its tiles open, above every tab.
private struct CreateOrAskHost: ViewModifier {
    @Bindable var model: RootTabModel
    let business: NavigationDrawerSwitchTarget?
    let onOpen: (CreateOrAskTile) -> Void

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: $model.showsCreateSheet, onDismiss: openPicked) {
                CreateOrAskSheet(business: business) { model.pendingCreate = $0 }
            }
            .fullScreenCover(isPresented: $model.composingPost) {
                PulseComposeFlowView(
                    // While the new Pulse is on, a Post opens on the words wherever it is begun.
                    opensOnWords: PulseReinventedFlags.shared.isOn,
                    onCancel: { model.composingPost = false },
                    onPosted: { _ in model.composingPost = false }
                )
                .readableColumn()
            }
            .sheet(isPresented: $model.askingForHelp) {
                DispatchNeedSheet(homeId: HomesStoreReads.requestHomeId) { model.askingForHelp = false }
            }
    }

    private func openPicked() {
        guard let tile = model.pendingCreate else { return }
        model.pendingCreate = nil
        onOpen(tile)
    }
}

// MARK: - The tabs

extension RootTabView {
    /// "Set up a home" from Today, Pulse or Nearby (or "Set my Home" after a post), and the menu's "Add your home": the
    /// Place tab starts adding one. Back before it is added returns to the tab it was asked on.
    func startAddingHome() {
        model.comesBackHere()
        model.selected = .place
        addHomeRequest = UUID()
    }

    /// The tabs: the container and the drawn bar, with the Mailbox on or off.
    /// Messages lives in the container off the bar (founder, 2026-11-08), which
    /// SwiftUI's TabView can't do: it shows every tab it hosts.
    private var tabs: some View {
        drawnTabs
            // "Create or ask" and what its tiles open, above every tab (spec 2.1).
            .modifier(createOrAskHost)
            .onChange(of: model.createAsked) { _, tile in
                guard let tile else { return }
                model.createAsked = nil
                openCreated(tile)
            }
            // What is going on now (Today's Needs you rows, the menu's Active now), for this account.
            .modifier(FollowsActiveNow(account: signedInUserID))
            // The Orders tab's badge follows the queue while Business Mode is on the screen.
            // The name goes along: a business opened before its own was read gives it on to Today and the menu then.
            .task(id: scenePhase == .active ? ordersToFollow.map { [$0, model.businessMode?.name] } : nil) {
                guard scenePhase == .active, let business = model.businessMode, business.id == ordersToFollow else { return }
                await ActiveNowStore.shared.followOrders(businessId: business.id, name: business.name)
            }
            // The new Pulse's + chooser asks for a Create or ask tile; it needs the person's business for its owner line.
            .onChange(of: model.createRequest) { _, tile in
                guard let tile else { return }
                model.createRequest = nil
                openCreated(tile)
            }
            .onChange(of: model.assistantDraft) { _, draft in
                guard let draft else { return }
                model.assistantDraft = nil
                openAssistantDraft(draft)
            }
            .onChange(of: drawerModel.businesses, initial: true) { _, _ in keepBusinessFacts() }
            // The menu reads what the person may open each time it opens: Business Mode's bar follows.
            .onChange(of: drawerModel.accessByContext) { _, _ in keepBusinessAccess() }
            .onChange(of: model.businessAccessRetry) { _, _ in readBusinessAccessAgain() }
            .onChange(of: model.showsNavigationMenu) { _, open in if open { menuOpened() } }
            // The side menu's "To pay" number (money loop) and whether Rewards shows.
            .toPayCount(drawer: drawerModel, menuOpen: model.showsNavigationMenu, account: signedInUserID)
            .rewardsOffer(menuOpen: model.showsNavigationMenu, account: signedInUserID)
            // Back in Business Mode after a relaunch, only while the person still has access (R6).
            .onChange(of: drawerModel.businessesLoaded) { _, loaded in
                guard loaded else { return }
                keepBusinessFacts()
                businessesAreKnown()
                Task { await restoreBusinessMode() }
            }
            // A business's link that opened the app waits for the person's businesses, up to about 4 s; after a failed or
            // slow read it opens in Business Mode without them. The business kept by the last launch has the same 4 s.
            .task(id: signedInUserID) {
                try? await Task.sleep(for: .seconds(4))
                guard !Task.isCancelled else { return }
                openingIsOver = true
                if !model.businessesKnown { openHeldBusinessLink() }
            }
            // A personal screen asked for in Business Mode (a link, a push): back to Personal, on that tab. What a
            // chat's card opened only shows over the business's tabs, as the chat does.
            .onChange(of: model.showsPersonalTab) { _, personal in
                guard model.businessMode != nil, personal else { return }
                model.businessMode = nil
                model.businessRequest = nil
                drawerModel.pick(.personal)
            }
            // Another account: Personal, and its own businesses to wait for.
            .onChange(of: signedInUserID) { _, _ in
                model.businessMode = nil
                model.businessRequest = nil
                model.ownerBusiness = nil
                model.ownBusinessIds = []
                model.businessesKnown = false
                openedLink = false
                openingIsOver = false
                if model.selected.isBusinessTab { model.selected = model.openingTab }
            }
    }

    /// Each tab's root is made once, when the tab first opens, and kept by the
    /// container; the bar is drawn above it. Messages is kept but not drawn on
    /// the bar, which lights the tab it was opened from.
    private var drawnTabs: some View {
        let onBar = model.barTabs(plans: plansFlags.plans, moments: momentsOnBar)
        let hosted = model.hostedTabs(plans: plansFlags.plans, moments: momentsOnBar)
        let showsBar = !model.hidesBar
        return RootTabBarPlacementReader { verticalEdge in
            ZStack(alignment: verticalEdge.map { $0 == .leading ? .leading : .trailing } ?? .bottom) {
                RootTabContainer(
                    tabs: hosted,
                    selected: model.selected,
                    barSpace: showsBar ? RootTabBar.space(verticalEdge: verticalEdge, layoutDirection: layoutDirection) : .none,
                    environment: RootTabEnvironment(auth: auth, tabs: model, scenePhase: scenePhase),
                    reselection: model.reselection,
                    makeRoot: tabRoot(for:)
                )
                .ignoresSafeArea()
                if showsBar {
                    RootTabBar(
                        tabs: onBar,
                        selected: model.barSelection,
                        badges: [
                            .mail: mailBadgeStore.unopened, .moments: momentsDot.hasNew ? 1 : 0,
                            // New orders waiting (spec 3.2's red live badge).
                            .businessOrders: ordersToFollow.map { ActiveNowStore.shared.newOrders(businessId: $0) } ?? 0
                        ],
                        verticalEdge: verticalEdge,
                        christmasMail: cardDoors.isOpen && isChristmasMailSeason(ChristmasClock.now),
                        business: model.businessMode != nil,
                        onSelect: select
                    )
                }
            }
            .onChange(of: verticalEdge) { _, _ in showChrome() }
        }
        // The keyboard covers the bar, as it covers the system one; each
        // tab's screens make room for it in their own hosting controller.
        .ignoresSafeArea(.keyboard)
        // A hardware keyboard's ⌘1–⌘9, ⌘F and ⌘N.
        .modifier(Keys(model: model, onBar: onBar, select: select))
        // Another tab, or the bar back after a screen that hid it, starts
        // with the bar and the header in view.
        .onChange(of: model.selected) { _, _ in showChrome() }
        .onChange(of: showsBar) { _, _ in showChrome() }
    }

    /// The bar and the screen's header back in view.
    private func showChrome() {
        model.barScrolledAway = false
        model.headerAwayScreen = nil
    }

    /// A tab's root for the container, made the first time the tab opens.
    private func tabRoot(for tab: RootTab) -> AnyView {
        switch tab {
        case .place:
            AnyView(HubTabRoot(
                onOpenProfile: { showProfile = true },
                onOpenProfileScreen: { route in presentProfile(at: route) },
                addHomeRequest: $addHomeRequest
            ))
        case .today:
            AnyView(TodayTabRoot(onAddHome: startAddingHome))
        case .nearby:
            AnyView(NeighborhoodTabRoot(onAddHome: startAddingHome))
        case .pulse:
            AnyView(PulseTabRoot(onAddHome: startAddingHome))
        case .moments:
            AnyView(MomentsTabRoot())
        case .plans:
            AnyView(PlansTabRoot())
        case .mail:
            // The Mailbox at the root of its own stack, with the mailbox
            // cluster's destinations. Everything on the tab asks who's holding
            // the phone first (founder, 2026-11-06): on a cancel the tab stays
            // on its cover, and the bar still goes elsewhere.
            AnyView(SensitiveScreenGuard(reason: HubRoute.mailGuardReason) {
                HubTabRoot(
                    mode: .mailbox,
                    onOpenProfile: { showProfile = true },
                    onOpenProfileScreen: { route in presentProfile(at: route) }
                )
            })
        case .messages:
            AnyView(InboxTabRoot())
        case .profile:
            // Your own profile, the page the side menu's name opens, at the root of its own stack (founder, 2026-12-03).
            AnyView(YouTabRoot(isTab: true))
        // Business Mode's tabs: each a stack with every screen the Place stack has, its root the tab's (spec 3.2).
        case .businessHome, .businessOrders, .businessCatalog, .businessMoney, .businessCustomers:
            AnyView(BusinessTabStack(
                tab: tab,
                onOpenProfile: { showProfile = true },
                onOpenProfileScreen: { route in presentProfile(at: route) }
            ))
        }
    }

    /// A tap on the drawn bar. Tapping the tab you're on takes its stack back
    /// to its root; on Place's root, or the feed, it scrolls to the top.
    private func select(_ tab: RootTab) {
        // The person chose where to go: Back from a new account's first plan is the Plans tab's own again.
        PlanFirstOpen.shared.forget()
        model.forgetPlaceReturn()
        guard tab == model.selected else {
            model.selected = tab
            return
        }
        model.tapAgain(tab) { agreed in
            if tab == .place, model.placeAtRoot { model.placeReselectedAtRoot = UUID() }
            if tab == .today { model.todayReselected = UUID() }
            if tab == RootTab.pulseHome { model.pulseHomeReselected = UUID() }
            if tab == .profile { model.profileReselected = UUID() }
            model.reselection = RootTabReselection(tab: tab, agreed: agreed)
        }
    }

    /// The Profile tab on your own page: from another tab it opens where you left it; from the Profile tab, back to
    /// its top, as a second tap on the bar does.
    func openProfileTab() {
        model.showsNavigationMenu = false
        if model.selected == .profile {
            model.tapAgain(.profile) { agreed in
                model.reselection = RootTabReselection(tab: .profile, agreed: agreed)
                model.profileReselected = UUID()
            }
        } else {
            model.selected = .profile
        }
    }

    /// Where a selection that isn't on the bar lands. Mail (without the
    /// Mailbox) sits between Today and Pulse: it lands on Today.
    private static func nearestTab(to tab: RootTab, on onBar: [RootTab]) -> RootTab {
        let nearest: RootTab = switch tab {
        case .mail: .today
        case .plans, .moments, .pulse, .nearby: RootTab.pulseHome
        default: .place
        }
        return onBar.contains(nearest) ? nearest : .place
    }
}

/// Today tab — the daily briefing as a first-class landing (Wedge v2 D2).
/// Hosts the same `TodayDetailView` the Hub card used to push; a
/// `.hubToday` push deep link re-seeds it with the stored delivery so the
/// user reads the briefing they were notified about.
public struct TodayTabRoot: View {
    @Environment(RootTabModel.self) private var rootTabs
    @State private var router = DeepLinkRouter.shared
    /// Bumped to remount the view with a new delivery id.
    @State private var generation = 0
    @State private var isShowingBriefing = false
    @State private var briefingDeliveryId: String?
    @State private var briefingKind: String?
    @State private var systemSheet: SystemSheetRequest?
    @State private var showsNotificationSettings = false
    /// The room the tab's screens have, for Around you's two pages on the open iPhone Duo.
    @State private var screenSpace = TodayScreenSpace()
    private let onAddHome: () -> Void

    public init(onAddHome: @escaping () -> Void = {}) {
        self.onAddHome = onAddHome
    }

    public var body: some View {
        ZStack {
            // Behind the stack and always laid out, where a screen under a pushed one is not.
            TodayScreenSpaceReader(space: screenSpace)
            stack
        }
        .environment(\.todayScreenSpace, screenSpace)
    }

    private var stack: some View {
        NavigationStack {
            Group {
                // A morning-push deep link opens that briefing; on its own the
                // tab is the address's day (weather, calendar, air).
                if isShowingBriefing {
                    TodayDetailView(
                        viewModel: TodayDetailViewModel(
                            briefingDeliveryId: briefingDeliveryId,
                            requestedKind: briefingKind
                        ),
                        // Back returns to the address's day; Share sends the briefing's text;
                        // Manage opens the briefing and alert settings, as on Android.
                        onBack: {
                            isShowingBriefing = false
                            briefingDeliveryId = nil
                            briefingKind = nil
                        },
                        onShare: { text in systemSheet = .share(items: [text]) },
                        onManage: { showsNotificationSettings = true }
                    )
                } else {
                    AddressTodayTabView(onAddHome: onAddHome)
                }
            }
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            .swipesBackFromEdge()
            .accessibilityIdentifier("todayTabRoot")
            .navigationDestination(item: $showsNotificationSettings.asPage) { opened in
                NotificationSettingsView { showsNotificationSettings = false }
                    .readableColumn()
                    .toolbar(.hidden, for: .navigationBar)
                    .pushedPage(opened)
            }
        }
        .id(generation)
        .systemSheet($systemSheet)
        .onChange(of: router.pending(in: rootTabs.sceneID)) { _, pending in
            consumeDeepLinkIfNeeded(pending: pending)
        }
        .onChange(of: rootTabs.selected) { _, _ in
            consumeDeepLinkIfNeeded(pending: router.pending(in: rootTabs.sceneID))
        }
        .task {
            consumeDeepLinkIfNeeded(pending: router.pending(in: rootTabs.sceneID))
        }
    }

    private func consumeDeepLinkIfNeeded(pending: DeepLinkRouter.Destination?) {
        guard let pending, rootTabs.selected == .today else { return }
        switch pending {
        case .todayTab:
            isShowingBriefing = false
            briefingDeliveryId = nil
            briefingKind = nil
            showsNotificationSettings = false
            systemSheet = nil
            generation += 1
            _ = router.consume()
        case let .hubToday(deliveryId, kind):
            isShowingBriefing = true
            briefingDeliveryId = deliveryId
            briefingKind = kind
            generation += 1
            _ = router.consume()
        case .yourWeek, .homeAway:
            // Over Today as it stands: starting it anew would lose the page again.
            isShowingBriefing = false
            briefingDeliveryId = nil
            briefingKind = nil
            showsNotificationSettings = false
            systemSheet = nil
            if case let .homeAway(id) = pending {
                rootTabs.todayAwayTrip = id
                rootTabs.todayOpensAway = true
            } else {
                rootTabs.todayOpensWeek = true
            }
            _ = router.consume()
        case let .todayStory(key):
            // Today's own day, with the story opened in Around you's reader.
            isShowingBriefing = false
            briefingDeliveryId = nil
            briefingKind = nil
            showsNotificationSettings = false
            systemSheet = nil
            TodayStoryLinks.shared.open(key, fromChat: rootTabs.opensChatStory())
            _ = router.consume()
        default:
            break
        }
    }
}

/// `Identifiable` wrapper so `fullScreenCover(item:)` can fire when
/// the token string is non-nil.
private struct InviteSheetToken: Identifiable, Equatable {
    let token: String
    var leaseInvitation = false
    var id: String {
        "\(leaseInvitation):\(token)"
    }
}

/// A Home's menu lasts while its pages are open: Back past them, or another tab, and it is Personal again. And a business
/// asked for from a page opens in Business Mode. (A part of its own: `RootTabView`'s body is as long as the compiler takes.)
private struct MenuFollowsPages: ViewModifier {
    let model: RootTabModel
    let drawer: NavigationDrawerViewModel
    let openBusiness: @MainActor (String) async -> Void

    /// Not `placeAtRoot`: that also turns true as Place comes up for the first time, with the Home about to open on it.
    private var noPageOpen: Bool {
        model.openRoutes[.place]?.isEmpty ?? true
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: drawer.context, initial: true) { _, context in
                if case let .home(id, _, _) = context { model.menuHomeId = id } else { model.menuHomeId = nil }
            }
            .onChange(of: noPageOpen) { _, atRoot in
                if atRoot { drawer.leaveHome() }
            }
            .onChange(of: model.selected) { _, tab in
                if tab != .place, tab != .messages { drawer.leaveHome() }
            }
            .onChange(of: model.businessModeAsked) { _, id in
                guard let id else { return }
                model.businessModeAsked = nil
                Task { await openBusiness(id) }
            }
    }
}

/// Keeps the Moments tab's dot current: read at launch and when Moments turn on, when the app comes to the
/// front, and every five minutes while it's open; gone while the tab is on screen. (A "moment_new" push and
/// the viewer closing ask for a read themselves.)
private struct MomentsDotUpdates: ViewModifier {
    let account: String?
    let isOn: Bool
    let onTab: Bool
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .task(id: "\(account ?? "")|\(isOn)") {
                while !Task.isCancelled {
                    await MomentsTabDot.shared.refresh(account: account, isOn: isOn, force: true)
                    try? await Task.sleep(for: .seconds(MomentsTabDot.rereadAfter))
                }
            }
            .onChange(of: scenePhase) { _, phase in
                guard phase == .active else { return }
                Task { await MomentsTabDot.shared.refresh(account: account, isOn: isOn, force: true) }
            }
            .onChange(of: onTab, initial: true) { _, open in
                if open { MomentsTabDot.shared.tabOpened(account: account) } else { MomentsTabDot.shared.tabLeft() }
            }
    }
}

/// Root-level unread badge source for the Messages tab. It mirrors the
/// Expo mobile BadgeContext: seed from `/api/chat/stats`, then keep the
/// count warm with `badge:update` socket events and reconnect refreshes.
/// Muted conversation unread is excluded so the badge reflects "notify me"
/// conversations only.
@Observable
@MainActor
final class ChatBadgeStore {
    static let shared = ChatBadgeStore()

    private(set) var unreadMessages: Int = 0

    private let api: APIClient
    private let socket: SocketClient
    private let preferences: ChatConversationPreferences
    private let logger = Logger(label: "app.pantopus.ios.ChatBadge")
    private var badgeTask: Task<Void, Never>?
    private var reconnectTask: Task<Void, Never>?
    private var serverTotalUnread: Int = 0
    private var serverTotalUnmutedUnread: Int?
    private var countGeneration = 0
    private var refreshRequestId: UUID?
    private var hasAuthoritativeCount = false
    private var cachedRows: [ConversationRowContent] = []
    /// When the server last answered the count.
    private var countReadAt: Date?
    private static let justReadWindow: TimeInterval = 5

    init(
        api: APIClient = .shared,
        socket: SocketClient = .shared,
        preferences: ChatConversationPreferences = .shared
    ) {
        self.api = api
        self.socket = socket
        self.preferences = preferences
    }

    func start() async {
        subscribeIfNeeded()
        if api === APIClient.shared, !hasAuthoritativeCount,
           case let .signedIn(user) = AuthManager.shared.state {
            let generation = countGeneration
            let scope = ChatLocalStore.scope(server: api.apiBaseURL.absoluteString, account: user.id)
            let cached = await ChatLocalStore.shared.inbox(scope: scope)
            if generation == countGeneration, !Task.isCancelled, let cached {
                let rows = cached.response.conversations.map {
                    Self.snapshotRow(from: $0, mutedKeys: preferences.mutedKeys())
                }
                applyListSnapshot(
                    totalUnread: cached.stats?.totalUnread ?? cached.response.totalUnread ?? 0,
                    totalUnmutedUnread: cached.stats?.totalUnmutedUnread ?? cached.response.totalUnmutedUnread,
                    rows: rows
                )
            }
        }
        await refresh()
    }

    /// The server's count, never a kept copy, so an offline fallback cannot
    /// become badge authority. The read goes through the screen store only to
    /// share one request with the list opening beside it. A server without
    /// the unmuted total also needs the rows, to take the muted ones off.
    func refresh() async {
        guard refreshRequestId == nil else { return }
        let requestId = UUID()
        refreshRequestId = requestId
        defer { if refreshRequestId == requestId { refreshRequestId = nil } }
        let generation = countGeneration
        await preferences.migrateLegacyMutes(api: api)
        guard generation == countGeneration, !Task.isCancelled else { return }
        let store = ScreenStore.store(for: api)
        let stats = await optional {
            try await store.load(
                ChatEndpoints.stats(),
                as: ChatStatsResponse.self,
                kind: .messagesList,
                topics: [ScreenTopic.chats],
                force: true
            ).value
        }
        guard let stats else {
            logger.warning("Chat badge refresh failed: stats unavailable")
            return
        }
        countReadAt = Date()
        var conversations: UnifiedConversationsResponse?
        if stats.stats.totalUnmutedUnread == nil {
            conversations = await optional {
                try await store.load(
                    ChatEndpoints.unifiedConversations(),
                    as: UnifiedConversationsResponse.self,
                    kind: .messagesList,
                    topics: [ScreenTopic.chats]
                ).value
            }
        }
        // A newer socket count (or account reset) wins over an older HTTP read.
        guard generation == countGeneration, !Task.isCancelled else { return }
        hasAuthoritativeCount = true
        serverTotalUnread = stats.stats.totalUnread
        serverTotalUnmutedUnread = stats.stats.totalUnmutedUnread
        if let conversations {
            preferences.applyServer(conversations.conversations)
            let mutedKeys = preferences.mutedKeys()
            cachedRows = conversations.conversations.map {
                Self.snapshotRow(from: $0, mutedKeys: mutedKeys)
            }
        }
        applyAdjustedUnread()
    }

    /// Cached list counts can seed an offline launch, but cannot overwrite a
    /// newer server count while a covered list is still finishing its refresh.
    func applyListSnapshot(totalUnread: Int, totalUnmutedUnread: Int? = nil, rows: [ConversationRowContent]) {
        if !hasAuthoritativeCount {
            serverTotalUnread = totalUnread
            serverTotalUnmutedUnread = totalUnmutedUnread
        }
        cachedRows = rows
        applyAdjustedUnread()
    }

    func stop() {
        countGeneration += 1
        refreshRequestId = nil
        badgeTask?.cancel()
        reconnectTask?.cancel()
        badgeTask = nil
        reconnectTask = nil
    }

    /// Sign-out: stop listening and forget the last account's count and
    /// conversation rows; the next account's tabs start it again.
    func reset() {
        stop()
        serverTotalUnread = 0
        serverTotalUnmutedUnread = nil
        hasAuthoritativeCount = false
        cachedRows = []
        countReadAt = nil
        unreadMessages = 0
    }

    private func applyAdjustedUnread() {
        unreadMessages = serverTotalUnmutedUnread ?? ChatUnreadBadgeMath.adjustedTotal(
            serverTotal: serverTotalUnread,
            rows: cachedRows,
            mutedKeys: preferences.mutedKeys()
        )
    }

    private func optional<T: Sendable>(_ operation: @Sendable () async throws -> T) async -> T? {
        do {
            return try await operation()
        } catch {
            logger.warning("Chat badge fetch failed: \(error)")
            return nil
        }
    }

    private static func snapshotRow(
        from dto: UnifiedConversation,
        mutedKeys: Set<String>
    ) -> ConversationRowContent {
        let storageKey =
            switch dto.kind {
            case .conversation: ChatConversationPreferences.personKey(dto.id)
            case .room: ChatConversationPreferences.roomKey(dto.id)
            }
        return ConversationRowContent(
            id: dto.id,
            variant: .dm,
            displayName: dto.name ?? dto.id,
            initials: "?",
            avatarURL: nil,
            identityChip: nil,
            verified: false,
            preview: "",
            timeLabel: "",
            unread: dto.totalUnread,
            pinned: false,
            topicKinds: [],
            storageKey: storageKey,
            isMuted: mutedKeys.contains(storageKey)
        )
    }

    private func subscribeIfNeeded() {
        if badgeTask == nil {
            badgeTask = Task { [weak self] in
                guard let stream = self?.socket.events(named: "badge:update", as: ChatBadgeUpdate.self) else { return }
                for await update in stream {
                    guard let self, !Task.isCancelled else { return }
                    countGeneration += 1
                    hasAuthoritativeCount = true
                    serverTotalUnread = update.totalUnread
                    serverTotalUnmutedUnread = update.totalUnmutedUnread
                    applyAdjustedUnread()
                }
            }
        }
        if reconnectTask == nil {
            reconnectTask = Task { [weak self] in
                guard let stream = self?.socket.connectionStates() else { return }
                for await state in stream where state == .connected {
                    guard let self, !Task.isCancelled else { return }
                    // Just read (the launch's own read, a moment before the socket
                    // connects): the server also sends the count on connect.
                    if let countReadAt, Date().timeIntervalSince(countReadAt) < Self.justReadWindow { continue }
                    await refresh()
                }
            }
        }
    }
}

#Preview {
    RootTabView()
        .environment(AuthManager.previewSignedIn)
}

extension RootTabView {
    /// The Moments tab is on the bar: its switch on, and "Pulse, reinvented" off (PHASE-1 §2.1: while that switch is
    /// on, every Moment is in Pulse and the Moments tab isn't drawn).
    var momentsOnBar: Bool {
        momentsFlags.moments && !(PulseReinventedFlags.shared.isOn && !ReinventedServer.shared.behind)
    }
}

extension RootTabView {
    /// The name the side menu shows; empty until the person has one.
    private var signedInUserName: String {
        if case let .signedIn(user) = auth.state { user.displayName ?? "" } else { "" }
    }

    private var signedInUserPhoto: URL? {
        if case let .signedIn(user) = auth.state { user.avatarURL } else { nil }
    }

    /// A photo, video, link or words shared to Pantopus from another app's share sheet opens here: this tells the
    /// share extension who is signed in and where they can share, and holds the cover a share opens in.
    private var shareInLanding: ShareInLanding {
        ShareInLanding(
            account: signedInUserID,
            name: signedInUserName,
            tabs: model,
            places: ShareInPlaces(
                moments: momentsFlags.moments,
                plans: plansFlags.plans,
                cards: LaunchFeatures.mailbox && LaunchFeatures.holidayCards && LaunchFeatures.holidayCardMemories
                    && cardDoors.isOpen
            )
        ) {
            showProfile = false
            pendingInviteToken = nil
        }
    }
}
